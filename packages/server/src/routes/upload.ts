import { mkdirSync } from "node:fs";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { v4 as uuid } from "uuid";
import { type OcrTask, stmt } from "../db.ts";
import { parseDocument, validateProviderInput } from "../ocr/service.ts";
import {
  getSystemSettings,
  MINERU_BACKENDS,
  ocrModelFor,
  recognitionFingerprint,
  withOcrSelection,
} from "../settings.ts";
import { processTask, readUploadFile, saveBuffer, saveForCached, UPLOAD_DIR } from "./helpers.ts";
import {
  ApiParseRequestSchema,
  ErrorSchema,
  OcrOptionsSchema,
  SyncResultSchema,
  TaskCreatedSchema,
  UploadRequestSchema,
} from "./schemas.ts";

mkdirSync(UPLOAD_DIR, { recursive: true });

export const uploadApp = new OpenAPIHono();

function requestSettings<T extends ReturnType<typeof getSystemSettings>>(
  configured: T,
  body: Record<string, unknown>,
): T {
  return withOcrSelection(configured, {
    ocr_provider: body.ocr_provider,
    ocr_model: body.ocr_model,
  });
}

function declaredBodyExceedsLimit(contentLength: string | undefined, maxUploadMb: number): boolean {
  if (!contentLength) return false;
  const bytes = Number(contentLength);
  return Number.isFinite(bytes) && bytes > maxUploadMb * 1024 * 1024;
}

const ocrOptionsRoute = createRoute({
  method: "get",
  path: "/api/ocr-options",
  security: [{ BearerAuth: [] }],
  tags: ["API"],
  summary: "List selectable OCR providers and models",
  description:
    "Returns non-sensitive request options and defaults. Provider endpoints and credentials are never exposed.",
  responses: {
    200: {
      description: "Selectable OCR providers and models",
      content: { "application/json": { schema: OcrOptionsSchema } },
    },
  },
});

uploadApp.openapi(ocrOptionsRoute, (c) => {
  const settings = getSystemSettings();
  return c.json(
    {
      providers: [
        {
          id: "mineru" as const,
          label: "MineRU",
          models: [...MINERU_BACKENDS],
          default_model: settings.backend,
          allow_custom_model: false,
        },
        {
          id: "unlimited-ocr-vllm" as const,
          label: "Unlimited-OCR (OpenAI-compatible)",
          models: [settings.unlimited_ocr_model],
          default_model: settings.unlimited_ocr_model,
          allow_custom_model: true,
        },
      ],
      default_provider: settings.ocr_provider,
      default_model: ocrModelFor(settings),
    },
    200,
  );
});

