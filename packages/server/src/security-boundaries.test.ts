import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";

interface TestUser {
  id: string;
  cookie: string;
  key?: string;
  keyId?: string;
}

describe("Tenant and file security boundaries", () => {
  let app: Hono;
  let db: Database;
  let owner: TestUser;
  let other: TestUser;
  const suiteId = crypto.randomUUID();

  const cookieHeader = (cookie: string) => ({
    Cookie: `better-auth.session_token=${cookie}`,
  });

  function apiKeyHeader(user: TestUser) {
    if (!user.key) throw new Error("Test user has no API key");
    return { Authorization: `Bearer ${user.key}` };
  }

  async function register(label: string): Promise<TestUser> {
    const email = `${label}-${suiteId}@test.example`;
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123", name: label }),
    });
    expect(response.status).toBe(200);
    const cookie =
      response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";
    expect(cookie).toBeTruthy();

    const sessionResponse = await app.request("/api/auth/get-session", {
      headers: cookieHeader(cookie),
    });
    const session = (await sessionResponse.json()) as { user: { id: string } };
    return { id: session.user.id, cookie };
  }

  async function upload(user: TestUser, content: string, name: string) {
    const form = new FormData();
    form.append("file", new File([content], name, { type: "application/pdf" }));
    const response = await app.request("/api/parse", {
      method: "POST",
      headers: apiKeyHeader(user),
      body: form,
    });
    expect(response.status).toBe(200);
    return response.json() as Promise<{ id: string; status: string; message: string }>;
  }

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;
    const dbPath = process.env.DB_PATH;
    if (!dbPath) throw new Error("DB_PATH is required for tests");
    db = new Database(dbPath);

    owner = await register("security-owner");
    other = await register("security-other");
    for (const user of [owner, other]) {
      const keyResponse = await app.request("/api/api-keys", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...cookieHeader(user.cookie),
        },
        body: JSON.stringify({ name: `security-${user.id}` }),
      });
      expect(keyResponse.status).toBe(200);
      const created = (await keyResponse.json()) as { key: string; prefix: string };
      user.key = created.key;
      user.keyId = (
        db.prepare("SELECT id FROM api_keys WHERE key_prefix = ?").get(created.prefix) as {
          id: string;
        }
      ).id;
    }
  });

  afterAll(async () => {
    if (db) db.close();
  });

  it("does not reuse a completed OCR result from another user", async () => {
    const content = `same-hash-${suiteId}`;
    const privateResult = `# Private result ${suiteId}`;
    const hash = new Bun.CryptoHasher("sha256").update(content).digest("hex");
    const config = db.prepare("SELECT version FROM system_settings WHERE id = 1").get() as {
      version: number;
    };
    const ownerTaskId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO tasks (
         id, filename, original_name, status, source, backend, lang,
         result_md, content_list, pages, created_at, completed_at,
         file_size, file_hash, user_id, config_version
       ) VALUES (?, ?, ?, 'completed', 'api', ?, ?, ?, '[]', '[]',
                 datetime('now'), datetime('now'), ?, ?, ?, ?)`,
    ).run(
      ownerTaskId,
      `${ownerTaskId}.pdf`,
      "owner.pdf",
      "hybrid-auto-engine",
      "en",
      privateResult,
      content.length,
      hash,
      owner.id,
      config.version,
    );

    const created = await upload(other, content, `other-${suiteId}.pdf`);
    expect(created.status).toBe("pending");
    expect(created.message.toLowerCase()).not.toContain("cached");

    const detailResponse = await app.request(`/tasks/${created.id}`, {
      headers: apiKeyHeader(other),
    });
    expect(detailResponse.status).toBe(200);
    const detail = (await detailResponse.json()) as { result_md: string | null };
    expect(detail.result_md).not.toBe(privateResult);
  });

  it("does not expose legacy tasks without an owner", async () => {
    const taskId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO tasks (
         id, filename, original_name, status, source, backend, lang,
         created_at, file_size, file_hash, user_id
       ) VALUES (?, ?, ?, 'completed', 'web', 'pipeline', 'ch',
                 datetime('now'), 1, ?, NULL)`,
    ).run(taskId, `${taskId}.pdf`, "legacy.pdf", crypto.randomUUID());

    const detailResponse = await app.request(`/tasks/${taskId}`, {
      headers: apiKeyHeader(other),
    });
    expect(detailResponse.status).toBe(404);

    const listResponse = await app.request("/tasks?limit=100", {
      headers: apiKeyHeader(other),
    });
    expect(listResponse.status).toBe(200);
    const list = (await listResponse.json()) as { tasks: Array<{ id: string }> };
    expect(list.tasks.some((task) => task.id === taskId)).toBe(false);
  });

  it("marks original and derived files as non-cacheable", async () => {
    const taskId = crypto.randomUUID();
    const filename = `${taskId}.pdf`;
    const imageName = `${crypto.randomUUID()}.png`;
    const uploadDir = process.env.UPLOAD_DIR;
    if (!uploadDir) throw new Error("UPLOAD_DIR is required for tests");
    const imageDir = join(uploadDir, "img");
    mkdirSync(imageDir, { recursive: true });
    await Bun.write(join(uploadDir, filename), "private file");
    await Bun.write(join(imageDir, imageName), new Uint8Array([137, 80, 78, 71]));

    db.prepare(
      `INSERT INTO tasks (
         id, filename, original_name, status, source, backend, lang,
         result_md, content_list, pages, created_at, completed_at,
         file_size, file_hash, user_id, api_key_id
       ) VALUES (?, ?, ?, 'completed', 'api', 'pipeline', 'ch', ?, ?, '[]',
                 datetime('now'), datetime('now'), 12, ?, ?, ?)`,
    ).run(
      taskId,
      filename,
      "private.pdf",
      `/files/img/${imageName}`,
      JSON.stringify([{ type: "image", bbox: [0, 0, 1, 1], img_url: `/files/img/${imageName}` }]),
      crypto.randomUUID(),
      other.id,
      other.keyId ?? "",
    );

    const fileResponse = await app.request(`/files/${filename}`, {
      headers: apiKeyHeader(other),
    });
    expect(fileResponse.status).toBe(200);
    expect(fileResponse.headers.get("cache-control")).toContain("no-store");
    expect(fileResponse.headers.get("cache-control")).not.toContain("public");

    const imageResponse = await app.request(`/files/img/${imageName}`, {
      headers: apiKeyHeader(other),
    });
    expect(imageResponse.status).toBe(200);
    expect(imageResponse.headers.get("cache-control")).toContain("no-store");
    expect(imageResponse.headers.get("cache-control")).not.toContain("public");
  });
});
