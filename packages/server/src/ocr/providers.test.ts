import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ParseOptions, ParseResult } from "../mineru.ts";
import { MineRuProvider } from "./mineru-provider.ts";
import type { RasterizedPdf } from "./pdf-rasterizer.ts";
import { prepareImageAsPng, UnlimitedOcrVllmProvider } from "./unlimited-ocr-vllm-provider.ts";

const EMPTY_RESULT: ParseResult = { markdown: "", contentList: [], pages: [], raw: null };
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function completion(content: string): Response {
  return Response.json({
    id: "completion-1",
    choices: [{ message: { role: "assistant", content } }],
  });
}

describe("MineRuProvider", () => {
  it("adapts provider-neutral input and options to the existing parseFile", async () => {
    let captured:
      | { filePath: string; originalName: string; options: ParseOptions | undefined }
      | undefined;
    const provider = new MineRuProvider(
      { mineruUrl: "http://mineru.local", defaults: { backend: "default-backend" } },
      async (filePath, originalName, options) => {
        captured = { filePath, originalName, options };
        return EMPTY_RESULT;
      },
    );

    const signal = new AbortController().signal;
    await provider.parse(
      { filePath: "/tmp/input.pdf", originalName: "invoice.pdf" },
      { backend: "override", lang_list: ["ch"], signal },
    );

    expect(captured).toEqual({
      filePath: "/tmp/input.pdf",
      originalName: "invoice.pdf",
      options: {
        backend: "override",
        lang_list: ["ch"],
        mineru_url: "http://mineru.local",
      },
    });
  });
});