const uploadRoute = createRoute({
  method: "post",
  path: "/upload",
  tags: ["Upload"],
  summary: "Upload file for OCR (async)",
  description:
    "Upload a file via the web UI. Returns immediately with a task ID. Poll GET /tasks/{id} for results.",
  request: {
    body: {
      content: {
        "multipart/form-data": {
          schema: UploadRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Task created",
      content: { "application/json": { schema: TaskCreatedSchema } },
    },
    400: {
      description: "Bad request",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

uploadApp.openapi(uploadRoute, async (c) => {
  const configuredSettings = getSystemSettings();
  if (declaredBodyExceedsLimit(c.req.header("Content-Length"), configuredSettings.max_upload_mb)) {
    return c.json(
      { error: `Request exceeds the ${configuredSettings.max_upload_mb} MB upload limit` },
      400,
    );
  }
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "No file uploaded" }, 400);

  let settings: typeof configuredSettings;
  try {
    settings = requestSettings(configuredSettings, body);
  } catch {
    return c.json({ error: "Invalid OCR provider or model" }, 400);
  }

  const userId = c.get("user").id;

  let buf: ArrayBuffer, hash: string, ext: string;
  try {
    ({ buf, hash, ext } = await readUploadFile(file, settings.max_upload_mb));
    validateProviderInput(settings, file.name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid file" }, 400);
  }
  const id = uuid();
  const backend = settings.backend;
  const lang = settings.lang;
  const ocrModel = ocrModelFor(settings);
  const configFingerprint = recognitionFingerprint(settings);

  const existing = stmt.findByHash.get(userId, hash, configFingerprint) as OcrTask | undefined;
  if (existing) {
    const saved = await saveForCached(existing.filename, buf, ext);
    stmt.insertCached.run({
      $id: id,
      $filename: saved.filename,
      $original_name: file.name,
      $source: "web",
      $backend: backend,
      $lang: lang,
      $file_size: buf.byteLength,
      $file_hash: hash,
      $result_md: existing.result_md,
      $content_list: existing.content_list,
      $pages: existing.pages,
      $user_id: userId,
      $api_key_id: null,
      $ocr_provider: settings.ocr_provider,
      $ocr_model: ocrModel,
      $config_fingerprint: configFingerprint,
      $start_page_id: null,
      $end_page_id: null,
      $config_version: settings.version,
    });
    return c.json(
      { id, status: "completed" as const, message: "Duplicate file, returning cached result" },
      200,
    );
  }

  const saved = await saveBuffer(buf, ext);

  stmt.insert.run({
    $id: id,
    $filename: saved.filename,
    $original_name: file.name,
    $status: "pending",
    $source: "web",
    $backend: backend,
    $lang: lang,
    $file_size: buf.byteLength,
    $file_hash: hash,
    $user_id: userId,
    $api_key_id: null,
    $ocr_provider: settings.ocr_provider,
    $ocr_model: ocrModel,
    $config_fingerprint: configFingerprint,
    $start_page_id: null,
    $end_page_id: null,
    $config_version: settings.version,
  });

  processTask({ id, original_name: file.name }, saved.path, settings);
  return c.json({ id, status: "pending" as const, message: "Processing started" }, 200);
});

const parseAsyncRoute = createRoute({
  method: "post",
  path: "/api/parse",
  security: [{ BearerAuth: [] }],
  tags: ["API"],
  summary: "Parse file (async)",
  description:
    "Submit a file for OCR processing. Returns a task ID immediately. Poll GET /tasks/{id} for results.",
  request: {
    body: {
      content: {
        "multipart/form-data": {
          schema: ApiParseRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Task created",
      content: { "application/json": { schema: TaskCreatedSchema } },
    },
    400: {
      description: "Bad request",
      content: { "application/json": { schema: ErrorSchema } },
    },
  },
});

uploadApp.openapi(parseAsyncRoute, async (c) => {
  const configuredSettings = getSystemSettings();
  if (declaredBodyExceedsLimit(c.req.header("Content-Length"), configuredSettings.max_upload_mb)) {
    return c.json(
      { error: `Request exceeds the ${configuredSettings.max_upload_mb} MB upload limit` },
      400,
    );
  }
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "No file uploaded" }, 400);

  let settings: typeof configuredSettings;
  try {
    settings = requestSettings(configuredSettings, body);
  } catch {
    return c.json({ error: "Invalid OCR provider or model" }, 400);
  }

  const userId = c.get("user").id;
  const apiKeyId = c.get("apiKeyId") ?? null;

  let buf: ArrayBuffer, hash: string, ext: string;
  try {
    ({ buf, hash, ext } = await readUploadFile(file, settings.max_upload_mb));
    validateProviderInput(settings, file.name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid file" }, 400);
  }
  const id = uuid();
  const backend = settings.backend;
  const langList = [settings.lang];
  const startPageId = body.start_page_id ? Number(body.start_page_id) : undefined;
  const endPageId = body.end_page_id ? Number(body.end_page_id) : undefined;
  if (
    (startPageId !== undefined && (!Number.isInteger(startPageId) || startPageId < 0)) ||
    (endPageId !== undefined && (!Number.isInteger(endPageId) || endPageId < 0)) ||
    (startPageId !== undefined && endPageId !== undefined && endPageId < startPageId)
  ) {
    return c.json({ error: "Invalid page range" }, 400);
  }
  const ocrModel = ocrModelFor(settings);
  const configFingerprint = recognitionFingerprint(settings, {
    start_page_id: startPageId,
    end_page_id: endPageId,
  });

  const existing = stmt.findByHash.get(userId, hash, configFingerprint) as OcrTask | undefined;
  if (existing) {
    const saved = await saveForCached(existing.filename, buf, ext);
    stmt.insertCached.run({
      $id: id,
      $filename: saved.filename,
      $original_name: file.name,
      $source: "api",
      $backend: backend,
      $lang: langList[0] || "ch",
      $file_size: buf.byteLength,
      $file_hash: hash,
      $result_md: existing.result_md,
      $content_list: existing.content_list,
      $pages: existing.pages,
      $user_id: userId,
      $api_key_id: apiKeyId,
      $ocr_provider: settings.ocr_provider,
      $ocr_model: ocrModel,
      $config_fingerprint: configFingerprint,
      $start_page_id: startPageId ?? null,
      $end_page_id: endPageId ?? null,
      $config_version: settings.version,
    });
    return c.json(
      { id, status: "completed" as const, message: "Duplicate file, returning cached result" },
      200,
    );
  }

  const saved = await saveBuffer(buf, ext);

  stmt.insert.run({
    $id: id,
    $filename: saved.filename,
    $original_name: file.name,
    $status: "pending",
    $source: "api",
    $backend: backend,
    $lang: langList[0] || "ch",
    $file_size: buf.byteLength,
    $file_hash: hash,
    $user_id: userId,
    $api_key_id: apiKeyId,
    $ocr_provider: settings.ocr_provider,
    $ocr_model: ocrModel,
    $config_fingerprint: configFingerprint,
    $start_page_id: startPageId ?? null,
    $end_page_id: endPageId ?? null,
    $config_version: settings.version,
  });

  const options = {
    start_page_id: startPageId,
    end_page_id: endPageId,
  };

  processTask({ id, original_name: file.name }, saved.path, settings, options);
  return c.json({ id, status: "pending" as const, message: "Processing started" }, 200);
});

const parseSyncRoute = createRoute({
  method: "post",
  path: "/api/parse/sync",
  security: [{ BearerAuth: [] }],
  tags: ["API"],
  summary: "Parse file (sync)",
  description:
    "Submit a file and wait for OCR results. Blocks until processing is complete (may take minutes for large files).",
  request: {
    body: {
      content: {
        "multipart/form-data": {
          schema: ApiParseRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "OCR result",
      content: { "application/json": { schema: SyncResultSchema } },
    },
    400: {
      description: "Bad request",
      content: { "application/json": { schema: ErrorSchema } },
    },
    500: {
      description: "Processing failed",
      content: {
        "application/json": {
          schema: z.object({ id: z.string(), status: z.literal("failed"), error: z.string() }),
        },
      },
    },
  },
});

uploadApp.openapi(parseSyncRoute, async (c) => {
  const configuredSettings = getSystemSettings();
  if (declaredBodyExceedsLimit(c.req.header("Content-Length"), configuredSettings.max_upload_mb)) {
    return c.json(
      { error: `Request exceeds the ${configuredSettings.max_upload_mb} MB upload limit` },
      400,
    );
  }
  const body = await c.req.parseBody();
  const file = body.file;
  if (!(file instanceof File)) return c.json({ error: "No file uploaded" }, 400);

  let settings: typeof configuredSettings;
  try {
    settings = requestSettings(configuredSettings, body);
  } catch {
    return c.json({ error: "Invalid OCR provider or model" }, 400);
  }

  const userId = c.get("user").id;
  const apiKeyId = c.get("apiKeyId") ?? null;

  let buf: ArrayBuffer, hash: string, ext: string;
  try {
    ({ buf, hash, ext } = await readUploadFile(file, settings.max_upload_mb));
    validateProviderInput(settings, file.name);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid file" }, 400);
  }
  const id = uuid();
  const backend = settings.backend;
  const langList = [settings.lang];
  const startPageId = body.start_page_id ? Number(body.start_page_id) : undefined;
  const endPageId = body.end_page_id ? Number(body.end_page_id) : undefined;
  if (
    (startPageId !== undefined && (!Number.isInteger(startPageId) || startPageId < 0)) ||
    (endPageId !== undefined && (!Number.isInteger(endPageId) || endPageId < 0)) ||
    (startPageId !== undefined && endPageId !== undefined && endPageId < startPageId)
  ) {
    return c.json({ error: "Invalid page range" }, 400);
  }
  const ocrModel = ocrModelFor(settings);
  const configFingerprint = recognitionFingerprint(settings, {
    start_page_id: startPageId,
    end_page_id: endPageId,
  });

  const existing = stmt.findByHash.get(userId, hash, configFingerprint) as OcrTask | undefined;
  if (existing) {
    const saved = await saveForCached(existing.filename, buf, ext);
    stmt.insertCached.run({
      $id: id,
      $filename: saved.filename,
      $original_name: file.name,
      $source: "api",
      $backend: backend,
      $lang: langList[0] || "ch",
      $file_size: buf.byteLength,
      $file_hash: hash,
      $result_md: existing.result_md,
      $content_list: existing.content_list,
      $pages: existing.pages,
      $user_id: userId,
      $api_key_id: apiKeyId,
      $ocr_provider: settings.ocr_provider,
      $ocr_model: ocrModel,
      $config_fingerprint: configFingerprint,
      $start_page_id: startPageId ?? null,
      $end_page_id: endPageId ?? null,
      $config_version: settings.version,
    });
    return c.json(
      {
        id,
        status: "completed" as const,
        markdown: existing.result_md || "",
        content_list: existing.content_list ? JSON.parse(existing.content_list) : [],
        pages: existing.pages ? JSON.parse(existing.pages) : [],
      },
      200,
    );
  }

  const saved = await saveBuffer(buf, ext);

  stmt.insert.run({
    $id: id,
    $filename: saved.filename,
    $original_name: file.name,
    $status: "pending",
    $source: "api",
    $backend: backend,
    $lang: langList[0] || "ch",
    $file_size: buf.byteLength,
    $file_hash: hash,
    $user_id: userId,
    $api_key_id: apiKeyId,
    $ocr_provider: settings.ocr_provider,
    $ocr_model: ocrModel,
    $config_fingerprint: configFingerprint,
    $start_page_id: startPageId ?? null,
    $end_page_id: endPageId ?? null,
    $config_version: settings.version,
  });

  const options = {
    start_page_id: startPageId,
    end_page_id: endPageId,
  };

  try {
    stmt.setStatus.run({ $id: id, $status: "processing" });
    const result = await parseDocument(saved.path, file.name, settings, options);
    stmt.setResult.run({
      $id: id,
      $result_md: result.markdown,
      $content_list: JSON.stringify(result.contentList),
      $pages: JSON.stringify(result.pages),
    });
    return c.json(
      {
        id,
        status: "completed" as const,
        markdown: result.markdown,
        content_list: result.contentList,
        pages: result.pages,
      },
      200,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    stmt.setError.run({ $id: id, $error: message });
    return c.json({ id, status: "failed" as const, error: message }, 500);
  }
});
