import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";

interface AdminSettings {
  backend: string;
  lang: string;
  parse_method: string;
  formula_enable: boolean;
  table_enable: boolean;
  mineru_url: string;
  max_upload_mb: number;
  max_keys_per_user: number;
  registration_enabled: boolean;
}

interface TestUser {
  id: string;
  cookie: string;
}

describe("Global admin settings", () => {
  let app: Hono;
  let admin: TestUser;
  let user: TestUser;
  const servers: Array<ReturnType<typeof Bun.serve>> = [];
  const suiteId = crypto.randomUUID();

  const cookieHeader = (cookie: string) => ({
    Cookie: `better-auth.session_token=${cookie}`,
  });

  async function register(label: string): Promise<TestUser> {
    const email = `${label}-${suiteId}@test.example`;
    const password = "password123";
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, name: label }),
    });
    expect(response.status).toBe(200);

    const cookie =
      response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";
    expect(cookie).toBeTruthy();

    const sessionResponse = await app.request("/api/auth/get-session", {
      headers: cookieHeader(cookie),
    });
    expect(sessionResponse.status).toBe(200);
    const session = (await sessionResponse.json()) as { user: { id: string } };
    return { id: session.user.id, cookie };
  }

  async function signIn(email: string): Promise<string> {
    const response = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123" }),
    });
    expect(response.status).toBe(200);
    const cookie =
      response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";
    expect(cookie).toBeTruthy();
    return cookie;
  }

  function settings(overrides: Partial<AdminSettings> = {}): AdminSettings {
    return {
      backend: "hybrid-auto-engine",
      lang: "en",
      parse_method: "ocr",
      formula_enable: false,
      table_enable: false,
      mineru_url: "http://127.0.0.1:1",
      max_upload_mb: 100,
      max_keys_per_user: 5,
      registration_enabled: true,
      ...overrides,
    };
  }

  async function putSettings(value: AdminSettings): Promise<Response> {
    return app.request("/api/admin/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(admin.cookie),
      },
      body: JSON.stringify(value),
    });
  }

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;

    const adminEmail = `admin-${suiteId}@test.example`;
    admin = await register("admin");

    const dbPath = process.env.DB_PATH;
    if (!dbPath) throw new Error("DB_PATH is required for tests");
    const db = new Database(dbPath);
    db.prepare("UPDATE user SET role = 'admin' WHERE id = ?").run(admin.id);
    db.close();

    admin.cookie = await signIn(adminEmail);
    user = await register("user");
  });

  afterAll(async () => {
    await Promise.all(servers.map((server) => server.stop(true)));
  });

  it("rejects unauthenticated access", async () => {
    const getResponse = await app.request("/api/admin/settings");
    expect(getResponse.status).toBe(401);

    const putResponse = await app.request("/api/admin/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings()),
    });
    expect(putResponse.status).toBe(401);
  });

  it("returns 403 to a normal user session", async () => {
    const getResponse = await app.request("/api/admin/settings", {
      headers: cookieHeader(user.cookie),
    });
    expect(getResponse.status).toBe(403);

    const putResponse = await app.request("/api/admin/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(user.cookie),
      },
      body: JSON.stringify(settings()),
    });
    expect(putResponse.status).toBe(403);
  });

  it("returns 403 to an API key, including on reads", async () => {
    const createResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(user.cookie),
      },
      body: JSON.stringify({ name: "settings-boundary" }),
    });
    expect(createResponse.status).toBe(200);
    const { key } = (await createResponse.json()) as { key: string };

    const getResponse = await app.request("/api/admin/settings", {
      headers: { Authorization: `Bearer ${key}` },
    });
    expect(getResponse.status).toBe(403);

    const putResponse = await app.request("/api/admin/settings", {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(settings()),
    });
    expect(putResponse.status).toBe(403);
  });

  it("allows an admin session to update and read global settings", async () => {
    const expected = settings({
      backend: "pipeline",
      lang: "japan",
      parse_method: "auto",
      formula_enable: true,
      table_enable: true,
    });

    const putResponse = await putSettings(expected);
    expect(putResponse.status).toBe(200);
    const saved = (await putResponse.json()) as AdminSettings;
    expect(saved).toMatchObject(expected);
    expect(saved).not.toHaveProperty("version");

    const getResponse = await app.request("/api/admin/settings", {
      headers: cookieHeader(admin.cookie),
    });
    expect(getResponse.status).toBe(200);
    const loaded = (await getResponse.json()) as AdminSettings;
    expect(loaded).toEqual(saved);
  });

  it("accepts exactly the public settings fields", async () => {
    const response = await app.request("/api/admin/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(admin.cookie),
      },
      body: JSON.stringify({ ...settings(), version: 99 }),
    });
    expect(response.status).toBe(400);
  });

  it("uses global settings when a user injects multipart overrides", async () => {
    let globalRequests = 0;
    let injectedRequests = 0;

    const mineRuResponse = (request: Request, source: "global" | "injected") => {
      if (source === "global") globalRequests += 1;
      else injectedRequests += 1;

      const path = new URL(request.url).pathname;
      if (path === "/tasks" && request.method === "POST") {
        return Response.json({ task_id: `${source}-${suiteId}` });
      }
      if (path.endsWith("/result")) {
        return Response.json({
          results: {
            document: {
              md_content: `# ${source}`,
              content_list: [],
              middle_json: { pdf_info: [] },
            },
          },
        });
      }
      return Response.json({ status: "completed" });
    };

    const globalServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => mineRuResponse(request, "global"),
    });
    const injectedServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => mineRuResponse(request, "injected"),
    });
    servers.push(globalServer, injectedServer);

    const global = settings({
      backend: "hybrid-auto-engine",
      lang: "en",
      mineru_url: `http://127.0.0.1:${globalServer.port}`,
    });
    const settingsResponse = await putSettings(global);
    expect(settingsResponse.status).toBe(200);

    const keyResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(user.cookie),
      },
      body: JSON.stringify({ name: "multipart-override" }),
    });
    expect(keyResponse.status).toBe(200);
    const { key } = (await keyResponse.json()) as { key: string };

    const form = new FormData();
    form.append(
      "file",
      new File([`settings-${suiteId}`], `settings-${suiteId}.pdf`, {
        type: "application/pdf",
      }),
    );
    form.append("backend", "pipeline");
    form.append("lang", "arabic");
    form.append("lang_list", "arabic");
    form.append("mineru_url", `http://127.0.0.1:${injectedServer.port}`);

    const uploadResponse = await app.request("/api/parse", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    expect(uploadResponse.status).toBe(200);
    const { id } = (await uploadResponse.json()) as { id: string };

    const deadline = Date.now() + 5000;
    let task: { backend: string; lang: string; status: string } | undefined;
    while (Date.now() < deadline) {
      const detailResponse = await app.request(`/tasks/${id}`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      expect(detailResponse.status).toBe(200);
      task = (await detailResponse.json()) as typeof task;
      if (task?.status === "completed" || task?.status === "failed") break;
      await Bun.sleep(50);
    }

    expect(task?.backend).toBe(global.backend);
    expect(task?.lang).toBe(global.lang);
    expect(globalRequests).toBeGreaterThan(0);
    expect(injectedRequests).toBe(0);

    const resetResponse = await putSettings(settings());
    expect(resetResponse.status).toBe(200);
  });
});
