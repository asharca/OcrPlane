import { beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import type { Hono } from "hono";
import type { ContentBlock, OcrTask, stmt as StmtType } from "./db.ts";
import type { SystemSettings } from "./settings.ts";

// DB_PATH, UPLOAD_DIR, and initial cleanup are handled by test-preload.ts

describe("Upload & Tasks API", () => {
  let app: Hono;
  let cookie: string;
  let userId: string;
  let stmt: typeof StmtType;
  let blockMarkdown: (block: ContentBlock) => string;
  let uploadDir: string;
  const suiteId = crypto.randomUUID();
  const userEmail = `tasks-user-${suiteId}@test.example`;

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;
    stmt = (await import("./db.ts")).stmt;
    blockMarkdown = (await import("./routes/tasks.ts")).contentBlockMarkdown;
    uploadDir = (await import("./routes/helpers.ts")).UPLOAD_DIR;

    const res = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: userEmail,
        password: "password123",
        name: "Tasks User",
      }),
    });
    const setCookie = res.headers.get("set-cookie") ?? "";
    cookie = setCookie.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";
    const sessionResponse = await app.request("/api/auth/get-session", {
      headers: { Cookie: `better-auth.session_token=${cookie}` },
    });
    const session = (await sessionResponse.json()) as { user: { id: string } };
    userId = session.user.id;
  });

  it("preserves analyzed visual and code content when rebuilding markdown", () => {
    expect(
      blockMarkdown({
        type: "chart",
        img_url: "/files/img/chart.png",
        content: "Revenue increased by 20%.",
        chart_caption: ["Quarterly revenue"],
      }),
    ).toBe(
      "![Quarterly revenue](/files/img/chart.png)\n\nRevenue increased by 20%.\n\nQuarterly revenue",
    );
    expect(
      blockMarkdown({
        type: "code",
        code_body: "console.log('hello')",
        code_caption: ["Example"],
      }),
    ).toBe("```\nconsole.log('hello')\n```\n\nExample");
    expect(
      blockMarkdown({
        type: "code",
        code_body: "```js\nconsole.log('fenced')\n```",
        code_caption: ["Fenced example"],
      }),
    ).toBe("```js\nconsole.log('fenced')\n```\n\nFenced example");
    expect(blockMarkdown({ type: "index", list_items: ["First", "Second"] })).toBe(
      "- First\n- Second",
    );
    expect(blockMarkdown({ type: "text", text: "Section", text_level: 2 })).toBe("## Section");
  });

  async function upload(name = "test.pdf", content = "pdf-content"): Promise<string> {
    const form = new FormData();
    form.append("file", new File([content], name, { type: "application/pdf" }));
    const res = await app.request("/upload", {
      method: "POST",
      body: form,
      headers: { Cookie: `better-auth.session_token=${cookie}` },
    });
    const { id } = (await res.json()) as { id: string };
    return id;
  }

  async function createStoredTask({
    originalName,
    content,
    config,
    configVersion,
    result = "# Original result",
    startPageId,
    endPageId,
  }: {
    originalName: string;
    content: Uint8Array | string;
    config: SystemSettings;
    configVersion: number;
    result?: string;
    startPageId?: number;
    endPageId?: number;
  }): Promise<{ id: string; filePath: string }> {
    const { ocrModelFor, recognitionFingerprint } = await import("./settings.ts");
    const id = crypto.randomUUID();
    const suffix = originalName.slice(originalName.lastIndexOf("."));
    const filename = `${id}${suffix}`;
    const filePath = join(uploadDir, filename);
    await Bun.write(filePath, content);
    const fileBytes = await Bun.file(filePath).arrayBuffer();
    const fileHash = new Bun.CryptoHasher("sha256").update(fileBytes).digest("hex");

    stmt.insert.run({
      $id: id,
      $filename: filename,
      $original_name: originalName,
      $status: "completed",
      $source: "web",
      $backend: config.backend,
      $lang: config.lang,
      $file_size: fileBytes.byteLength,
      $file_hash: fileHash,
      $user_id: userId,
      $api_key_id: null,
      $ocr_provider: config.ocr_provider,
      $ocr_model: ocrModelFor(config),
      $config_fingerprint: recognitionFingerprint(config, {
        start_page_id: startPageId,
        end_page_id: endPageId,
      }),
      $start_page_id: startPageId ?? null,
      $end_page_id: endPageId ?? null,
      $config_version: configVersion,
    });
    stmt.setResult.run({
      $id: id,
      $result_md: result,
      $content_list: JSON.stringify([
        { type: "text", bbox: [0, 0, 100, 100], text: "Original result", page_idx: 0 },
      ]),
      $pages: JSON.stringify([{ width: 100, height: 100 }]),
    });
    return { id, filePath };
  }

  // ── Auth ──────────────────────────────────────────────────────────────────

  describe("POST /api/auth/sign-in/email", () => {
    it("signs in with valid credentials", async () => {
      const res = await app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail, password: "password123" }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toContain("better-auth.session_token");
    });

    it("rejects wrong password", async () => {
      const res = await app.request("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: userEmail, password: "wrong" }),
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
    });
  });

  describe("GET /api/ocr-options", () => {
    it("requires authentication and exposes no endpoints or credentials", async () => {
      expect((await app.request("/api/ocr-options")).status).toBe(401);

      const response = await app.request("/api/ocr-options", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        providers: Array<{
          id: string;
          models: string[];
          default_model: string;
          allow_custom_model: boolean;
        }>;
        default_provider: string;
        default_model: string;
      };
      expect(body.providers.map((provider) => provider.id)).toEqual([
        "mineru",
        "unlimited-ocr-vllm",
      ]);
      expect(body.providers.find((provider) => provider.id === "mineru")).toMatchObject({
        allow_custom_model: false,
      });
      expect(body.providers.find((provider) => provider.id === "unlimited-ocr-vllm")).toMatchObject(
        { allow_custom_model: true },
      );
      expect(body.default_provider).toBeTruthy();
      expect(body.default_model).toBeTruthy();
      expect(JSON.stringify(body)).not.toMatch(/(?:url|endpoint|api[_-]?key)/i);
    });
  });

  // ── POST /upload ──────────────────────────────────────────────────────────

  describe("POST /upload", () => {
    it("returns 400 when no file is provided", async () => {
      const res = await app.request("/upload", {
        method: "POST",
        body: new FormData(),
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
    });

    it("rejects unsupported file types", async () => {
      const form = new FormData();
      form.append("file", new File(["text"], "document.txt", { type: "text/plain" }));
      const res = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBeGreaterThanOrEqual(400);
    });

    it("returns pending task for a valid PDF", async () => {
      const form = new FormData();
      form.append("file", new File(["pdf"], "valid.pdf", { type: "application/pdf" }));
      const res = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { id: string; status: string };
      expect(body.status).toBe("pending");
      expect(body.id).toBeTruthy();
    });

    it("returns cached result for duplicate file content", async () => {
      const content = `unique-content-${Math.random()}`;
      const hash = new Bun.CryptoHasher("sha256").update(content).digest("hex");
      const taskId = crypto.randomUUID();
      const { getSystemSettings, ocrModelFor, recognitionFingerprint } = await import(
        "./settings.ts"
      );
      const settings = getSystemSettings();

      stmt.insert.run({
        $id: taskId,
        $filename: `${taskId}.pdf`,
        $original_name: "original.pdf",
        $status: "completed",
        $source: "web",
        $backend: settings.backend,
        $lang: settings.lang,
        $file_size: content.length,
        $file_hash: hash,
        $user_id: userId,
        $api_key_id: null,
        $ocr_provider: settings.ocr_provider,
        $ocr_model: ocrModelFor(settings),
        $config_fingerprint: recognitionFingerprint(settings),
        $start_page_id: null,
        $end_page_id: null,
        $config_version: settings.version,
      });

      stmt.setResult.run({
        $id: taskId,
        $result_md: "# Cached Result",
        $content_list: JSON.stringify([]),
        $pages: JSON.stringify([]),
      });

      const form = new FormData();
      form.append("file", new File([content], "copy.pdf", { type: "application/pdf" }));
      const res = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; message: string };
      expect(body.message).toContain("cached");
    });
  });

  // ── POST /api/parse ───────────────────────────────────────────────────────

  describe("POST /api/parse", () => {
    it("returns 400 when no file is provided", async () => {
      const res = await app.request("/api/parse", {
        method: "POST",
        body: new FormData(),
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
    });

    it("rejects unsupported file types on /api/parse", async () => {
      const form = new FormData();
      form.append("file", new File(["txt"], "x.exe", { type: "application/octet-stream" }));
      const res = await app.request("/api/parse", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("Unsupported file type");
    });

    it("rejects unknown providers and non-enumerated MineRU models", async () => {
      for (const selection of [
        { ocr_provider: "attacker-provider", ocr_model: "pipeline" },
        { ocr_provider: "mineru", ocr_model: "http://attacker.example/ocr" },
      ]) {
        const form = new FormData();
        form.append("file", new File(["pdf"], `${crypto.randomUUID()}.pdf`));
        form.append("ocr_provider", selection.ocr_provider);
        form.append("ocr_model", selection.ocr_model);
        const response = await app.request("/api/parse", {
          method: "POST",
          body: form,
          headers: { Cookie: `better-auth.session_token=${cookie}` },
        });
        expect(response.status).toBe(400);
        expect(await response.json()).toHaveProperty("error");
      }
    });

    it("creates a pending task with source=api", async () => {
      const form = new FormData();
      form.append("file", new File(["pdf"], "api.pdf", { type: "application/pdf" }));
      const res = await app.request("/api/parse", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { id: string; status: string };
      expect(body.status).toBe("pending");
      expect(body.id).toBeTruthy();
    });

    it("records source as api (not web)", async () => {
      const form = new FormData();
      form.append("file", new File(["pdf-api-src"], "api-src.pdf", { type: "application/pdf" }));
      const res = await app.request("/api/parse", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const { id } = (await res.json()) as { id: string };

      const taskRes = await app.request(`/tasks/${id}`, {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const task = (await taskRes.json()) as { source: string };
      expect(task.source).toBe("api");
    });

    it("persists the selected page range as task provenance", async () => {
      const form = new FormData();
      form.append(
        "file",
        new File([`ranged-${suiteId}`], `ranged-${suiteId}.pdf`, {
          type: "application/pdf",
        }),
      );
      form.append("start_page_id", "1");
      form.append("end_page_id", "3");
      const response = await app.request("/api/parse", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(response.status).toBe(200);
      const { id } = (await response.json()) as { id: string };
      const task = stmt.getById.get(id, userId) as OcrTask;
      const { getSystemSettings, recognitionFingerprint } = await import("./settings.ts");

      expect(task.start_page_id).toBe(1);
      expect(task.end_page_id).toBe(3);
      expect(task.config_fingerprint).toBe(
        recognitionFingerprint(getSystemSettings(), { start_page_id: 1, end_page_id: 3 }),
      );
    });
  });

  // ── POST /api/parse/sync ──────────────────────────────────────────────────

  describe("POST /api/parse/sync", () => {
    it("returns 400 when no file is provided", async () => {
      const res = await app.request("/api/parse/sync", {
        method: "POST",
        body: new FormData(),
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
    });

    it("rejects unsupported file types on /api/parse/sync", async () => {
      const form = new FormData();
      form.append("file", new File(["txt"], "x.exe", { type: "application/octet-stream" }));
      const res = await app.request("/api/parse/sync", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: string };
      expect(body.error).toContain("Unsupported file type");
    });
  });

  // ── GET /tasks ────────────────────────────────────────────────────────────

  describe("GET /tasks", () => {
    it("returns task list with pagination metadata", async () => {
      const res = await app.request("/tasks", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        tasks: unknown[];
        pagination: { page: number; limit: number; total: number; pages: number };
      };
      expect(Array.isArray(body.tasks)).toBe(true);
      expect(body.pagination.page).toBe(1);
      expect(body.pagination.limit).toBeGreaterThan(0);
    });

    it("shows newly uploaded task in list", async () => {
      const id = await upload("list-test.pdf");
      const res = await app.request("/tasks", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const { tasks } = (await res.json()) as { tasks: { id: string }[] };
      expect(tasks.some((t) => t.id === id)).toBe(true);
    });

    it("respects limit parameter", async () => {
      const res = await app.request("/tasks?limit=2", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const body = (await res.json()) as { tasks: unknown[]; pagination: { limit: number } };
      expect(body.tasks.length).toBeLessThanOrEqual(2);
      expect(body.pagination.limit).toBe(2);
    });

    it("filters by source=web", async () => {
      const res = await app.request("/tasks?source=web", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const { tasks } = (await res.json()) as { tasks: { source: string }[] };
      expect(tasks.every((t) => t.source === "web")).toBe(true);
    });

    it("filters by source=api", async () => {
      const res = await app.request("/tasks?source=api", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const { tasks } = (await res.json()) as { tasks: { source: string }[] };
      expect(tasks.every((t) => t.source === "api")).toBe(true);
    });

    it("returns matching tasks for search query", async () => {
      await upload("findme-unique.pdf");
      const res = await app.request("/tasks?search=findme-unique", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const { tasks } = (await res.json()) as { tasks: { original_name: string }[] };
      expect(tasks.some((t) => t.original_name.includes("findme-unique"))).toBe(true);
    });

    it("returns snippet field when searching", async () => {
      await upload("snippet-test.pdf");
      const res = await app.request("/tasks?search=snippet-test", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const { tasks } = (await res.json()) as { tasks: { snippet: unknown }[] };
      // snippet key is present (may be null if FTS index not yet populated)
      expect(tasks[0]).toHaveProperty("snippet");
    });

    it("treats FTS operators and quotes as literal search terms", async () => {
      const searches = [
        "OR",
        "AND",
        "NOT",
        "NEAR",
        '"unterminated',
        "findme OR unique",
        "NEAR(findme unique)",
        "'quoted' (value) -minus +plus",
      ];
      for (const search of searches) {
        const params = new URLSearchParams({ search });
        const response = await app.request(`/tasks?${params}`, {
          headers: { Cookie: `better-auth.session_token=${cookie}` },
        });
        expect(response.status).toBe(200);
        const body = (await response.json()) as { tasks: unknown[] };
        expect(Array.isArray(body.tasks)).toBe(true);
      }
    });
  });

  // ── GET /tasks/:id ────────────────────────────────────────────────────────

  describe("GET /tasks/:id", () => {
    it("returns full task detail", async () => {
      const id = await upload("detail.pdf");
      const res = await app.request(`/tasks/${id}`, {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const task = (await res.json()) as {
        id: string;
        original_name: string;
        status: string;
        source: string;
      };
      expect(task.id).toBe(id);
      expect(task.original_name).toBe("detail.pdf");
      expect(task.source).toBe("web");
      expect(task).toHaveProperty("api_key", null);
      expect(task).not.toHaveProperty("owner_email");
      expect(task).not.toHaveProperty("file_hash");
      expect(task).not.toHaveProperty("user_id");
    });

    it("returns 404 for non-existent task", async () => {
      const res = await app.request("/tasks/00000000-0000-0000-0000-000000000000", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(404);
    });

    it("returns 400 for malformed (non-UUID) id", async () => {
      const res = await app.request("/tasks/not-a-uuid", {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(400);
    });
  });

  // ── PATCH /tasks/:id ──────────────────────────────────────────────────────

  describe("PATCH /tasks/:id", () => {
    it("updates result_md", async () => {
      const id = await upload("patch-md.pdf");
      const res = await app.request(`/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ result_md: "# Updated Markdown" }),
      });
      expect(res.status).toBe(200);
      const task = (await res.json()) as { result_md: string };
      expect(task.result_md).toBe("# Updated Markdown");
    });

    it("updates content_list", async () => {
      const id = await upload("patch-cl.pdf");
      const block = {
        type: "code",
        code_body: "console.log('hello')",
        code_caption: ["Example"],
        page_idx: 0,
        anchor: "office-bookmark",
        office_metadata: { source: "docx" },
      };
      const res = await app.request(`/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ content_list: [block] }),
      });
      expect(res.status).toBe(200);
      const task = (await res.json()) as { content_list: (typeof block)[] };
      expect(task.content_list).toHaveLength(1);
      expect(task.content_list[0]).toEqual(block);
    });

    it("preserves existing fields when partially updating", async () => {
      const id = await upload("patch-partial.pdf");

      await app.request(`/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ result_md: "original" }),
      });

      const res = await app.request(`/tasks/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ content_list: [{ type: "text", bbox: [0, 0, 1, 1], text: "a" }] }),
      });
      const task = (await res.json()) as { result_md: string; content_list: unknown[] };
      expect(task.result_md).toBe("original");
      expect(task.content_list).toHaveLength(1);
    });

    it("returns 404 for non-existent task", async () => {
      const res = await app.request("/tasks/00000000-0000-0000-0000-000000000000", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ result_md: "text" }),
      });
      expect(res.status).toBe(404);
    });

    it("returns 404 when patching another user's task", async () => {
      // Register a second user and upload a task as them
      const otherEmail = `other-patch-${Date.now()}@example.com`;
      const signUp = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otherEmail, password: "password123", name: otherEmail }),
      });
      const otherCookie =
        signUp.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";

      const form = new FormData();
      form.append(
        "file",
        new File(["other-user-payload"], "other.pdf", { type: "application/pdf" }),
      );
      const upRes = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${otherCookie}` },
      });
      const { id: otherTaskId } = (await upRes.json()) as { id: string };

      // Original cookie tries to PATCH the other user's task
      const res = await app.request(`/tasks/${otherTaskId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ result_md: "hijacked" }),
      });
      expect(res.status).toBe(404);
    });
  });

  // ── DELETE /tasks/:id ─────────────────────────────────────────────────────

  describe("DELETE /tasks/:id", () => {
    it("deletes the task and returns confirmation", async () => {
      const id = await upload("delete-me.pdf");
      const res = await app.request(`/tasks/${id}`, {
        method: "DELETE",
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { message: string };
      expect(body.message).toBe("Deleted");
    });

    it("task is no longer accessible after deletion", async () => {
      const id = await upload("gone.pdf");
      await app.request(`/tasks/${id}`, {
        method: "DELETE",
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      const res = await app.request(`/tasks/${id}`, {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(404);
    });

    it("returns 404 for non-existent task", async () => {
      const res = await app.request("/tasks/00000000-0000-0000-0000-000000000000", {
        method: "DELETE",
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(404);
    });
  });

  // ── POST /tasks/batch-delete ──────────────────────────────────────────────

  describe("POST /tasks/batch-delete", () => {
    it("deletes multiple tasks and returns count", async () => {
      const id1 = await upload("batch-a.pdf", "batch-content-a");
      const id2 = await upload("batch-b.pdf", "batch-content-b");
      const res = await app.request("/tasks/batch-delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ ids: [id1, id2] }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { deleted: number };
      expect(body.deleted).toBe(2);
    });

    it("deleted tasks are no longer accessible", async () => {
      const id = await upload("batch-gone.pdf", "batch-content-gone");
      await app.request("/tasks/batch-delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ ids: [id] }),
      });
      const res = await app.request(`/tasks/${id}`, {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(404);
    });

    it("returns 400 for empty ids array", async () => {
      const res = await app.request("/tasks/batch-delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ ids: [] }),
      });
      expect(res.status).toBe(400);
    });

    it("silently ignores non-existent ids", async () => {
      const id = await upload("batch-real.pdf", "batch-content-real");
      const res = await app.request("/tasks/batch-delete", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({ ids: [id, "00000000-0000-0000-0000-000000000000"] }),
      });
      expect(res.status).toBe(200);
    });
  });

  // ── POST /tasks/:id/reprocess ─────────────────────────────────────────────

  describe("POST /tasks/:id/reprocess", () => {
    it("starts reprocessing and returns pending status", async () => {
      const id = await upload("reprocess.pdf");
      const res = await app.request(`/tasks/${id}/reprocess`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { id: string; status: string; message: string };
      expect(body.id).toBe(id);
      expect(["pending", "processing"]).toContain(body.status);
      expect(body.message).toBeTruthy();
    });

    it("rejects invalid and out-of-range page indices before changing the task or PDF", async () => {
      const { PDFDocument } = await import("pdf-lib");
      const { getSystemSettings } = await import("./settings.ts");
      const { version, ...settings } = getSystemSettings();
      const pdf = await PDFDocument.create();
      pdf.addPage([100, 100]);
      const fixture = await createStoredTask({
        originalName: "page-validation.pdf",
        content: await pdf.save(),
        config: settings,
        configVersion: version,
      });
      const beforeTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const beforeFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());
      const headers = {
        "Content-Type": "application/json",
        Cookie: `better-auth.session_token=${cookie}`,
      };

      const negative = await app.request(`/tasks/${fixture.id}/reprocess`, {
        method: "POST",
        headers,
        body: JSON.stringify({ page_indices: [-1] }),
      });
      expect(negative.status).toBe(400);

      const invalidRotation = await app.request(`/tasks/${fixture.id}/reprocess`, {
        method: "POST",
        headers,
        body: JSON.stringify({ rotations: { "-1": 90 } }),
      });
      expect(invalidRotation.status).toBe(400);
      expect(await invalidRotation.json()).toEqual({
        error:
          "Per-page rotations require non-negative integer page indices and 0/90/180/270 degree angles",
      });

      const outOfRange = await app.request(`/tasks/${fixture.id}/reprocess`, {
        method: "POST",
        headers,
        body: JSON.stringify({ page_indices: [1] }),
      });
      expect(outOfRange.status).toBe(400);
      expect(await outOfRange.json()).toEqual({
        error: "Page index is outside the source PDF's 1-page range",
      });

      const afterTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const afterFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());
      expect(afterTask).toEqual(beforeTask);
      expect(afterFile).toEqual(beforeFile);
    });

    it("rejects an unsupported historical Office task before changing its task or file", async () => {
      const { getSystemSettings, updateSystemSettings } = await import("./settings.ts");
      const { version: originalVersion, ...originalSettings } = getSystemSettings();
      const historicalSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "mineru",
      };
      const activeSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "unlimited-ocr-vllm",
        unlimited_ocr_url: "http://127.0.0.1:1/v1",
        unlimited_ocr_model: "baidu/Unlimited-OCR",
      };
      const fixture = await createStoredTask({
        originalName: "historical.docx",
        content: "office-source-must-not-change",
        config: historicalSettings,
        configVersion: originalVersion,
      });
      const beforeTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const beforeFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());

      try {
        updateSystemSettings(activeSettings, "tasks-reprocess-test");
        const res = await app.request(`/tasks/${fixture.id}/reprocess`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `better-auth.session_token=${cookie}`,
          },
          body: JSON.stringify({ rotate: 90 }),
        });
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({
          error:
            "Unlimited-OCR supports PDF and image files; .docx must use MineRU or be converted to PDF first",
        });
      } finally {
        updateSystemSettings(originalSettings, "tasks-reprocess-test-restore");
      }

      const afterTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const afterFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());
      expect(afterTask).toEqual(beforeTask);
      expect(afterFile).toEqual(beforeFile);
    });

    it("rejects partial Re-OCR across recognition configurations before rotating the PDF", async () => {
      const { getSystemSettings, updateSystemSettings } = await import("./settings.ts");
      const { version: originalVersion, ...originalSettings } = getSystemSettings();
      const historicalSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "mineru",
        backend: "hybrid-auto-engine",
      };
      const activeSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "mineru",
        backend: "pipeline",
        mineru_url:
          originalSettings.mineru_url === "http://127.0.0.1:1"
            ? "http://127.0.0.1:2"
            : "http://127.0.0.1:1",
      };
      const fixture = await createStoredTask({
        originalName: "historical.pdf",
        content: "not-a-real-pdf-because-preflight-must-run-first",
        config: historicalSettings,
        configVersion: originalVersion,
      });
      const beforeTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const beforeFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());

      try {
        updateSystemSettings(activeSettings, "tasks-reprocess-test");
        const res = await app.request(`/tasks/${fixture.id}/reprocess`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `better-auth.session_token=${cookie}`,
          },
          body: JSON.stringify({ rotations: { 0: 90 }, page_indices: [0] }),
        });
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({
          error:
            "Partial-page Re-OCR requires the task's original OCR provider, model, and recognition settings; run a full reprocess to use the current configuration",
        });
      } finally {
        updateSystemSettings(originalSettings, "tasks-reprocess-test-restore");
      }

      const afterTask = stmt.getById.get(fixture.id, userId) as OcrTask;
      const afterFile = Buffer.from(await Bun.file(fixture.filePath).arrayBuffer());
      expect(afterTask).toEqual(beforeTask);
      expect(afterFile).toEqual(beforeFile);
    });

    it("accepts partial Re-OCR for a ranged API task when provenance still matches", async () => {
      const { PDFDocument } = await import("pdf-lib");
      const { getSystemSettings, updateSystemSettings } = await import("./settings.ts");
      const { version: originalVersion, ...originalSettings } = getSystemSettings();
      const vllmServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch() {
          return Response.json({
            choices: [
              {
                message: {
                  content: "<|ref|>text<|/ref|><|det|>[[0,0,1000,1000]]<|/det|>Updated range",
                },
              },
            ],
          });
        },
      });
      const settings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "unlimited-ocr-vllm",
        unlimited_ocr_url: `http://127.0.0.1:${vllmServer.port}/v1`,
      };
      const pdf = await PDFDocument.create();
      pdf.addPage([100, 100]);
      pdf.addPage([100, 100]);
      const fixture = await createStoredTask({
        originalName: "ranged-partial.pdf",
        content: await pdf.save(),
        config: settings,
        configVersion: originalVersion + 1,
        startPageId: 0,
        endPageId: 1,
      });

      try {
        const active = updateSystemSettings(settings, "ranged-partial-test");
        const response = await app.request(`/tasks/${fixture.id}/reprocess`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `better-auth.session_token=${cookie}`,
          },
          body: JSON.stringify({ page_indices: [0] }),
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ status: "processing" });

        let task = stmt.getById.get(fixture.id, userId) as OcrTask;
        const deadline = Date.now() + 3_000;
        while (task.status === "processing" && Date.now() < deadline) {
          await Bun.sleep(20);
          task = stmt.getById.get(fixture.id, userId) as OcrTask;
        }
        expect(task.status).toBe("completed");
        expect(task.error).toBeNull();
        expect(task.start_page_id).toBe(0);
        expect(task.end_page_id).toBe(1);
        expect(task.config_version).toBe(active.version);
      } finally {
        updateSystemSettings(originalSettings, "ranged-partial-test-restore");
        await vllmServer.stop(true);
      }
    });

    it("allows a full cross-provider reprocess and restores a completed result on runtime failure", async () => {
      const { getSystemSettings, recognitionFingerprint, updateSystemSettings, withOcrSelection } =
        await import("./settings.ts");
      const { version: originalVersion, ...originalSettings } = getSystemSettings();
      let failRequests = false;
      const vllmServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
          if (new URL(request.url).pathname !== "/v1/chat/completions") {
            return new Response("Not found", { status: 404 });
          }
          if (failRequests) return new Response("mock inference failure", { status: 500 });
          return Response.json({
            choices: [
              {
                message: {
                  content: "<|ref|>title<|/ref|><|det|>[[0,0,1000,1000]]<|/det|># Reprocessed",
                },
              },
            ],
          });
        },
      });
      const activeSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "mineru",
        unlimited_ocr_url: `http://127.0.0.1:${vllmServer.port}/v1`,
        unlimited_ocr_model: "baidu/Unlimited-OCR",
      };
      const historicalSettings: SystemSettings = {
        ...originalSettings,
        ocr_provider: "mineru",
        backend: "pipeline",
      };
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );

      try {
        const active = updateSystemSettings(activeSettings, "tasks-reprocess-test");
        const effective = withOcrSelection(active, {
          ocr_provider: "unlimited-ocr-vllm",
          ocr_model: "compatible/reprocess-model",
        });
        const successFixture = await createStoredTask({
          originalName: "full-success.png",
          content: png,
          config: historicalSettings,
          configVersion: originalVersion,
          startPageId: 2,
          endPageId: 4,
        });
        const successResponse = await app.request(`/tasks/${successFixture.id}/reprocess`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `better-auth.session_token=${cookie}`,
          },
          body: JSON.stringify({
            ocr_provider: "unlimited-ocr-vllm",
            ocr_model: "compatible/reprocess-model",
          }),
        });
        expect(successResponse.status).toBe(200);

        let successfulTask = stmt.getById.get(successFixture.id, userId) as OcrTask;
        const successDeadline = Date.now() + 3_000;
        while (successfulTask.result_md !== "# Reprocessed" && Date.now() < successDeadline) {
          await Bun.sleep(20);
          successfulTask = stmt.getById.get(successFixture.id, userId) as OcrTask;
        }
        expect(successfulTask.status).toBe("completed");
        expect(successfulTask.result_md).toBe("# Reprocessed");
        expect(successfulTask.ocr_provider).toBe(effective.ocr_provider);
        expect(successfulTask.ocr_model).toBe(effective.unlimited_ocr_model);
        expect(successfulTask.config_fingerprint).toBe(recognitionFingerprint(effective));
        expect(successfulTask.start_page_id).toBeNull();
        expect(successfulTask.end_page_id).toBeNull();

        failRequests = true;
        const failureFixture = await createStoredTask({
          originalName: "full-failure.png",
          content: png,
          config: historicalSettings,
          configVersion: originalVersion,
          startPageId: 1,
          endPageId: 3,
        });
        const beforeFailure = stmt.getById.get(failureFixture.id, userId) as OcrTask;
        const failureResponse = await app.request(`/tasks/${failureFixture.id}/reprocess`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `better-auth.session_token=${cookie}`,
          },
          body: JSON.stringify({
            ocr_provider: "unlimited-ocr-vllm",
            ocr_model: "compatible/reprocess-model",
          }),
        });
        expect(failureResponse.status).toBe(200);

        let failedReprocess = stmt.getById.get(failureFixture.id, userId) as OcrTask;
        const failureDeadline = Date.now() + 3_000;
        while (!failedReprocess.error && Date.now() < failureDeadline) {
          await Bun.sleep(20);
          failedReprocess = stmt.getById.get(failureFixture.id, userId) as OcrTask;
        }
        expect(failedReprocess.status).toBe("completed");
        expect(failedReprocess.result_md).toBe(beforeFailure.result_md);
        expect(failedReprocess.content_list).toBe(beforeFailure.content_list);
        expect(failedReprocess.pages).toBe(beforeFailure.pages);
        expect(failedReprocess.ocr_provider).toBe(beforeFailure.ocr_provider);
        expect(failedReprocess.ocr_model).toBe(beforeFailure.ocr_model);
        expect(failedReprocess.config_fingerprint).toBe(beforeFailure.config_fingerprint);
        expect(failedReprocess.start_page_id).toBe(beforeFailure.start_page_id);
        expect(failedReprocess.end_page_id).toBe(beforeFailure.end_page_id);
        expect(failedReprocess.config_version).toBe(beforeFailure.config_version);
        expect(failedReprocess.completed_at).toBe(beforeFailure.completed_at);
        expect(failedReprocess.error).toContain(
          "Unlimited-OCR request failed for page 1 with HTTP 500",
        );
      } finally {
        updateSystemSettings(originalSettings, "tasks-reprocess-test-restore");
        await vllmServer.stop(true);
      }
    });

    it("returns 404 for non-existent task", async () => {
      const res = await app.request("/tasks/00000000-0000-0000-0000-000000000000/reprocess", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(404);
    });

    it("returns 404 when reprocessing another user's task", async () => {
      const otherEmail = `other-reproc-${Date.now()}@example.com`;
      const signUp = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otherEmail, password: "password123", name: otherEmail }),
      });
      const otherCookie =
        signUp.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";

      const form = new FormData();
      form.append(
        "file",
        new File(["other-user-payload"], "other-r.pdf", { type: "application/pdf" }),
      );
      const upRes = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${otherCookie}` },
      });
      const { id: otherTaskId } = (await upRes.json()) as { id: string };

      const res = await app.request(`/tasks/${otherTaskId}/reprocess`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `better-auth.session_token=${cookie}`,
        },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(404);
    });
  });

  // ── GET /files/:filename isolation ────────────────────────────────────────

  describe("GET /files/:filename isolation", () => {
    it("cannot fetch another user's uploaded file", async () => {
      const otherEmail = `other-files-${Date.now()}@example.com`;
      const signUp = await app.request("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: otherEmail, password: "password123", name: otherEmail }),
      });
      const otherCookie =
        signUp.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";

      const form = new FormData();
      form.append(
        "file",
        new File(["payload-files"], "files-iso.pdf", { type: "application/pdf" }),
      );
      const upRes = await app.request("/upload", {
        method: "POST",
        body: form,
        headers: { Cookie: `better-auth.session_token=${otherCookie}` },
      });
      const { id: otherTaskId } = (await upRes.json()) as { id: string };

      const detailRes = await app.request(`/tasks/${otherTaskId}`, {
        headers: { Cookie: `better-auth.session_token=${otherCookie}` },
      });
      const { filename: otherFilename } = (await detailRes.json()) as { filename: string };

      const res = await app.request(`/files/${otherFilename}`, {
        headers: { Cookie: `better-auth.session_token=${cookie}` },
      });
      expect(res.status).toBe(404);
    });
  });
});
