import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import sharp from "sharp";

export const DEFAULT_PDF_RASTER_LIMITS = Object.freeze({
  maxPages: 50,
  maxPageDimension: 6_000,
  maxPagePixels: 36_000_000,
  maxTotalPixels: 500_000_000,
  maxTotalOutputBytes: 512 * 1024 * 1024,
});

export interface RasterizedPdfPage {
  filePath: string;
  /** Original, zero-based PDF page index. */
  pageIndex: number;
}

export interface RasterizedPdf {
  pages: RasterizedPdfPage[];
  directory: string;
  cleanup: () => Promise<void>;
}

export interface PdfCommandResult {
  exitCode: number;
  stderr: string;
  stdout?: string;
}

export type PdfCommandRunner = (
  command: string[],
  signal?: AbortSignal,
) => Promise<PdfCommandResult>;

export interface PdfRasterizeOptions {
  dpi?: number;
  /** Zero-based, inclusive page index. */
  startPage?: number;
  /** Zero-based, inclusive page index. */
  endPage?: number;
  signal?: AbortSignal;
  pdftoppmPath?: string;
  pdfinfoPath?: string;
  tempRoot?: string;
  commandRunner?: PdfCommandRunner;
  /** Maximum selected pages; pdfinfo rejects longer ranges before rasterization. */
  maxPages?: number;
  /** Maximum rendered width or height at the configured DPI. */
  maxPageDimension?: number;
  maxPagePixels?: number;
  maxTotalPixels?: number;
  maxTotalOutputBytes?: number;
}

export class PdfRasterizationError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "PdfRasterizationError";
  }
}

