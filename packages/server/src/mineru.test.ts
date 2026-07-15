import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ContentBlock } from "./db.ts";
import { applyImageUrls, buildMineRuForm, extractResults, submitAndPoll } from "./mineru.ts";

function submissionPayload(
  request: Request,
  taskId: string,
  statusPath = `/tasks/${taskId}`,
  resultPath = `/tasks/${taskId}/result`,
) {
  const origin = new URL(request.url).origin;
  return {
    task_id: taskId,
    status_url: `${origin}${statusPath}`,
    result_url: `${origin}${resultPath}`,
  };
}

describe("applyImageUrls", () => {
  it("returns new objects — does not mutate the input blocks", () => {
    const original: ContentBlock = {
      type: "image",
      bbox: [0, 0, 100, 100],
      img_path: "images/fig1.png",
    };
    const result = applyImageUrls([original], { "fig1.png": "/files/img/abc.png" });
    expect(original.img_url).toBeUndefined();
    expect(result[0]).not.toBe(original);
    expect(result[0]?.img_url).toBe("/files/img/abc.png");
  });

  it("passes through blocks with no img_path unchanged", () => {
    const block: ContentBlock = { type: "text", bbox: [0, 0, 100, 20], text: "hello" };
    const result = applyImageUrls([block], {});
    expect(result[0]).toBe(block);
  });

  it("passes through blocks whose key is not in the urlMap", () => {
    const block: ContentBlock = {
      type: "image",
      bbox: [0, 0, 100, 100],
      img_path: "images/missing.png",
    };
    const result = applyImageUrls([block], {});
    expect(result[0]).toBe(block);
    expect(result[0]?.img_url).toBeUndefined();
  });
});

