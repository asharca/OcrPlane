import { beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";
import type { ContentBlock, stmt as StmtType } from "./db.ts";

// DB_PATH, UPLOAD_DIR, and initial cleanup are handled by test-preload.ts

describe("Upload & Tasks API", () => {
  let app: Hono;
  let cookie: string;
  let userId: string;
  let stmt: typeof StmtType;
  let blockMarkdown: (block: ContentBlock) => string;
  const suiteId = crypto.randomUUID();
  const userEmail = `tasks-user-${suiteId}@test.example`;

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;
    stmt = (await import("./db.ts")).stmt;
    blockMarkdown = (await import("./routes/tasks.ts")).contentBlockMarkdown;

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
      const { getSystemSettings } = await import("./settings.ts");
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
