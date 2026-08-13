import { extname } from "node:path";
import sharp from "sharp";
import type { ParseResult } from "../mineru.ts";
import {
  DEFAULT_PDF_RASTER_LIMITS,
  type PdfRasterizeOptions,
  type RasterizedPdf,
  rasterizePdf,
} from "./pdf-rasterizer.ts";
import type { OcrInput, OcrParseOptions, OcrProvider, OcrProviderCapabilities } from "./types.ts";
import { parseUnlimitedOcrGrounding } from "./unlimited-ocr-grounding.ts";

const DEFAULT_BASE_URL = "http://127.0.0.1:8000";
const DEFAULT_MODEL = "baidu/Unlimited-OCR";
const MIB = 1024 * 1024;
const DEFAULT_IMAGE_LIMITS = Object.freeze({
  maxDimension: 6_000,
  maxPixels: 36_000_000,
  maxPngBytes: 24 * MIB,
});
const DEFAULT_MAX_RESPONSE_BYTES = 4 * MIB;
const DEFAULT_MAX_CONCURRENT_DOCUMENTS = 1;
const IMAGE_EXTENSIONS = new Set([
  ".avif",
  ".bmp",
  ".gif",
  ".heic",
  ".heif",
  ".jpeg",
  ".jpg",
  ".png",
  ".tif",
  ".tiff",
  ".webp",
]);

export interface UnlimitedOcrVllmConfig {
  /** Host URL, OpenAI base URL ending in /v1, or full chat-completions URL. */
  baseUrl?: string;
  apiKey?: string;
  /** Keep this on Unlimited-OCR or a compatible mirror of the same architecture. */
  model?: string;
  providerId?: string;
  displayName?: string;
  maxTokens?: number;
  timeoutMs?: number;
  pdfDpi?: number;
  pdftoppmPath?: string;
  maxPdfPages?: number;
  maxPdfPageDimension?: number;
  maxPdfPagePixels?: number;
  maxPdfTotalPixels?: number;
  maxPdfRasterBytes?: number;
  maxImageDimension?: number;
  maxImagePixels?: number;
  maxPreparedImageBytes?: number;
  maxResponseBytes?: number;
  maxConcurrentDocuments?: number;
}

export interface PreparedOcrImage {
  dataUrl: string;
  width: number;
  height: number;
}

export interface PrepareOcrImageOptions {
  maxDimension: number;
  maxPixels: number;
  maxPngBytes: number;
}

export type PrepareOcrImage = (
  filePath: string,
  options?: PrepareOcrImageOptions,
) => Promise<PreparedOcrImage>;
export type OcrFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export type RasterizeOcrPdf = (
  filePath: string,
  options: PdfRasterizeOptions,
) => Promise<RasterizedPdf>;

export interface UnlimitedOcrVllmDependencies {
  fetch?: OcrFetch;
  prepareImage?: PrepareOcrImage;
  rasterizePdf?: RasterizeOcrPdf;
}

export class UnsupportedUnlimitedOcrInputError extends Error {
  constructor(name: string) {
    super(
      `Unlimited-OCR vLLM supports images and PDFs, but "${name}" is neither. Office documents must use another provider or be converted to PDF first.`,
    );
    this.name = "UnsupportedUnlimitedOcrInputError";
  }
}

export class UnlimitedOcrRequestError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnlimitedOcrRequestError";
  }
}

export class UnlimitedOcrResourceLimitError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnlimitedOcrResourceLimitError";
  }
}

interface PageOcrResult {
  pageIndex: number;
  width: number;
  height: number;
  markdown: string;
  contentList: ParseResult["contentList"];
  response: unknown;
}

export class UnlimitedOcrVllmProvider implements OcrProvider {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: OcrProviderCapabilities = Object.freeze({
    inputKinds: Object.freeze(["image", "pdf"] as const),
    markdown: true,
    contentBlocks: true,
    boundingBoxes: true,
    tables: true,
    formulas: true,
    pageRange: true,
  });

