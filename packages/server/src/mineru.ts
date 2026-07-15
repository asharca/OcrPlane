import { mkdirSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { degrees, PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { v4 as uuid } from "uuid";
import type { ContentBlock } from "./db.ts";
import { logger } from "./logger.ts";

export function applyImageUrls(
  blocks: ContentBlock[],
  urlMap: Record<string, string>,
): ContentBlock[] {
  return blocks.map((block) => {
    if (!block.img_path) return block;
    const key = block.img_path.replace(/^images\//, "");
    const img_url = urlMap[key];
    if (!img_url) return block;
    return { ...block, img_url };
  });
}

const DEFAULT_MINERU_URL = process.env.MINERU_URL || "http://10.0.10.2:8001";
export const MINERU_PROTOCOL_VERSION = 2;

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".bmp", ".tiff", ".gif", ".webp"]);

export interface ParseOptions {
  backend?: string;
  lang_list?: string[];
  parse_method?: string;
  formula_enable?: boolean;
  table_enable?: boolean;
  image_analysis?: boolean;
  server_url?: string | null;
  start_page_id?: number;
  end_page_id?: number;
  mineru_url?: string;
  onProgress?: (progress: { state: string; message?: string }) => void;
}

export interface ParseResult {
  markdown: string;
  contentList: ContentBlock[];
  pages: { width: number; height: number }[];
  raw: unknown;
}

/**
 * Manually rotate a file by a specific angle.
 * For images: rotate with sharp.
 * For PDFs: apply rotation via pdf-lib metadata (setRotation).
 */
export async function rotateFile(
  filePath: string,
  angle: number,
  pageIndices?: number[],
): Promise<void> {
  const validAngles = [90, 180, 270];
  if (!validAngles.includes(angle)) return;

  const ext = extname(filePath).toLowerCase();

  if (IMAGE_EXTS.has(ext)) {
    const buf = await Bun.file(filePath).arrayBuffer();
    const rotated = await sharp(Buffer.from(buf)).rotate(angle).toBuffer();
    await Bun.write(filePath, rotated);
    logger.info("[rotate] image rotated", { angle });
    return;
  }

  if (ext === ".pdf") {
    const pdfBytes = await Bun.file(filePath).arrayBuffer();
    const srcPdf = await PDFDocument.load(pdfBytes);
    const numPages = srcPdf.getPageCount();

    const rotateSet = pageIndices ? new Set(pageIndices) : null;

    for (let i = 0; i < numPages; i++) {
      const shouldRotate = rotateSet === null || rotateSet.has(i);
      if (shouldRotate) {
        const page = srcPdf.getPage(i);
        const currentRotation = page.getRotation().angle;
        page.setRotation(degrees(currentRotation + angle));
        logger.info("[rotate] pdf page rotated", { page: i + 1, total: numPages, angle });
      } else {
        logger.info("[rotate] pdf page kept", { page: i + 1, total: numPages });
      }
    }

    const rotatedBytes = await srcPdf.save();
    await Bun.write(filePath, rotatedBytes);
    return;
  }
}

/**
 * Extract specific pages from a PDF into a temporary file.
 * Returns the temp file path. Caller is responsible for cleanup.
 */
export async function extractPdfPages(filePath: string, pageIndices: number[]): Promise<string> {
  const pdfBytes = await Bun.file(filePath).arrayBuffer();
  const srcPdf = await PDFDocument.load(pdfBytes);
  const newPdf = await PDFDocument.create();

  const copiedPages = await newPdf.copyPages(srcPdf, pageIndices);
  for (const page of copiedPages) {
    newPdf.addPage(page);
  }

  const tmpPath = join(dirname(filePath), `_extract_${uuid()}.pdf`);
  await Bun.write(tmpPath, await newPdf.save());
  return tmpPath;
}

export function buildMineRuForm(
  filePath: string,
  originalName: string,
  options: ParseOptions,
): FormData {
  const form = new FormData();
  const fileBlob = Bun.file(filePath);
  form.append("files", fileBlob, originalName);
  form.append("return_md", "true");
  form.append("return_content_list", "true");
  form.append("return_middle_json", "true");
  form.append("return_images", "true");
  form.append("return_model_output", "false");
  form.append("response_format_zip", "false");
  form.append("return_original_file", "false");
  form.append("client_side_output_generation", "false");
  form.append("backend", options.backend || "hybrid-auto-engine");

  const langs = options.lang_list?.length ? options.lang_list : ["ch"];
  for (const lang of langs) {
    form.append("lang_list", lang);
  }

  if (options.parse_method) form.append("parse_method", options.parse_method);
  if (options.formula_enable !== undefined)
    form.append("formula_enable", String(options.formula_enable));
  if (options.table_enable !== undefined) form.append("table_enable", String(options.table_enable));
  if (options.image_analysis !== undefined)
    form.append("image_analysis", String(options.image_analysis));
  if (options.server_url?.trim()) form.append("server_url", options.server_url.trim());
  if (options.start_page_id !== undefined)
    form.append("start_page_id", String(options.start_page_id));
  if (options.end_page_id !== undefined) form.append("end_page_id", String(options.end_page_id));

  return form;
}

const POLL_INTERVAL = 2000;
const SUPPORTED_TASK_STATES = new Set([
  "pending",
  "processing",
  "completed",
  "failed",
  "running",
  "done",
  "success",
  "error",
]);

type ProgressCallback = (progress: { state: string; message?: string }) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function hasRequiredResultOutputs(entry: Record<string, unknown>): boolean {
  return (
    typeof entry.md_content === "string" &&
    Array.isArray(parseJsonValue(entry.content_list)) &&
    isRecord(parseJsonValue(entry.middle_json))
  );
}

function getResultEntries(json: Record<string, unknown>): Record<string, unknown>[] {
  const results = json.results;
  if (!isRecord(results)) {
    throw new Error("MineRU result did not contain an object-shaped results field");
  }

  const entries = Object.values(results);
  if (entries.length === 0 || entries.some((entry) => !isRecord(entry))) {
    throw new Error("MineRU result did not contain any valid result entries");
  }
  const validEntries = entries as Record<string, unknown>[];
  if (validEntries.some((entry) => !hasRequiredResultOutputs(entry))) {
    throw new Error("MineRU result entry is missing required output fields");
  }
  return validEntries;
}

function resolveTaskUrl(mineruUrl: string, value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`MineRU returned an invalid ${field}`);
  }

  const baseUrl = new URL(`${mineruUrl.replace(/\/+$/, "")}/`);
  const resolved = new URL(value, baseUrl);
  if (resolved.origin !== baseUrl.origin) {
    throw new Error(`MineRU returned a cross-origin ${field}`);
  }
  return resolved.toString();
}

