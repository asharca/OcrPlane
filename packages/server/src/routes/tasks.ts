import { existsSync, unlinkSync } from "node:fs";
import { extname, join } from "node:path";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { PDFDocument } from "pdf-lib";
import db, { type ContentBlock, type OcrTask, stmt } from "../db.ts";
import { isAdminSession } from "../middleware/index.ts";
import { extractPdfPages, rotateFile } from "../mineru.ts";
import { createOcrProvider, parseDocument, validateProviderInput } from "../ocr/service.ts";
import type { OcrParseOptions } from "../ocr/types.ts";
import {
  getSystemSettings,
  ocrModelFor,
  recognitionFingerprint,
  withOcrSelection,
} from "../settings.ts";
import {
  cleanFile,
  getUserId,
  MIME_MAP,
  processTask,
  serializeTask,
  UPLOAD_DIR,
} from "./helpers.ts";
import {
  BatchDeleteRequestSchema,
  ErrorSchema,
  ReprocessRequestSchema,
  TaskListSchema,
  TaskSchema,
  UpdateTaskRequestSchema,
} from "./schemas.ts";

export const tasksApp = new OpenAPIHono();

export function contentBlockMarkdown(block: ContentBlock): string {
  if (block.list_items?.length) {
    return block.list_items.map((item) => `- ${item}`).join("\n");
  }

  const captions = [
    ...(block.image_caption ?? []),
    ...(block.image_footnote ?? []),
    ...(block.table_caption ?? []),
    ...(block.table_footnote ?? []),
    ...(block.chart_caption ?? []),
    ...(block.chart_footnote ?? []),
    ...(block.code_caption ?? []),
    ...(block.code_footnote ?? []),
  ];
  const chunks: string[] = [];

  if ((block.type === "image" || block.type === "chart") && block.img_url) {
    const alt = (captions[0] || block.type).replace(/[[\]]/g, "");
    chunks.push(`![${alt}](${block.img_url})`);
  }
  if (block.type === "table" && block.table_body) chunks.push(block.table_body);
  else if (block.type === "code" && block.code_body) {
    const codeBody = block.code_body.trim();
    if (/^(?:```|~~~)/.test(codeBody)) chunks.push(codeBody);
    else {
      const fence = codeBody.includes("```") ? "````" : "```";
      chunks.push(`${fence}\n${codeBody}\n${fence}`);
    }
  } else if (block.text) {
    const level = block.text_level;
    chunks.push(
      level !== undefined && Number.isInteger(level) && level >= 1 && level <= 6
        ? `${"#".repeat(level)} ${block.text}`
        : block.text,
    );
  }

  if (block.content && block.content !== block.text) chunks.push(block.content);

  chunks.push(...captions);
  return [...new Set(chunks.filter(Boolean))].join("\n\n");
}

function getAccessibleTask(c: Context, id: string): OcrTask | undefined {
  if (isAdminSession(c)) return stmt.getByIdAdmin.get(id) as OcrTask | undefined;
  const userId = c.get("user").id;
  if (!userId) return undefined;
  if (c.get("credential") === "apiKey") {
    const apiKeyId = c.get("apiKeyId");
    if (!apiKeyId) return undefined;
    return stmt.getByIdAndKey.get(id, userId, apiKeyId) as OcrTask | undefined;
  }
  return stmt.getById.get(id, userId) as OcrTask | undefined;
}

function taskApiKey(task: OcrTask) {
  if (!task.api_key_id || !task.api_key_prefix) return null;
  return {
    id: task.api_key_id,
    name: task.api_key_name ?? null,
    key_prefix: task.api_key_prefix,
    revoked_at: task.api_key_revoked_at ?? null,
  };
}

function recordReprocessFailure(task: OcrTask, message: string): void {
  if (task.status !== "completed") {
    stmt.setError.run({ $id: task.id, $error: message });
    return;
  }

  // Parsing has not replaced the result yet, so restore the result's original
  // provenance and completed state instead of turning a valid historical
  // result into a failed task (or associating it with the new fingerprint).
  stmt.restoreCompletedAfterReprocessFailure.run({
    $id: task.id,
    $backend: task.backend,
    $lang: task.lang,
    $ocr_provider: task.ocr_provider,
    $ocr_model: task.ocr_model,
    $config_fingerprint: task.config_fingerprint,
    $start_page_id: task.start_page_id,
    $end_page_id: task.end_page_id,
    $config_version: task.config_version,
    $error: message,
    $completed_at: task.completed_at,
  });
}

interface TaskQueryFilters {
  source?: "web" | "api";
  status?: OcrTask["status"];
  apiKeyId?: string;
  userId?: string;
  searchPattern?: string;
}

function queryTasks(
  c: Context,
  filters: TaskQueryFilters,
  limit: number,
  offset: number,
): { tasks: OcrTask[]; total: number } {
  const conditions: string[] = [];
  const values: string[] = [];
  const admin = isAdminSession(c);

  if (admin) {
    if (filters.userId) {
      conditions.push("t.user_id = ?");
      values.push(filters.userId);
    }
  } else {
    conditions.push("t.user_id = ?");
    values.push(c.get("user").id);
    if (c.get("credential") === "apiKey") {
      conditions.push("t.api_key_id = ?");
      values.push(c.get("apiKeyId") ?? "");
    }
  }

  if (filters.source) {
    conditions.push("t.source = ?");
    values.push(filters.source);
  }
  if (filters.status) {
    conditions.push("t.status = ?");
    values.push(filters.status);
  }
  if (filters.apiKeyId === "none") {
    conditions.push("t.api_key_id IS NULL");
  } else if (filters.apiKeyId) {
    conditions.push("t.api_key_id = ?");
    values.push(filters.apiKeyId);
  }
  if (filters.searchPattern) {
    conditions.push("tasks_fts MATCH ?");
    values.push(filters.searchPattern);
  }

  const ftsJoin = filters.searchPattern ? "JOIN tasks_fts ON tasks_fts.task_id = t.id" : "";
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const snippet = filters.searchPattern ? "snippet(tasks_fts, 2, '', '', '…', 15)" : "NULL";
  const selectSql = `
    SELECT t.id, t.filename, t.original_name, t.status, t.source, t.ocr_provider, t.ocr_model,
           t.backend, t.lang,
           t.progress, t.error, t.created_at, t.completed_at, t.file_size, t.api_key_id,
           u.email AS owner_email, k.name AS api_key_name, k.key_prefix AS api_key_prefix,
           k.revoked_at AS api_key_revoked_at, ${snippet} AS fts_snippet
    FROM tasks t
    ${ftsJoin}
    LEFT JOIN user u ON u.id = t.user_id
    LEFT JOIN api_keys k ON k.id = t.api_key_id
    ${where}
    ORDER BY t.created_at DESC
    LIMIT ? OFFSET ?`;
  const countSql = `SELECT COUNT(*) AS total FROM tasks t ${ftsJoin} ${where}`;

  const tasks = db.prepare(selectSql).all(...values, limit, offset) as OcrTask[];
  const total = (db.prepare(countSql).get(...values) as { total: number }).total;
  return { tasks, total };
}

const getTaskRoute = createRoute({
  method: "get",
  path: "/tasks/{id}",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "Get task detail",
  description: "Retrieve full task info including OCR results, content blocks, and page sizes.",
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: "Task detail",
      content: { "application/json": { schema: TaskSchema } },
    },
    404: {
      description: "Not found",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

tasksApp.openapi(getTaskRoute, (c) => {
  const task = getAccessibleTask(c, c.req.param("id"));
  if (!task) return c.json({ error: "Task not found" }, 404);
  return c.json(serializeTask(task, isAdminSession(c)), 200);
});

const listTasksRoute = createRoute({
  method: "get",
  path: "/tasks",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "List tasks",
  description:
    "Paginated list of OCR tasks. Optionally filter by source (web/api) or search by filename.",
  request: {
    query: z.object({
      page: z.string().optional(),
      limit: z.string().optional(),
      source: z.enum(["web", "api"]).optional(),
      status: z.enum(["pending", "processing", "completed", "failed"]).optional(),
      api_key_id: z.union([z.string().uuid(), z.literal("none")]).optional(),
      user_id: z.string().min(1).optional(),
      search: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: "Task list",
      content: { "application/json": { schema: TaskListSchema } },
    },
  },
});

tasksApp.openapi(listTasksRoute, (c) => {
  const page = Math.max(1, Number(c.req.query("page")) || 1);
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit")) || 20));
  const offset = (page - 1) * limit;
  const { source, status, api_key_id: apiKeyId, user_id: userId } = c.req.valid("query");
  const search = c.req.query("search");
  // Quote each prefix term so FTS operators such as OR/AND/NOT are treated as plain text.
  const normalizedSearch = search?.replace(/[^a-zA-Z0-9一-鿿\s]/g, " ").trim();
  const searchPattern = normalizedSearch
    ? normalizedSearch
        .split(/\s+/)
        .map((term) => `"${term}"*`)
        .join(" ")
    : undefined;
  const admin = isAdminSession(c);
  const { tasks, total } = queryTasks(
    c,
    { source, status, apiKeyId, userId, searchPattern },
    limit,
    offset,
  );

  const taskItems = (
    tasks as (OcrTask & { result_md?: string | null; fts_snippet?: string | null })[]
  ).map((task) => {
    const item = {
      id: task.id,
      filename: task.filename,
      original_name: task.original_name,
      status: task.status,
      source: task.source,
      ocr_provider: task.ocr_provider,
      ocr_model: task.ocr_model,
      backend: task.backend,
      lang: task.lang,
      progress: task.progress,
      error: task.error,
      created_at: task.created_at,
      completed_at: task.completed_at,
      file_size: task.file_size,
      snippet: searchPattern ? (task.fts_snippet ?? null) : null,
      api_key: taskApiKey(task),
    };
    return admin ? { ...item, owner_email: task.owner_email ?? null } : item;
  });

  return c.json(
    {
      tasks: taskItems,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    },
    200,
  );
});

const deleteTaskRoute = createRoute({
  method: "delete",
  path: "/tasks/{id}",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "Delete task",
  description: "Delete a task and its uploaded file.",
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: "Deleted",
      content: { "application/json": { schema: z.object({ message: z.string() }) } },
    },
    404: {
      description: "Not found",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

tasksApp.openapi(deleteTaskRoute, (c) => {
  const userId = getUserId(c);
  const admin = isAdminSession(c);
  const task = getAccessibleTask(c, c.req.param("id"));
  if (!task) return c.json({ error: "Task not found" }, 404);
  cleanFile(join(UPLOAD_DIR, task.filename));
  if (admin) stmt.deleteByIdAdmin.run(c.req.param("id"));
  else stmt.deleteById.run(c.req.param("id"), userId);
  return c.json({ message: "Deleted" }, 200);
});

const batchDeleteRoute = createRoute({
  method: "post",
  path: "/tasks/batch-delete",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "Batch delete tasks",
  description: "Delete multiple tasks and their uploaded files by ID.",
  request: {
    body: {
      content: {
        "application/json": {
          schema: BatchDeleteRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Deleted",
      content: { "application/json": { schema: z.object({ deleted: z.number() }) } },
    },
    400: {
      description: "Bad request",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

tasksApp.openapi(batchDeleteRoute, (c) => {
  const body = c.req.valid("json");
  const { ids } = body;
  if (!ids.length) return c.json({ error: "No IDs provided" }, 400);
  const userId = c.get("user").id;
  const admin = isAdminSession(c);

  const accessible = [
    ...new Map(
      ids
        .map((id) => getAccessibleTask(c, id))
        .filter((task): task is OcrTask => Boolean(task))
        .map((task) => [task.id, task]),
    ).values(),
  ];
  for (const task of accessible) cleanFile(join(UPLOAD_DIR, task.filename));
  const accessibleIds = accessible.map((task) => task.id);
  if (!accessibleIds.length) return c.json({ deleted: 0 }, 200);
  if (admin) stmt.deleteByIdsAdmin(accessibleIds);
  else stmt.deleteByIds(accessibleIds, userId);
  return c.json({ deleted: accessibleIds.length }, 200);
});

const updateContentRoute = createRoute({
  method: "patch",
  path: "/tasks/{id}",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "Update task content",
  description: "Manually edit the recognized text content (markdown and/or content blocks).",
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: {
        "application/json": {
          schema: UpdateTaskRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Updated",
      content: { "application/json": { schema: TaskSchema } },
    },
    404: {
      description: "Not found",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

tasksApp.openapi(updateContentRoute, (c) => {
  const userId = getUserId(c);
  const admin = isAdminSession(c);
  const task = getAccessibleTask(c, c.req.param("id"));
  if (!task) return c.json({ error: "Task not found" }, 404);

  const body = c.req.valid("json");
  const newMd = body.result_md ?? task.result_md;
  const newCl = body.content_list ? JSON.stringify(body.content_list) : task.content_list;

  const values = { $id: task.id, $result_md: newMd, $content_list: newCl };
  if (admin) stmt.updateContentAdmin.run(values);
  else stmt.updateContent.run({ ...values, $user_id: userId });

  const updated = getAccessibleTask(c, task.id) as OcrTask;
  return c.json(serializeTask(updated, admin), 200);
});

const reprocessRoute = createRoute({
  method: "post",
  path: "/tasks/{id}/reprocess",
  security: [{ BearerAuth: [] }],
  tags: ["Tasks"],
  summary: "Reprocess task",
  description:
    "Re-run OCR on the task's file. A full reprocess may select a configured provider/model. Optionally rotate by a specific angle before re-processing. For PDFs, use page_indices to only re-OCR selected pages.",
  request: {
    params: z.object({
      id: z.string().uuid(),
    }),
    body: {
      content: {
        "application/json": {
          schema: ReprocessRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Reprocessing started",
      content: {
        "application/json": {
          schema: z.object({ id: z.string(), status: z.string(), message: z.string() }),
        },
      },
    },
    400: {
      description: "Invalid reprocessing options",
      content: { "application/json": { schema: ErrorSchema } },
    },
    404: {
      description: "Not found",
      content: { "application/json": { schema: ErrorSchema } },
    },
    409: {
      description: "Selected OCR provider does not support the requested reprocessing mode",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

tasksApp.openapi(reprocessRoute, async (c) => {
  const task = getAccessibleTask(c, c.req.param("id"));
  if (!task) return c.json({ error: "Task not found" }, 404);

  const filePath = join(UPLOAD_DIR, task.filename);
  if (!existsSync(filePath)) return c.json({ error: "Source file not found" }, 404);

  const body = c.req.valid("json");
  const configuredSettings = getSystemSettings();

  const isPdfTask = extname(task.original_name).toLowerCase() === ".pdf";
  const validAngles = new Set([0, 90, 180, 270]);
  if (body.rotate !== undefined && !validAngles.has(body.rotate)) {
    return c.json({ error: "Rotation must be 0, 90, 180, or 270 degrees" }, 400);
  }
  const rotationPageIndices: number[] = [];
  for (const [page, angle] of Object.entries(body.rotations ?? {})) {
    if (!/^(?:0|[1-9]\d*)$/.test(page) || !validAngles.has(angle)) {
      return c.json(
        {
          error:
            "Per-page rotations require non-negative integer page indices and 0/90/180/270 degree angles",
        },
        400,
      );
    }
    rotationPageIndices.push(Number(page));
  }
  const requestedPageIndices = [
    ...(body.page_indices ?? []),
    ...(body.rotate_pages ?? []),
    ...rotationPageIndices,
  ];
  if (!isPdfTask && requestedPageIndices.length > 0) {
    return c.json({ error: "Page-specific Re-OCR options require a PDF source file" }, 400);
  }
  const hasPageSpecificReprocess =
    isPdfTask &&
    (Boolean(body.page_indices?.length) ||
      Boolean(body.rotations && Object.keys(body.rotations).length > 0) ||
      Boolean(body.rotate_pages?.length));

  // With no explicit selection, a partial reprocess keeps the task's original
  // provider/model. This avoids coupling historical page repair to a later
  // administrator change of the system default. Other recognition settings
  // still come from the current configuration and are checked by fingerprint.
  const selection =
    hasPageSpecificReprocess && body.ocr_provider === undefined && body.ocr_model === undefined
      ? { ocr_provider: task.ocr_provider, ocr_model: task.ocr_model ?? undefined }
      : { ocr_provider: body.ocr_provider, ocr_model: body.ocr_model };
  let settings: typeof configuredSettings;
  try {
    settings = withOcrSelection(configuredSettings, selection);
  } catch {
    return c.json({ error: "Invalid OCR provider or model" }, 400);
  }

  // Reprocessing can mutate both the source file (rotation) and the stored task
  // metadata. Reject an input unsupported by the effective provider before
  // performing any of those mutations.
  try {
    validateProviderInput(settings, task.original_name);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unsupported OCR input";
    return c.json({ error: message }, 409);
  }

  const currentModel = ocrModelFor(settings);
  const persistedPageRange = hasPageSpecificReprocess
    ? {
        start_page_id: task.start_page_id ?? undefined,
        end_page_id: task.end_page_id ?? undefined,
      }
    : {};
  const currentFingerprint = recognitionFingerprint(settings, persistedPageRange);

  // A partial result is merged with blocks produced by the task's original
  // recognition configuration. Mixing providers/models/settings would make
  // the resulting document look like a complete result for the new cache
  // fingerprint, so require a full reprocess when provenance differs.
  if (
    hasPageSpecificReprocess &&
    (task.ocr_provider !== settings.ocr_provider ||
      task.ocr_model !== currentModel ||
      task.config_fingerprint !== currentFingerprint)
  ) {
    return c.json(
      {
        error:
          "Partial-page Re-OCR requires the task's original OCR provider, model, and recognition settings; run a full reprocess to use the current configuration",
      },
      409,
    );
  }

  const provider = createOcrProvider(settings);
  if (hasPageSpecificReprocess && !provider.capabilities.boundingBoxes) {
    return c.json({ error: "The selected OCR provider does not support partial-page Re-OCR" }, 409);
  }

  if (isPdfTask && requestedPageIndices.length > 0) {
    let pageCount: number;
    try {
      const source = await PDFDocument.load(await Bun.file(filePath).arrayBuffer());
      pageCount = source.getPageCount();
    } catch {
      return c.json({ error: "Unable to validate the source PDF page range" }, 400);
    }
    if (requestedPageIndices.some((pageIndex) => pageIndex >= pageCount)) {
      return c.json(
        { error: `Page index is outside the source PDF's ${pageCount}-page range` },
        400,
      );
    }
  }

  if (body.rotations && Object.keys(body.rotations).length > 0) {
    for (const [pageStr, angle] of Object.entries(body.rotations)) {
      const pageIdx = Number(pageStr);
      if (angle && [90, 180, 270].includes(angle)) {
        await rotateFile(filePath, angle, [pageIdx]);
      }
    }
    if (!body.page_indices?.length) {
      body.page_indices = Object.keys(body.rotations)
        .map(Number)
        .sort((a, b) => a - b);
    }
  }

  if (body.rotate && body.rotate !== 0 && !body.rotations) {
    await rotateFile(filePath, body.rotate, body.rotate_pages);
  }

  const options: OcrParseOptions = {};
  stmt.setConfig.run({
    $id: task.id,
    $backend: settings.backend,
    $lang: settings.lang,
    $ocr_provider: settings.ocr_provider,
    $ocr_model: currentModel,
    $config_fingerprint: currentFingerprint,
    $start_page_id: hasPageSpecificReprocess ? task.start_page_id : null,
    $end_page_id: hasPageSpecificReprocess ? task.end_page_id : null,
    $config_version: settings.version,
  });

  if (body.page_indices?.length) {
    const pageIndices = body.page_indices.sort((a, b) => a - b);

    stmt.setStatus.run({ $id: task.id, $status: "processing" });

    (async () => {
      let tmpPath: string | undefined;
      try {
        tmpPath = await extractPdfPages(filePath, pageIndices);
        options.onProgress = (progress) => {
          stmt.setProgress.run({ $id: task.id, $progress: JSON.stringify(progress) });
        };
        const result = await parseDocument(tmpPath, task.original_name, settings, options);
        if (result.contentList.length === 0) {
          throw new Error(
            "Partial-page Re-OCR returned no positioned content blocks; the existing result was preserved",
          );
        }

        const pageIndexSet = new Set(pageIndices);
        const existingBlocks: ContentBlock[] = task.content_list
          ? JSON.parse(task.content_list)
          : [];
        const otherBlocks = existingBlocks.filter((b) => !pageIndexSet.has(b.page_idx ?? 0));
        const newBlocks = result.contentList.map((b) => ({
          ...b,
          page_idx: pageIndices[b.page_idx ?? 0],
        }));
        const merged = [...otherBlocks, ...newBlocks].sort((a, b) => {
          const pa = a.page_idx ?? 0;
          const pb = b.page_idx ?? 0;
          if (pa !== pb) return pa - pb;
          return (a.bbox?.[1] ?? 0) - (b.bbox?.[1] ?? 0);
        });

        const existingPages: { width: number; height: number }[] = task.pages
          ? JSON.parse(task.pages)
          : [];
        for (let i = 0; i < pageIndices.length; i++) {
          const origIdx = pageIndices[i];
          const updatedPage = result.pages[i];
          if (origIdx !== undefined && updatedPage && origIdx < existingPages.length) {
            existingPages[origIdx] = updatedPage;
          }
        }

        const pageMds = new Map<number, string[]>();
        for (const block of merged) {
          const pi = block.page_idx ?? 0;
          let chunks = pageMds.get(pi);
          if (!chunks) {
            chunks = [];
            pageMds.set(pi, chunks);
          }
          const markdown = contentBlockMarkdown(block);
          if (markdown) chunks.push(markdown);
        }
        const sortedPages = [...pageMds.keys()].sort((a, b) => a - b);
        const newMd = sortedPages
          .map((pi) => pageMds.get(pi)?.join("\n\n") ?? "")
          .join("\n\n---\n\n");

        stmt.setResult.run({
          $id: task.id,
          $result_md: newMd,
          $content_list: JSON.stringify(merged),
          $pages: JSON.stringify(existingPages),
        });
        stmt.setProgress.run({ $id: task.id, $progress: null });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        recordReprocessFailure(task, message);
        stmt.setProgress.run({ $id: task.id, $progress: null });
      } finally {
        if (tmpPath)
          try {
            unlinkSync(tmpPath);
          } catch {
            /* ignore */
          }
      }
    })();

    const label = pageIndices.map((i) => i + 1).join(", ");
    return c.json(
      {
        id: task.id,
        status: "processing",
        message: `Re-OCR page(s) ${label} started`,
      },
      200,
    );
  }

  stmt.setStatus.run({ $id: task.id, $status: "pending" });
  processTask(
    { id: task.id, original_name: task.original_name },
    filePath,
    settings,
    options,
    task.status === "completed" ? (message) => recordReprocessFailure(task, message) : undefined,
  );

  return c.json({ id: task.id, status: "pending", message: "Reprocessing started" }, 200);
});

