import { afterEach, describe, expect, it, vi } from "vitest";
import { getOcrOptions, reprocessTask, uploadFile } from "./api";

describe("uploadFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends only the document when no OCR configuration is selected", async () => {
    const requests: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push([input, init]);
      return new Response(JSON.stringify({ id: "task-1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const file = new File(["content"], "document.pdf", { type: "application/pdf" });
    await expect(uploadFile(file)).resolves.toEqual({ id: "task-1" });

    expect(fetchMock).toHaveBeenCalledOnce();
    const request = requests[0];
    if (!request) throw new Error("Expected upload request");
    const [url, options] = request;
    expect(url).toBe("/upload");
    expect(options?.method).toBe("POST");
    const body = options?.body as FormData;
    expect([...body.keys()]).toEqual(["file"]);
    expect(body.get("file")).toBe(file);
  });

  it("sends per-request provider and model overrides", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      void input;
      void init;
      return new Response(JSON.stringify({ id: "task-2" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const file = new File(["content"], "scan.png", { type: "image/png" });
    await uploadFile(file, {
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "baidu/Unlimited-OCR",
    });

    const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
    const body = options.body as FormData;
    expect(body.get("file")).toBe(file);
    expect(body.get("ocr_provider")).toBe("unlimited-ocr-vllm");
    expect(body.get("ocr_model")).toBe("baidu/Unlimited-OCR");
  });
});

describe("getOcrOptions", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the non-sensitive provider catalog", async () => {
    const catalog = {
      default_provider: "mineru",
      default_model: "pipeline",
      providers: [
        {
          id: "mineru",
          label: "MineRU",
          default_model: "pipeline",
          models: ["pipeline"],
          allow_custom_model: false,
        },
      ],
    };
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(catalog), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(getOcrOptions()).resolves.toEqual(catalog);
    expect(fetchMock).toHaveBeenCalledWith("/api/ocr-options", {
      credentials: "include",
    });
  });
});

describe("reprocessTask", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends provider and model overrides for a full Re-OCR", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: "task-1", status: "pending", message: "started" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await reprocessTask("task-1", {
      ocr_provider: "mineru",
      ocr_model: "pipeline",
    });

    expect(fetchMock).toHaveBeenCalledWith("/tasks/task-1/reprocess", {
      credentials: "include",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ocr_provider: "mineru", ocr_model: "pipeline" }),
    });
  });
});
