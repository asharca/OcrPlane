import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadFile } from "./api";

describe("uploadFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends only the document and no OCR configuration overrides", async () => {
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
});