  readonly #endpoint: string;
  readonly #apiKey?: string;
  readonly #model: string;
  readonly #maxTokens: number;
  readonly #timeoutMs: number;
  readonly #pdfDpi: number;
  readonly #pdftoppmPath?: string;
  readonly #pdfRasterLimits: Pick<
    PdfRasterizeOptions,
    "maxPages" | "maxPageDimension" | "maxPagePixels" | "maxTotalPixels" | "maxTotalOutputBytes"
  >;
  readonly #imageLimits: PrepareOcrImageOptions;
  readonly #maxResponseBytes: number;
  readonly #maxConcurrentDocuments: number;
  readonly #fetch: OcrFetch;
  readonly #prepareImage: PrepareOcrImage;
  readonly #rasterizePdf: RasterizeOcrPdf;

  constructor(
    config: UnlimitedOcrVllmConfig = {},
    dependencies: UnlimitedOcrVllmDependencies = {},
  ) {
    this.id = config.providerId ?? "unlimited-ocr-vllm";
    this.displayName = config.displayName ?? "Unlimited-OCR (OpenAI-compatible)";
    this.#endpoint = chatCompletionsEndpoint(
      config.baseUrl ?? process.env.UNLIMITED_OCR_URL ?? DEFAULT_BASE_URL,
    );
    this.#apiKey = config.apiKey ?? process.env.UNLIMITED_OCR_API_KEY;
    this.#model = config.model ?? DEFAULT_MODEL;
    this.#maxTokens = validatePositiveInteger("maxTokens", config.maxTokens ?? 8_192, 32_768);
    this.#timeoutMs = validatePositiveInteger("timeoutMs", config.timeoutMs ?? 600_000, 3_600_000);
    this.#pdfDpi = validatePositiveInteger("pdfDpi", config.pdfDpi ?? 300, 600);
    if (this.#pdfDpi < 72) throw new RangeError("pdfDpi must be at least 72");
    this.#pdftoppmPath = config.pdftoppmPath;
    this.#pdfRasterLimits = {
      maxPages: configuredLimit(
        "maxPdfPages",
        config.maxPdfPages,
        "UNLIMITED_OCR_MAX_PDF_PAGES",
        DEFAULT_PDF_RASTER_LIMITS.maxPages,
        500,
      ),
      maxPageDimension: configuredLimit(
        "maxPdfPageDimension",
        config.maxPdfPageDimension,
        "UNLIMITED_OCR_MAX_PDF_PAGE_DIMENSION",
        DEFAULT_PDF_RASTER_LIMITS.maxPageDimension,
        16_384,
      ),
      maxPagePixels: configuredLimit(
        "maxPdfPagePixels",
        config.maxPdfPagePixels,
        "UNLIMITED_OCR_MAX_PDF_PAGE_PIXELS",
        DEFAULT_PDF_RASTER_LIMITS.maxPagePixels,
        268_000_000,
      ),
      maxTotalPixels: configuredLimit(
        "maxPdfTotalPixels",
        config.maxPdfTotalPixels,
        "UNLIMITED_OCR_MAX_PDF_TOTAL_PIXELS",
        DEFAULT_PDF_RASTER_LIMITS.maxTotalPixels,
        5_000_000_000,
      ),
      maxTotalOutputBytes: configuredLimit(
        "maxPdfRasterBytes",
        config.maxPdfRasterBytes,
        "UNLIMITED_OCR_MAX_PDF_RASTER_BYTES",
        DEFAULT_PDF_RASTER_LIMITS.maxTotalOutputBytes,
        4_000_000_000,
      ),
    };
    this.#imageLimits = {
      maxDimension: configuredLimit(
        "maxImageDimension",
        config.maxImageDimension,
        "UNLIMITED_OCR_MAX_IMAGE_DIMENSION",
        DEFAULT_IMAGE_LIMITS.maxDimension,
        16_384,
      ),
      maxPixels: configuredLimit(
        "maxImagePixels",
        config.maxImagePixels,
        "UNLIMITED_OCR_MAX_IMAGE_PIXELS",
        DEFAULT_IMAGE_LIMITS.maxPixels,
        268_000_000,
      ),
      maxPngBytes: configuredLimit(
        "maxPreparedImageBytes",
        config.maxPreparedImageBytes,
        "UNLIMITED_OCR_MAX_PREPARED_IMAGE_BYTES",
        DEFAULT_IMAGE_LIMITS.maxPngBytes,
        256 * MIB,
      ),
    };
    this.#maxResponseBytes = configuredLimit(
      "maxResponseBytes",
      config.maxResponseBytes,
      "UNLIMITED_OCR_MAX_RESPONSE_BYTES",
      DEFAULT_MAX_RESPONSE_BYTES,
      64 * MIB,
    );
    this.#maxConcurrentDocuments = configuredLimit(
      "maxConcurrentDocuments",
      config.maxConcurrentDocuments,
      "UNLIMITED_OCR_MAX_CONCURRENT_DOCUMENTS",
      DEFAULT_MAX_CONCURRENT_DOCUMENTS,
      32,
    );
    this.#fetch = dependencies.fetch ?? globalThis.fetch;
    this.#prepareImage = dependencies.prepareImage ?? prepareImageAsPng;
    this.#rasterizePdf = dependencies.rasterizePdf ?? rasterizePdf;
  }

  async parse(input: OcrInput, options: OcrParseOptions = {}): Promise<ParseResult> {
    validatePageRange(options);
    const kind = inputKind(input);
    if (kind === "unsupported") throw new UnsupportedUnlimitedOcrInputError(input.originalName);
    if (kind === "image" && ((options.start_page_id ?? 0) > 0 || (options.end_page_id ?? 0) > 0)) {
      throw new RangeError("An image has only page index 0");
    }

    const release = await globalDocumentLimiter.acquire(
      this.#maxConcurrentDocuments,
      options.signal,
    );
    try {
      return await this.#parseWithCapacity(input, kind, options);
    } finally {
      release();
    }
  }

  async #parseWithCapacity(
    input: OcrInput,
    kind: "image" | "pdf",
    options: OcrParseOptions,
  ): Promise<ParseResult> {
    let pageResults: PageOcrResult[];
    if (kind === "pdf") {
      pageResults = await this.#parsePdf(input, options);
    } else {
      options.onProgress?.({ state: "processing", message: "Recognizing image" });
      const prepared = await this.#prepareImage(input.filePath, this.#imageLimits);
      pageResults = [await this.#parsePreparedImage(prepared, 0, options.signal)];
    }

    options.onProgress?.({ state: "completed", message: "OCR completed" });
    return {
      markdown: pageResults.map((page) => page.markdown).join("\n\n---\n\n"),
      contentList: pageResults.flatMap((page) => page.contentList),
      pages: pageResults.map((page) => ({ width: page.width, height: page.height })),
      raw: {
        provider: this.id,
        model: this.#model,
        pages: pageResults.map((page) => ({ page_idx: page.pageIndex, response: page.response })),
      },
    };
  }

  async #parsePdf(input: OcrInput, options: OcrParseOptions): Promise<PageOcrResult[]> {
    options.onProgress?.({ state: "processing", message: "Rasterizing PDF" });
    const rasterized = await this.#rasterizePdf(input.filePath, {
      dpi: this.#pdfDpi,
      startPage: options.start_page_id,
      endPage: options.end_page_id,
      signal: options.signal,
      ...(this.#pdftoppmPath ? { pdftoppmPath: this.#pdftoppmPath } : {}),
      ...this.#pdfRasterLimits,
    });

    try {
      const results: PageOcrResult[] = [];
      for (const [index, page] of rasterized.pages.entries()) {
        options.onProgress?.({
          state: "processing",
          message: `Recognizing PDF page ${index + 1}/${rasterized.pages.length}`,
        });
        const prepared = await this.#prepareImage(page.filePath, this.#imageLimits);
        results.push(await this.#parsePreparedImage(prepared, page.pageIndex, options.signal));
      }
      return results;
    } finally {
      await rasterized.cleanup();
    }
  }

  async #parsePreparedImage(
    image: PreparedOcrImage,
    pageIndex: number,
    callerSignal?: AbortSignal,
  ): Promise<PageOcrResult> {
    const body = {
      model: this.#model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "<image>document parsing." },
            { type: "image_url", image_url: { url: image.dataUrl } },
          ],
        },
      ],
      max_tokens: this.#maxTokens,
      temperature: 0,
      // These top-level fields are OpenAI `extra_body` in the official recipe.
      skip_special_tokens: false,
      vllm_xargs: { ngram_size: 35, window_size: 128 },
    };
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.#apiKey) headers.authorization = `Bearer ${this.#apiKey}`;

    let response: Response;
    try {
      const timeoutSignal = AbortSignal.timeout(this.#timeoutMs);
      const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal;
      response = await this.#fetch(this.#endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      throw new UnlimitedOcrRequestError(
        `Unlimited-OCR request failed for page ${pageIndex + 1}: ${errorMessage(error)}`,
        { cause: error },
      );
    }

    const responseText = await readResponseText(response, this.#maxResponseBytes);
    if (!response.ok) {
      throw new UnlimitedOcrRequestError(
        `Unlimited-OCR request failed for page ${pageIndex + 1} with HTTP ${response.status}: ${responseText.slice(0, 2_000)}`,
      );
    }

    let responseJson: unknown;
    try {
      responseJson = JSON.parse(responseText);
    } catch (error) {
      throw new UnlimitedOcrRequestError("Unlimited-OCR returned invalid JSON", { cause: error });
    }
    const groundedText = completionText(responseJson);
    if (!groundedText.trim()) {
      throw new UnlimitedOcrRequestError(
        "Unlimited-OCR returned empty output. Verify that the server uses the official n-gram logits processor and supports skip_special_tokens=false.",
      );
    }
    const parsed = parseUnlimitedOcrGrounding(groundedText, pageIndex);
    return {
      pageIndex,
      width: image.width,
      height: image.height,
      markdown: parsed.markdown,
      contentList: parsed.contentList,
      response: summarizeResponse(responseJson),
    };
  }
}