async function pollFetch(url: string, timeout: number): Promise<Response | null> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(timeout) });
  } catch {
    return null;
  }
}

export async function submitAndPoll(
  mineruUrl: string,
  form: FormData,
  onProgress?: ProgressCallback,
  pollInterval = POLL_INTERVAL,
): Promise<Record<string, unknown>> {
  const submitRes = await fetch(`${mineruUrl}/tasks`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(60_000),
  });

  if (submitRes.status !== 202) {
    const text = await submitRes.text();
    throw new Error(`MineRU submit failed ${submitRes.status}; expected 202: ${text}`);
  }

  const submitJson = (await submitRes.json()) as Record<string, unknown>;
  const taskId = submitJson.task_id;
  if (typeof taskId !== "string" || !taskId.trim()) {
    throw new Error("MineRU returned an invalid task_id");
  }
  const statusUrl = resolveTaskUrl(mineruUrl, submitJson.status_url, "status_url");
  const resultUrl = resolveTaskUrl(mineruUrl, submitJson.result_url, "result_url");

  const queuedAhead = typeof submitJson.queued_ahead === "number" ? submitJson.queued_ahead : 0;
  onProgress?.({
    state: "pending",
    message: queuedAhead > 0 ? `Queued (${queuedAhead} ahead)` : "Queued",
  });

  // MineRU owns the task lifetime; poll until it reports a terminal state.
  while (true) {
    await new Promise((r) => setTimeout(r, pollInterval));

    const statusRes = await pollFetch(statusUrl, 30_000);
    if (!statusRes) continue;
    if (!statusRes.ok) {
      if (statusRes.status >= 500) continue;
      const text = await statusRes.text();
      throw new Error(`MineRU status failed ${statusRes.status}: ${text}`);
    }

    const statusJson = (await statusRes.json()) as Record<string, unknown>;
    const state = String(statusJson.status || "unknown");

    if (!SUPPORTED_TASK_STATES.has(state)) {
      throw new Error(`MineRU returned unsupported task status: ${state}`);
    }

    if (state === "pending") {
      const qa = typeof statusJson.queued_ahead === "number" ? statusJson.queued_ahead : 0;
      onProgress?.({
        state,
        message: qa > 0 ? `Queued (${qa} ahead)` : "Queued",
      });
    } else if (state === "running" || state === "processing") {
      onProgress?.({ state, message: "Recognizing" });
    }

    if (state === "done" || state === "completed" || state === "success") {
      onProgress?.({ state: "completed", message: "Fetching result" });
      const resultRes = await pollFetch(resultUrl, 60_000);
      if (!resultRes || resultRes.status === 202 || resultRes.status >= 500) continue;
      if (!resultRes.ok) {
        const text = await resultRes.text();
        throw new Error(`MineRU result fetch failed ${resultRes.status}: ${text}`);
      }
      const resultJson = (await resultRes.json()) as Record<string, unknown>;
      getResultEntries(resultJson);
      return resultJson;
    }

    if (state === "failed" || state === "error") {
      const errMsg = statusJson.error || statusJson.message || "MineRU task failed";
      throw new Error(String(errMsg));
    }
  }
}