describe("MineRU protocol v2 request", () => {
  it("builds the JSON result contract and forwards 3.2.1 recognition options", () => {
    const form = buildMineRuForm(import.meta.path, "document.pdf", {
      backend: "hybrid-http-client",
      lang_list: ["east_slavic"],
      parse_method: "ocr",
      formula_enable: false,
      table_enable: false,
      image_analysis: false,
      server_url: " http://model.internal:30000/v1 ",
    });

    expect(form.get("backend")).toBe("hybrid-http-client");
    expect(form.get("lang_list")).toBe("east_slavic");
    expect(form.get("formula_enable")).toBe("false");
    expect(form.get("table_enable")).toBe("false");
    expect(form.get("image_analysis")).toBe("false");
    expect(form.get("server_url")).toBe("http://model.internal:30000/v1");
    expect(form.get("return_md")).toBe("true");
    expect(form.get("return_content_list")).toBe("true");
    expect(form.get("return_middle_json")).toBe("true");
    expect(form.get("return_images")).toBe("true");
    expect(form.get("return_model_output")).toBe("false");
    expect(form.get("response_format_zip")).toBe("false");
    expect(form.get("return_original_file")).toBe("false");
    expect(form.get("client_side_output_generation")).toBe("false");
  });

  it("omits an empty model server URL", () => {
    const form = buildMineRuForm(import.meta.path, "document.pdf", { server_url: null });
    expect(form.has("server_url")).toBe(false);
  });

  it("retries transient protocol responses until MineRU returns a result", async () => {
    let statusRequests = 0;
    let resultRequests = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/tasks" && request.method === "POST") {
          return Response.json(
            submissionPayload(
              request,
              "protocol-v2",
              "/task-status/protocol-v2",
              "/task-result/protocol-v2",
            ),
            { status: 202 },
          );
        }
        if (path === "/task-status/protocol-v2") {
          statusRequests += 1;
          if (statusRequests === 1) return Response.json({ error: "busy" }, { status: 503 });
          return Response.json({ status: "completed" });
        }
        if (path !== "/task-result/protocol-v2") return new Response(null, { status: 404 });
        resultRequests += 1;
        if (resultRequests === 1) {
          return Response.json({ status: "processing" }, { status: 202 });
        }
        return Response.json({
          backend: "pipeline",
          version: "3.2.1",
          results: {
            document: {
              md_content: "# Result",
              content_list: [],
              middle_json: { pdf_info: [] },
            },
          },
        });
      },
    });

    try {
      const result = await submitAndPoll(
        `http://127.0.0.1:${server.port}`,
        new FormData(),
        undefined,
        1,
      );
      expect(result).toMatchObject({ backend: "pipeline", version: "3.2.1" });
      expect(statusRequests).toBe(3);
      expect(resultRequests).toBe(2);
    } finally {
      await server.stop(true);
    }
  });

  it("stops polling when MineRU no longer knows the task", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/tasks") {
          return Response.json(submissionPayload(request, "missing"), { status: 202 });
        }
        return Response.json({ detail: "Task not found" }, { status: 404 });
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("MineRU status failed 404");
    } finally {
      await server.stop(true);
    }
  });

  it("requires the protocol v2 submission status", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({ task_id: "wrong-status" });
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("expected 202");
    } finally {
      await server.stop(true);
    }
  });

  it("validates the protocol v2 submission payload", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        return Response.json(
          {
            ...submissionPayload(request, "valid-id"),
            task_id: 123,
          },
          { status: 202 },
        );
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("invalid task_id");
    } finally {
      await server.stop(true);
    }
  });

  it("rejects a completed task without valid result entries", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/tasks") {
          return Response.json(submissionPayload(request, "invalid-result"), { status: 202 });
        }
        if (path.endsWith("/result")) return Response.json({ results: {} });
        return Response.json({ status: "completed" });
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("valid result entries");
    } finally {
      await server.stop(true);
    }
  });

  it("rejects a result entry without the requested output fields", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/tasks") {
          return Response.json(submissionPayload(request, "incomplete-result"), { status: 202 });
        }
        if (path.endsWith("/result")) {
          return Response.json({ results: { document: { md_content: "" } } });
        }
        return Response.json({ status: "completed" });
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("required output fields");
    } finally {
      await server.stop(true);
    }
  });

  it("rejects an unsupported MineRU task status", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        if (new URL(request.url).pathname === "/tasks") {
          return Response.json(submissionPayload(request, "unknown-status"), { status: 202 });
        }
        return Response.json({ status: "paused" });
      },
    });

    try {
      await expect(
        submitAndPoll(`http://127.0.0.1:${server.port}`, new FormData(), undefined, 1),
      ).rejects.toThrow("unsupported task status: paused");
    } finally {
      await server.stop(true);
    }
  });

  it("keeps a valid blank document empty instead of exposing the raw response", async () => {
    const result = await extractResults(
      {
        backend: "pipeline",
        version: "3.2.1",
        results: {
          document: {
            md_content: "",
            content_list: [],
            middle_json: { pdf_info: [] },
          },
        },
      },
      "/tmp/blank.pdf",
    );

    expect(result.markdown).toBe("");
    expect(result.contentList).toEqual([]);
  });

  it("rasterizes extracted SVG images before exposing them", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ocrplane-mineru-"));
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>';
    try {
      const result = await extractResults(
        {
          results: {
            document: {
              md_content: "![chart](images/chart.svg)",
              middle_json: JSON.stringify({ pdf_info: [] }),
              content_list: JSON.stringify([
                {
                  type: "chart",
                  bbox: [0, 0, 8, 8],
                  img_path: "images/chart.svg",
                  content: "Red square",
                },
              ]),
              images: {
                "chart.svg": `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
              },
            },
          },
        },
        join(dir, "source.pdf"),
      );

      const imageUrl = result.contentList[0]?.img_url;
      expect(imageUrl).toMatch(/^\/files\/img\/.+\.png$/);
      expect(result.markdown).toContain(imageUrl as string);
      const image = new Uint8Array(
        await Bun.file(join(dir, imageUrl?.replace("/files/", "") ?? "missing")).arrayBuffer(),
      );
      expect([...image.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