export async function prepareImageAsPng(
  filePath: string,
  options: PrepareOcrImageOptions = DEFAULT_IMAGE_LIMITS,
): Promise<PreparedOcrImage> {
  try {
    const metadata = await sharp(filePath, { limitInputPixels: options.maxPixels }).metadata();
    if ((metadata.pages ?? 1) > 1) {
      throw new UnlimitedOcrResourceLimitError(
        `Animated or multi-page images are not supported (${metadata.pages} frames/pages); convert each frame to a separate image or PDF`,
      );
    }
    const { data, info } = await sharp(filePath, { limitInputPixels: options.maxPixels })
      .rotate()
      .resize({
        width: options.maxDimension,
        height: options.maxDimension,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer({ resolveWithObject: true });
    if (!info.width || !info.height) throw new Error("image dimensions are unavailable");
    const pixels = info.width * info.height;
    if (!Number.isSafeInteger(pixels) || pixels > options.maxPixels) {
      throw new UnlimitedOcrResourceLimitError(
        `Prepared image exceeds the ${options.maxPixels.toLocaleString()}-pixel limit`,
      );
    }
    if (data.byteLength > options.maxPngBytes) {
      throw new UnlimitedOcrResourceLimitError(
        `Prepared image exceeds the ${Math.ceil(options.maxPngBytes / MIB)} MiB encoded-size limit`,
      );
    }
    return {
      dataUrl: `data:image/png;base64,${data.toString("base64")}`,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    if (error instanceof UnlimitedOcrResourceLimitError) throw error;
    if (error instanceof UnsupportedUnlimitedOcrInputError) throw error;
    throw new UnsupportedUnlimitedOcrInputError(`${filePath} (${errorMessage(error)})`);
  }
}

function inputKind(input: OcrInput): "image" | "pdf" | "unsupported" {
  const extension = extname(input.originalName || input.filePath).toLowerCase();
  const mimeType = input.mimeType?.toLowerCase();
  if (mimeType === "application/pdf" || extension === ".pdf") return "pdf";
  if (mimeType?.startsWith("image/") || IMAGE_EXTENSIONS.has(extension)) return "image";
  return "unsupported";
}

function validatePageRange(options: OcrParseOptions): void {
  const { start_page_id: start, end_page_id: end } = options;
  if (start !== undefined && (!Number.isInteger(start) || start < 0)) {
    throw new RangeError("start_page_id must be a non-negative integer");
  }
  if (end !== undefined && (!Number.isInteger(end) || end < 0)) {
    throw new RangeError("end_page_id must be a non-negative integer");
  }
  if (start !== undefined && end !== undefined && end < start) {
    throw new RangeError("end_page_id must be greater than or equal to start_page_id");
  }
}

function validatePositiveInteger(name: string, value: number, maximum: number): number {
  if (!Number.isInteger(value) || value <= 0 || value > maximum) {
    throw new RangeError(`${name} must be an integer from 1 to ${maximum}`);
  }
  return value;
}

function configuredLimit(
  name: string,
  configured: number | undefined,
  environmentName: string,
  fallback: number,
  maximum: number,
): number {
  let value = configured;
  if (value === undefined) {
    const environmentValue = process.env[environmentName]?.trim();
    if (environmentValue) value = Number(environmentValue);
  }
  return validatePositiveInteger(name, value ?? fallback, maximum);
}

function chatCompletionsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch (error) {
    throw new TypeError(`Invalid Unlimited-OCR base URL: ${baseUrl}`, { cause: error });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError("Unlimited-OCR base URL must use HTTP or HTTPS");
  }
  if (trimmed.endsWith("/v1/chat/completions")) return trimmed;
  if (trimmed.endsWith("/v1")) return `${trimmed}/chat/completions`;
  return `${trimmed}/v1/chat/completions`;
}

function completionText(response: unknown): string {
  if (!isRecord(response) || !Array.isArray(response.choices) || response.choices.length === 0) {
    throw new UnlimitedOcrRequestError("Unlimited-OCR response has no choices");
  }
  const firstChoice = response.choices[0];
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) {
    throw new UnlimitedOcrRequestError("Unlimited-OCR response has no assistant message");
  }
  const content = firstChoice.message.content;
  if (typeof content !== "string") {
    throw new UnlimitedOcrRequestError("Unlimited-OCR assistant message content is not a string");
  }
  return content;
}

async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    try {
      await response.body?.cancel();
    } catch {
      // The resource-limit error below is more actionable than a cancellation failure.
    }
    throw new UnlimitedOcrResourceLimitError(
      `Unlimited-OCR response exceeds the ${Math.ceil(maxBytes / MIB)} MiB limit`,
    );
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let received = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      received += next.value.byteLength;
      if (received > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // The resource-limit error below is more actionable than a cancellation failure.
        }
        throw new UnlimitedOcrResourceLimitError(
          `Unlimited-OCR response exceeds the ${Math.ceil(maxBytes / MIB)} MiB limit`,
        );
      }
      chunks.push(decoder.decode(next.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

function summarizeResponse(response: unknown): Record<string, unknown> {
  if (!isRecord(response)) return {};
  const summary: Record<string, unknown> = {};
  for (const key of ["id", "object", "created", "model", "system_fingerprint"] as const) {
    const value = response[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      summary[key] = value;
    }
  }
  if (isRecord(response.usage)) {
    const usage: Record<string, number> = {};
    for (const key of ["prompt_tokens", "completion_tokens", "total_tokens"] as const) {
      const value = response.usage[key];
      if (typeof value === "number" && Number.isFinite(value)) usage[key] = value;
    }
    if (Object.keys(usage).length > 0) summary.usage = usage;
  }
  const firstChoice = Array.isArray(response.choices) ? response.choices[0] : undefined;
  if (isRecord(firstChoice) && typeof firstChoice.finish_reason === "string") {
    summary.finish_reason = firstChoice.finish_reason;
  }
  return summary;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface CapacityWaiter {
  limit: number;
  resolve: (release: () => void) => void;
  reject: (error: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

class DocumentLimiter {
  #active = 0;
  readonly #waiters: CapacityWaiter[] = [];

  async acquire(limit: number, signal?: AbortSignal): Promise<() => void> {
    signal?.throwIfAborted();
    if (this.#waiters.length === 0 && this.#active < limit) {
      this.#active += 1;
      return this.#releaseOnce();
    }

    return await new Promise<() => void>((resolve, reject) => {
      const waiter: CapacityWaiter = { limit, resolve, reject, ...(signal ? { signal } : {}) };
      if (signal) {
        waiter.onAbort = () => {
          const index = this.#waiters.indexOf(waiter);
          if (index < 0) return;
          this.#waiters.splice(index, 1);
          reject(signal.reason ?? new DOMException("Operation aborted", "AbortError"));
          this.#drain();
        };
        signal.addEventListener("abort", waiter.onAbort, { once: true });
      }
      this.#waiters.push(waiter);
      this.#drain();
    });
  }

  #releaseOnce(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.#active -= 1;
      this.#drain();
    };
  }

  #drain(): void {
    while (this.#waiters.length > 0) {
      const waiter = this.#waiters[0];
      if (!waiter || this.#active >= waiter.limit) return;
      this.#waiters.shift();
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener("abort", waiter.onAbort);
      }
      this.#active += 1;
      waiter.resolve(this.#releaseOnce());
    }
  }
}

const globalDocumentLimiter = new DocumentLimiter();