describe("UnlimitedOcrVllmProvider", () => {
  it("sends the exact official single-image recipe fields to chat completions", async () => {
    let requestUrl = "";
    let requestInit: RequestInit | undefined;
    const fetchMock = async (input: string | URL | Request, init?: RequestInit) => {
      requestUrl = String(input);
      requestInit = init;
      return completion("<|ref|>title<|/ref|><|det|>[[10,20,900,100]]<|/det|># Receipt");
    };
    const provider = new UnlimitedOcrVllmProvider(
      {
        baseUrl: "http://ocr.local:8000/v1/",
        apiKey: "test-key",
        maxTokens: 4_096,
      },
      {
        fetch: fetchMock,
        prepareImage: async () => ({
          dataUrl: "data:image/png;base64,aW1hZ2U=",
          width: 1200,
          height: 800,
        }),
      },
    );

    const result = await provider.parse({
      filePath: "/tmp/receipt.jpg",
      originalName: "receipt.jpg",
      mimeType: "image/jpeg",
    });

    expect(requestUrl).toBe("http://ocr.local:8000/v1/chat/completions");
    expect(requestInit?.method).toBe("POST");
    expect(new Headers(requestInit?.headers).get("authorization")).toBe("Bearer test-key");
    const payload = JSON.parse(String(requestInit?.body));
    expect(payload).toMatchObject({
      model: "baidu/Unlimited-OCR",
      max_tokens: 4_096,
      temperature: 0,
      skip_special_tokens: false,
      vllm_xargs: { ngram_size: 35, window_size: 128 },
    });
    expect(payload.messages[0].content).toEqual([
      { type: "text", text: "<image>document parsing." },
      { type: "image_url", image_url: { url: "data:image/png;base64,aW1hZ2U=" } },
    ]);
    expect(result.markdown).toBe("# Receipt");
    expect(result.pages).toEqual([{ width: 1200, height: 800 }]);
    expect(result.contentList[0]).toMatchObject({
      type: "title",
      bbox: [10, 20, 900, 100],
      page_idx: 0,
    });
    const raw = result.raw as { pages: Array<{ response: Record<string, unknown> }> };
    expect(raw.pages[0]?.response).toEqual({ id: "completion-1" });
  });

  it("rasterizes PDFs, calls vLLM once per page, preserves page_idx, and cleans up", async () => {
    let requestCount = 0;
    let cleaned = false;
    let rasterOptions: Record<string, unknown> | undefined;
    const rasterized: RasterizedPdf = {
      directory: "/tmp/ocr-pages",
      pages: [
        { filePath: "/tmp/ocr-pages/page-1.png", pageIndex: 0 },
        { filePath: "/tmp/ocr-pages/page-2.png", pageIndex: 1 },
      ],
      cleanup: async () => {
        cleaned = true;
      },
    };
    const provider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local", pdfDpi: 200 },
      {
        fetch: async () => {
          requestCount += 1;
          return completion(`<|ref|>text<|/ref|><|det|>[[1,2,30,40]]<|/det|>Page ${requestCount}`);
        },
        prepareImage: async (path) => ({
          dataUrl: `data:image/png;base64,${path.endsWith("1.png") ? "MQ==" : "Mg=="}`,
          width: 1000,
          height: 1400,
        }),
        rasterizePdf: async (_path, options) => {
          rasterOptions = options as unknown as Record<string, unknown>;
          return rasterized;
        },
      },
    );

    const result = await provider.parse(
      { filePath: "/tmp/input.pdf", originalName: "input.pdf" },
      { start_page_id: 0, end_page_id: 1 },
    );

    expect(requestCount).toBe(2);
    expect(rasterOptions).toMatchObject({
      dpi: 200,
      startPage: 0,
      endPage: 1,
      maxPages: 50,
      maxPageDimension: 6_000,
      maxPagePixels: 36_000_000,
      maxTotalPixels: 500_000_000,
      maxTotalOutputBytes: 512 * 1024 * 1024,
    });
    expect(cleaned).toBe(true);
    expect(result.markdown).toBe("Page 1\n\n---\n\nPage 2");
    expect(result.contentList.map((block) => block.page_idx)).toEqual([0, 1]);
    expect(result.pages).toEqual([
      { width: 1000, height: 1400 },
      { width: 1000, height: 1400 },
    ]);
  });

  it("cleans rasterized PDF files when a later OCR request fails", async () => {
    let requestCount = 0;
    let cleaned = false;
    const provider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local" },
      {
        fetch: async () => {
          requestCount += 1;
          if (requestCount === 2) throw new Error("GPU unavailable");
          return completion("first page");
        },
        prepareImage: async () => ({
          dataUrl: "data:image/png;base64,eA==",
          width: 10,
          height: 10,
        }),
        rasterizePdf: async () => ({
          directory: "/tmp/ocr-pages",
          pages: [
            { filePath: "/tmp/ocr-pages/page-1.png", pageIndex: 0 },
            { filePath: "/tmp/ocr-pages/page-2.png", pageIndex: 1 },
          ],
          cleanup: async () => {
            cleaned = true;
          },
        }),
      },
    );

    await expect(
      provider.parse({ filePath: "/tmp/input.pdf", originalName: "input.pdf" }),
    ).rejects.toThrow("GPU unavailable");
    expect(cleaned).toBe(true);
  });

  it("fails clearly for Office files and malformed OpenAI responses", async () => {
    const provider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local" },
      {
        fetch: async () => Response.json({ choices: [] }),
        prepareImage: async () => ({ dataUrl: "data:image/png;base64,eA==", width: 1, height: 1 }),
      },
    );

    await expect(
      provider.parse({ filePath: "/tmp/input.docx", originalName: "input.docx" }),
    ).rejects.toThrow("converted to PDF");
    await expect(
      provider.parse({ filePath: "/tmp/input.png", originalName: "input.png" }),
    ).rejects.toThrow("no choices");
  });

  it("does not expose an upstream error body that may contain credentials", async () => {
    const secret = "upstream-echoed-secret";
    const provider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local", apiKey: secret },
      {
        fetch: async () => new Response(`Invalid bearer token: ${secret}`, { status: 401 }),
        prepareImage: async () => ({ dataUrl: "data:image/png;base64,eA==", width: 1, height: 1 }),
      },
    );

    try {
      await provider.parse({ filePath: "/tmp/input.png", originalName: "input.png" });
      throw new Error("Expected OCR request to fail");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toBe("Unlimited-OCR request failed for page 1 with HTTP 401");
      expect(message).not.toContain(secret);
    }
  });

  it("rejects animated images instead of silently recognizing only the first frame", async () => {
    const root = await mkdtemp(join(tmpdir(), "ocrplane-image-test-"));
    roots.push(root);
    const imagePath = join(root, "animated.gif");
    const twoFrameGif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAIfkEAQAAAAAsAAAAAAEAAQAAAgJEADs=",
      "base64",
    );
    await Bun.write(imagePath, twoFrameGif);

    await expect(prepareImageAsPng(imagePath)).rejects.toThrow(
      "multi-page images are not supported (2 frames/pages)",
    );
  });

  it("bounds prepared PNG and vLLM response sizes", async () => {
    const root = await mkdtemp(join(tmpdir(), "ocrplane-image-test-"));
    roots.push(root);
    const imagePath = join(root, "single.png");
    await Bun.write(
      imagePath,
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    await expect(
      prepareImageAsPng(imagePath, { maxDimension: 10, maxPixels: 100, maxPngBytes: 1 }),
    ).rejects.toThrow("encoded-size limit");

    const provider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local", maxResponseBytes: 64 },
      {
        fetch: async () => completion("x".repeat(1_000)),
        prepareImage: async () => ({
          dataUrl: "data:image/png;base64,eA==",
          width: 1,
          height: 1,
        }),
      },
    );
    await expect(
      provider.parse({ filePath: imagePath, originalName: "single.png" }),
    ).rejects.toThrow("response exceeds");
  });

  it("limits concurrent document parsing across provider instances", async () => {
    let requestCount = 0;
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    const firstRequestStarted = Promise.withResolvers<void>();
    const allowFirstRequestToFinish = Promise.withResolvers<void>();
    const fetchMock = async () => {
      requestCount += 1;
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      if (requestCount === 1) {
        firstRequestStarted.resolve();
        await allowFirstRequestToFinish.promise;
      }
      activeRequests -= 1;
      return completion(`page ${requestCount}`);
    };
    const dependencies = {
      fetch: fetchMock,
      prepareImage: async () => ({
        dataUrl: "data:image/png;base64,eA==",
        width: 1,
        height: 1,
      }),
    };
    const firstProvider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local", maxConcurrentDocuments: 1 },
      dependencies,
    );
    const secondProvider = new UnlimitedOcrVllmProvider(
      { baseUrl: "http://ocr.local", maxConcurrentDocuments: 1 },
      dependencies,
    );

    const first = firstProvider.parse({ filePath: "/tmp/one.png", originalName: "one.png" });
    await firstRequestStarted.promise;
    const second = secondProvider.parse({ filePath: "/tmp/two.png", originalName: "two.png" });
    await Bun.sleep(10);
    expect(requestCount).toBe(1);
    allowFirstRequestToFinish.resolve();
    await Promise.all([first, second]);

    expect(requestCount).toBe(2);
    expect(maximumActiveRequests).toBe(1);
  });
});