export const runPdfCommand: PdfCommandRunner = async (command, signal) => {
  const child = Bun.spawn(command, {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, LC_ALL: "C" },
    ...(signal ? { signal } : {}),
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
};

interface PdfPageInfo {
  pageIndex: number;
  widthPoints: number;
  heightPoints: number;
}

function validatePageIndex(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

/**
 * Rasterize a PDF with Poppler. The caller must invoke cleanup; providers use
 * try/finally so pages are removed on successful and failed OCR requests.
 */
export async function rasterizePdf(
  filePath: string,
  options: PdfRasterizeOptions = {},
): Promise<RasterizedPdf> {
  const dpi = options.dpi ?? 300;
  if (!Number.isInteger(dpi) || dpi < 72 || dpi > 600) {
    throw new RangeError("PDF rasterization DPI must be an integer from 72 to 600");
  }
  validatePageIndex("startPage", options.startPage);
  validatePageIndex("endPage", options.endPage);
  if (
    options.startPage !== undefined &&
    options.endPage !== undefined &&
    options.endPage < options.startPage
  ) {
    throw new RangeError("endPage must be greater than or equal to startPage");
  }

  const maxPages = positiveInteger(
    "maxPages",
    options.maxPages ?? DEFAULT_PDF_RASTER_LIMITS.maxPages,
  );
  const maxPageDimension = positiveInteger(
    "maxPageDimension",
    options.maxPageDimension ?? DEFAULT_PDF_RASTER_LIMITS.maxPageDimension,
  );
  const maxPagePixels = positiveInteger(
    "maxPagePixels",
    options.maxPagePixels ?? DEFAULT_PDF_RASTER_LIMITS.maxPagePixels,
  );
  const maxTotalPixels = positiveInteger(
    "maxTotalPixels",
    options.maxTotalPixels ?? DEFAULT_PDF_RASTER_LIMITS.maxTotalPixels,
  );
  const maxTotalOutputBytes = positiveInteger(
    "maxTotalOutputBytes",
    options.maxTotalOutputBytes ?? DEFAULT_PDF_RASTER_LIMITS.maxTotalOutputBytes,
  );
  if (options.endPage !== undefined && options.endPage - (options.startPage ?? 0) + 1 > maxPages) {
    throw new PdfRasterizationError(`Selected PDF range exceeds the ${maxPages}-page limit`);
  }

  const firstPage = options.startPage ?? 0;
  const selectedLastPage = options.endPage ?? firstPage + maxPages;
  const pageInfoCommand = [
    options.pdfinfoPath ?? siblingExecutable(options.pdftoppmPath, "pdfinfo"),
    "-f",
    String(firstPage + 1),
    "-l",
    String(selectedLastPage + 1),
    filePath,
  ];

  let pageInfoResult: PdfCommandResult;
  try {
    pageInfoResult = await (options.commandRunner ?? runPdfCommand)(
      pageInfoCommand,
      options.signal,
    );
  } catch (error) {
    throw new PdfRasterizationError(
      "Unable to run pdfinfo. Install Poppler (the poppler-utils package) to use Unlimited-OCR with PDFs.",
      { cause: error },
    );
  }
  if (pageInfoResult.exitCode !== 0) {
    const detail = pageInfoResult.stderr.trim().slice(0, 2_000);
    throw new PdfRasterizationError(
      `pdfinfo failed for ${basename(filePath)} with exit code ${pageInfoResult.exitCode}${detail ? `: ${detail}` : ""}`,
    );
  }
  const inspectedPages = validatePdfPageInfo(
    pageInfoResult.stdout ?? "",
    firstPage,
    options.endPage,
    dpi,
    maxPages,
    maxPageDimension,
    maxPagePixels,
    maxTotalPixels,
  );

  const directory = await mkdtemp(join(options.tempRoot ?? tmpdir(), "ocrplane-unlimited-ocr-"));
  const cleanup = createCleanup(directory);
  try {
    const pages: RasterizedPdfPage[] = [];
    let totalPixels = 0;
    let totalOutputBytes = 0;
    for (const inspectedPage of inspectedPages) {
      const oneBasedPage = inspectedPage.pageIndex + 1;
      const outputPrefix = join(directory, `page-${oneBasedPage}`);
      const command = [
        options.pdftoppmPath ?? "pdftoppm",
        "-png",
        "-r",
        String(dpi),
        "-f",
        String(oneBasedPage),
        "-l",
        String(oneBasedPage),
        "-singlefile",
        filePath,
        outputPrefix,
      ];

      let result: PdfCommandResult;
      try {
        result = await (options.commandRunner ?? runPdfCommand)(command, options.signal);
      } catch (error) {
        throw new PdfRasterizationError(
          "Unable to run pdftoppm. Install Poppler (the poppler-utils package) to use Unlimited-OCR with PDFs.",
          { cause: error },
        );
      }
      if (result.exitCode !== 0) {
        const detail = result.stderr.trim().slice(0, 2_000);
        throw new PdfRasterizationError(
          `pdftoppm failed for ${basename(filePath)} page ${oneBasedPage} with exit code ${result.exitCode}${detail ? `: ${detail}` : ""}`,
        );
      }

      const page: RasterizedPdfPage = {
        filePath: `${outputPrefix}.png`,
        pageIndex: inspectedPage.pageIndex,
      };
      const file = await stat(page.filePath);
      totalOutputBytes += file.size;
      if (totalOutputBytes > maxTotalOutputBytes) {
        throw new PdfRasterizationError(
          `Rasterized PDF output exceeds the ${formatMiB(maxTotalOutputBytes)} limit`,
        );
      }

      let metadata: sharp.Metadata;
      try {
        metadata = await sharp(page.filePath, { limitInputPixels: maxPagePixels }).metadata();
      } catch (error) {
        throw new PdfRasterizationError(
          `Unable to inspect rasterized PDF page ${page.pageIndex + 1}; it may exceed the ${maxPagePixels.toLocaleString()}-pixel limit`,
          { cause: error },
        );
      }
      if (!metadata.width || !metadata.height) {
        throw new PdfRasterizationError(
          `Rasterized PDF page ${page.pageIndex + 1} has no readable dimensions`,
        );
      }
      if (metadata.width > maxPageDimension || metadata.height > maxPageDimension) {
        throw new PdfRasterizationError(
          `Rasterized PDF page ${page.pageIndex + 1} exceeds the ${maxPageDimension}px dimension limit`,
        );
      }
      const pixels = metadata.width * metadata.height;
      if (!Number.isSafeInteger(pixels) || pixels > maxPagePixels) {
        throw new PdfRasterizationError(
          `Rasterized PDF page ${page.pageIndex + 1} exceeds the ${maxPagePixels.toLocaleString()}-pixel limit`,
        );
      }
      totalPixels += pixels;
      if (!Number.isSafeInteger(totalPixels) || totalPixels > maxTotalPixels) {
        throw new PdfRasterizationError(
          `Rasterized PDF exceeds the ${maxTotalPixels.toLocaleString()} total-pixel limit`,
        );
      }
      pages.push(page);
    }
    return { pages, directory, cleanup };
  } catch (error) {
    await cleanup();
    if (error instanceof PdfRasterizationError) throw error;
    throw new PdfRasterizationError("Unable to read rasterized PDF pages", { cause: error });
  }
}

function siblingExecutable(executable: string | undefined, sibling: string): string {
  if (!executable?.includes("/")) return sibling;
  return join(executable.slice(0, executable.lastIndexOf("/")), sibling);
}

function validatePdfPageInfo(
  output: string,
  firstPage: number,
  explicitLastPage: number | undefined,
  dpi: number,
  maxPages: number,
  maxPageDimension: number,
  maxPagePixels: number,
  maxTotalPixels: number,
): PdfPageInfo[] {
  const totalPagesMatch = output.match(/^Pages:\s+(\d+)\s*$/m);
  const totalPages = totalPagesMatch ? Number(totalPagesMatch[1]) : Number.NaN;
  if (!Number.isSafeInteger(totalPages) || totalPages < 1) {
    throw new PdfRasterizationError("pdfinfo did not report a valid PDF page count");
  }
  if (firstPage >= totalPages) {
    throw new PdfRasterizationError(
      `Selected start page ${firstPage + 1} is beyond the PDF's ${totalPages} page(s)`,
    );
  }
  const actualLastPage = explicitLastPage ?? totalPages - 1;
  if (actualLastPage >= totalPages && explicitLastPage !== undefined) {
    throw new PdfRasterizationError(
      `Selected end page ${actualLastPage + 1} is beyond the PDF's ${totalPages} page(s)`,
    );
  }
  const selectedCount = actualLastPage - firstPage + 1;
  if (selectedCount > maxPages) {
    throw new PdfRasterizationError(`PDF exceeds the ${maxPages}-page rasterization limit`);
  }

  const pages: PdfPageInfo[] = [];
  const pagePattern = /^Page\s+(\d+)\s+size:\s+([\d.]+)\s+x\s+([\d.]+)\s+pts\b/gm;
  for (const match of output.matchAll(pagePattern)) {
    const pageNumber = Number(match[1]);
    const widthPoints = Number(match[2]);
    const heightPoints = Number(match[3]);
    if (
      !Number.isSafeInteger(pageNumber) ||
      pageNumber < firstPage + 1 ||
      pageNumber > actualLastPage + 1 ||
      !Number.isFinite(widthPoints) ||
      widthPoints <= 0 ||
      !Number.isFinite(heightPoints) ||
      heightPoints <= 0
    ) {
      throw new PdfRasterizationError("pdfinfo returned invalid page dimensions");
    }
    pages.push({ pageIndex: pageNumber - 1, widthPoints, heightPoints });
  }
  if (pages.length !== selectedCount) {
    throw new PdfRasterizationError(
      `pdfinfo reported dimensions for ${pages.length} of ${selectedCount} selected page(s)`,
    );
  }

  let totalPixels = 0;
  for (const page of pages) {
    const width = Math.ceil((page.widthPoints * dpi) / 72);
    const height = Math.ceil((page.heightPoints * dpi) / 72);
    if (width > maxPageDimension || height > maxPageDimension) {
      throw new PdfRasterizationError(
        `PDF page ${page.pageIndex + 1} would exceed the ${maxPageDimension}px dimension limit at ${dpi} DPI`,
      );
    }
    const pixels = width * height;
    if (!Number.isSafeInteger(pixels) || pixels > maxPagePixels) {
      throw new PdfRasterizationError(
        `PDF page ${page.pageIndex + 1} would exceed the ${maxPagePixels.toLocaleString()}-pixel limit at ${dpi} DPI`,
      );
    }
    totalPixels += pixels;
    if (!Number.isSafeInteger(totalPixels) || totalPixels > maxTotalPixels) {
      throw new PdfRasterizationError(
        `Selected PDF pages would exceed the ${maxTotalPixels.toLocaleString()} total-pixel limit at ${dpi} DPI`,
      );
    }
  }
  return pages;
}

function positiveInteger(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
  return value;
}

function formatMiB(bytes: number): string {
  return `${Math.ceil(bytes / (1024 * 1024))} MiB`;
}

function createCleanup(directory: string): () => Promise<void> {
  let cleaned = false;
  return async () => {
    if (cleaned) return;
    cleaned = true;
    await rm(directory, { recursive: true, force: true });
  };
}