export async function extractResults(
  json: Record<string, unknown>,
  filePath: string,
): Promise<ParseResult> {
  let markdown = "";
  let contentList: ContentBlock[] = [];
  const pages: { width: number; height: number }[] = [];

  const entries = getResultEntries(json);
  markdown = entries
    .map((entry) => String(entry.md_content || ""))
    .filter(Boolean)
    .join("\n\n---\n\n");

  for (const entry of entries) {
    const cl =
      typeof entry.content_list === "string" ? JSON.parse(entry.content_list) : entry.content_list;
    if (Array.isArray(cl)) {
      contentList = contentList.concat(cl as ContentBlock[]);
    }

    const mj =
      typeof entry.middle_json === "string" ? JSON.parse(entry.middle_json) : entry.middle_json;
    if (mj?.pdf_info && Array.isArray(mj.pdf_info)) {
      for (const page of mj.pdf_info) {
        if (page.page_size) {
          pages.push({ width: page.page_size[0], height: page.page_size[1] });
        }
      }
    }

    const images = entry.images as Record<string, string> | undefined;
    if (images && typeof images === "object") {
      const uploadDir = dirname(filePath);
      const imgDir = join(uploadDir, "img");
      mkdirSync(imgDir, { recursive: true });

      const urlMap: Record<string, string> = {};
      for (const [key, dataUri] of Object.entries(images)) {
        const match = dataUri.match(/^data:image\/([\w.+-]+);base64,([\s\S]+)$/);
        if (!match?.[1] || !match[2]) continue;
        const subtype = match[1].toLowerCase();
        const extensionBySubtype: Record<string, string> = {
          png: "png",
          jpeg: "jpg",
          jpg: "jpg",
          gif: "gif",
          bmp: "bmp",
          tiff: "tiff",
          webp: "webp",
          jp2: "jp2",
          "svg+xml": "png",
        };
        const imgExt = extensionBySubtype[subtype];
        if (!imgExt) continue;
        const source = Buffer.from(match[2], "base64");
        const image = subtype === "svg+xml" ? await sharp(source).png().toBuffer() : source;
        const imgFilename = `${uuid()}.${imgExt}`;
        const imgPath = join(imgDir, imgFilename);
        await Bun.write(imgPath, image);
        urlMap[key] = `/files/img/${imgFilename}`;
      }

      contentList = applyImageUrls(contentList, urlMap);

      for (const [key, url] of Object.entries(urlMap)) {
        markdown = markdown.replaceAll(`images/${key}`, url);
      }
    }
  }

  return { markdown, contentList, pages, raw: json };
}

export async function parseFile(
  filePath: string,
  originalName: string,
  options: ParseOptions = {},
): Promise<ParseResult> {
  const mineruUrl = (options.mineru_url || DEFAULT_MINERU_URL).replace(/\/+$/, "");

  const form = buildMineRuForm(filePath, originalName, options);
  const json = await submitAndPoll(mineruUrl, form, options.onProgress);
  return extractResults(json, filePath);
}
