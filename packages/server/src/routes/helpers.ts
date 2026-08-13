import { existsSync, unlinkSync } from "node:fs";
import { extname, join } from "node:path";
import { v4 as uuid } from "uuid";
import type { AuthUser } from "../auth.ts";
import { type OcrTask, stmt } from "../db.ts";
import type { ParseOptions } from "../mineru.ts";
import { parseDocument } from "../ocr/service.ts";
import type { OcrParseOptions } from "../ocr/types.ts";
import type { SystemSettings, VersionedSystemSettings } from "../settings.ts";

export const UPLOAD_DIR = process.env.UPLOAD_DIR || "./uploads";

export const ALLOWED_EXTS = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".tiff",
  ".bmp",
  ".gif",
  ".webp",
  ".jp2",
  ".xlsx",
  ".docx",
  ".pptx",
]);

export const MIME_MAP: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".tiff": "image/tiff",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".jp2": "image/jp2",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".mjs": "application/javascript",
  ".js": "application/javascript",
};

export function getUserId(c: { get: (key: string) => unknown }): string | null {
  const user = c.get("user") as AuthUser | undefined;
  return user?.id ?? null;
}

export function parseOptionsFromSettings(
  settings: VersionedSystemSettings,
  overrides: Partial<ParseOptions> = {},
): ParseOptions {
  return {
    backend: settings.backend,
    lang_list: [settings.lang],
    parse_method: settings.parse_method,
    formula_enable: settings.formula_enable,
    table_enable: settings.table_enable,
    image_analysis: settings.image_analysis,
    server_url: settings.backend.endsWith("-http-client") ? settings.server_url : null,
    mineru_url: settings.mineru_url,
    ...overrides,
  };
}

export async function readUploadFile(
  file: File,
  maxUploadMb: number,
): Promise<{ buf: ArrayBuffer; hash: string; ext: string }> {
  const ext = extname(file.name).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) throw new Error(`Unsupported file type: ${ext}`);
  const maxBytes = maxUploadMb * 1024 * 1024;
  if (file.size > maxBytes) throw new Error(`File exceeds the ${maxUploadMb} MB upload limit`);

  const buf = await file.arrayBuffer();
  const hash = new Bun.CryptoHasher("sha256").update(buf).digest("hex");
  return { buf, hash, ext };
}

export async function saveBuffer(
  buf: ArrayBuffer,
  ext: string,
): Promise<{ path: string; filename: string }> {
  const filename = `${uuid()}${ext}`;
  const filepath = join(UPLOAD_DIR, filename);
  await Bun.write(filepath, buf);
  return { path: filepath, filename };
}

/**
 * For cached tasks: copy the existing task's file (which may be rotated)
 * so the new task's PDF preview matches the cached result.
 * Falls back to saving the original buffer if the source file is missing.
 */
export async function saveForCached(
  existingFilename: string,
  buf: ArrayBuffer,
  ext: string,
): Promise<{ path: string; filename: string }> {
  const srcPath = join(UPLOAD_DIR, existingFilename);
  if (existsSync(srcPath)) {
    const filename = `${uuid()}${ext}`;
    const filepath = join(UPLOAD_DIR, filename);
    await Bun.write(filepath, Bun.file(srcPath));
    return { path: filepath, filename };
  }
  return saveBuffer(buf, ext);
}

export function cleanFile(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* ignore */
  }
}

export async function processTask(
  task: Pick<OcrTask, "id" | "original_name">,
  filePath: string,
  settings: SystemSettings,
  options: OcrParseOptions = {},
  onFailure?: (message: string) => void,
): Promise<void> {
  stmt.setStatus.run({ $id: task.id, $status: "processing" });
  try {
    const result = await parseDocument(filePath, task.original_name, settings, {
      ...options,
      onProgress: (progress) => {
        stmt.setProgress.run({ $id: task.id, $progress: JSON.stringify(progress) });
      },
    });
    stmt.setResult.run({
      $id: task.id,
      $result_md: result.markdown,
      $content_list: JSON.stringify(result.contentList),
      $pages: JSON.stringify(result.pages),
    });
    stmt.setProgress.run({ $id: task.id, $progress: null });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (onFailure) onFailure(message);
    else stmt.setError.run({ $id: task.id, $error: message });
    stmt.setProgress.run({ $id: task.id, $progress: null });
  }
}

export function serializeTask(task: OcrTask, includeOwner = false) {
  const serialized = {
    id: task.id,
    filename: task.filename,
    original_name: task.original_name,
    status: task.status,
    source: task.source,
    ocr_provider: task.ocr_provider,
    ocr_model: task.ocr_model,
    backend: task.backend,
    lang: task.lang,
    result_md: task.result_md,
    content_list: task.content_list ? JSON.parse(task.content_list) : null,
    pages: task.pages ? JSON.parse(task.pages) : null,
    progress: task.progress,
    error: task.error,
    created_at: task.created_at,
    completed_at: task.completed_at,
    file_size: task.file_size,
    api_key:
      task.api_key_id && task.api_key_prefix
        ? {
            id: task.api_key_id,
            name: task.api_key_name ?? null,
            key_prefix: task.api_key_prefix,
            revoked_at: task.api_key_revoked_at ?? null,
          }
        : null,
  };
  return includeOwner ? { ...serialized, owner_email: task.owner_email ?? null } : serialized;
}