tasksApp.get("/files/:filename", async (c) => {
  const userId = getUserId(c);
  const filename = c.req.param("filename");
  let task: OcrTask | undefined;
  if (isAdminSession(c)) {
    task = db.prepare(`SELECT * FROM tasks WHERE filename = ?`).get(filename) as
      | OcrTask
      | undefined;
  } else if (c.get("credential") === "apiKey") {
    task = db
      .prepare(`SELECT * FROM tasks WHERE filename = ? AND user_id = ? AND api_key_id = ?`)
      .get(filename, userId, c.get("apiKeyId") ?? "") as OcrTask | undefined;
  } else {
    task = db
      .prepare(`SELECT * FROM tasks WHERE filename = ? AND user_id = ?`)
      .get(filename, userId) as OcrTask | undefined;
  }
  if (!task) return c.json({ error: "File not found" }, 404);

  const filepath = join(UPLOAD_DIR, filename);
  if (!existsSync(filepath)) return c.json({ error: "File not found" }, 404);

  const ext = extname(filename).toLowerCase();
  const mime = MIME_MAP[ext] || "application/octet-stream";
  const file = Bun.file(filepath);
  return new Response(file, {
    headers: { "Content-Type": mime, "Cache-Control": "private, no-store" },
  });
});

tasksApp.get("/files/img/:filename", async (c) => {
  const userId = getUserId(c);
  const filename = c.req.param("filename");
  let task: OcrTask | undefined;
  if (isAdminSession(c)) {
    task = db
      .prepare(`SELECT * FROM tasks WHERE result_md LIKE ? OR content_list LIKE ? LIMIT 1`)
      .get(`%${filename}%`, `%${filename}%`) as OcrTask | undefined;
  } else if (c.get("credential") === "apiKey") {
    task = db
      .prepare(
        `SELECT * FROM tasks
         WHERE (result_md LIKE ? OR content_list LIKE ?) AND user_id = ? AND api_key_id = ?
         LIMIT 1`,
      )
      .get(`%${filename}%`, `%${filename}%`, userId, c.get("apiKeyId") ?? "") as
      | OcrTask
      | undefined;
  } else {
    task = db
      .prepare(
        `SELECT * FROM tasks
         WHERE (result_md LIKE ? OR content_list LIKE ?) AND user_id = ? LIMIT 1`,
      )
      .get(`%${filename}%`, `%${filename}%`, userId) as OcrTask | undefined;
  }
  if (!task) return c.json({ error: "Image not found" }, 404);

  const filepath = join(UPLOAD_DIR, "img", filename);
  if (!existsSync(filepath)) return c.json({ error: "Image not found" }, 404);

  const ext = extname(filename).toLowerCase();
  const mime = MIME_MAP[ext] || "application/octet-stream";
  const file = Bun.file(filepath);
  return new Response(file, {
    headers: { "Content-Type": mime, "Cache-Control": "private, no-store" },
  });
});
