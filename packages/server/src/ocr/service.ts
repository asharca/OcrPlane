import { extname } from "node:path";
import type { ParseResult } from "../mineru.ts";
import { getUnlimitedOcrApiKey, type SystemSettings } from "../settings.ts";
import { MineRuProvider } from "./mineru-provider.ts";
import type { OcrParseOptions, OcrProvider } from "./types.ts";
import { UnlimitedOcrVllmProvider } from "./unlimited-ocr-vllm-provider.ts";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif"]);

export function createOcrProvider(settings: SystemSettings): OcrProvider {
  if (settings.ocr_provider === "unlimited-ocr-vllm") {
    return new UnlimitedOcrVllmProvider({
      baseUrl: settings.unlimited_ocr_url,
      apiKey: getUnlimitedOcrApiKey(),
      model: settings.unlimited_ocr_model,
    });
  }

  return new MineRuProvider({
    mineruUrl: settings.mineru_url,
    defaults: {
      backend: settings.backend,
      lang_list: [settings.lang],
      parse_method: settings.parse_method,
      formula_enable: settings.formula_enable,
      table_enable: settings.table_enable,
      image_analysis: settings.image_analysis,
      server_url: settings.backend.endsWith("-http-client") ? settings.server_url : null,
    },
  });
}

export function validateProviderInput(settings: SystemSettings, originalName: string): void {
  if (settings.ocr_provider === "mineru") return;
  const extension = extname(originalName).toLowerCase();
  if (extension === ".pdf" || IMAGE_EXTENSIONS.has(extension)) return;
  throw new Error(
    `Unlimited-OCR supports PDF and image files; ${extension || "this file type"} must use MineRU or be converted to PDF first`,
  );
}

export async function parseDocument(
  filePath: string,
  originalName: string,
  settings: SystemSettings,
  options: OcrParseOptions = {},
): Promise<ParseResult> {
  validateProviderInput(settings, originalName);
  return createOcrProvider(settings).parse({ filePath, originalName }, options);
}
