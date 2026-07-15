import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";
import { parseOptionsFromSettings } from "./routes/helpers.ts";
import { getSystemSettings, SystemSettingsSchema } from "./settings.ts";

interface AdminSettings {
  backend: string;
  lang: string;
  parse_method: string;
  formula_enable: boolean;
  table_enable: boolean;
  image_analysis: boolean;
  server_url: string | null;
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
      image_analysis: true,
      server_url: null,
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
      lang: "east_slavic",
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

  it("defaults MineRU 3.2.1 fields when saving an older settings payload", async () => {
    const legacy = settings();
    const { image_analysis: _imageAnalysis, server_url: _serverUrl, ...oldPayload } = legacy;
    expect(SystemSettingsSchema.parse(oldPayload)).toMatchObject({
      ...oldPayload,
      image_analysis: true,
      server_url: null,
    });

    const response = await app.request("/api/admin/settings", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(admin.cookie),
      },
      body: JSON.stringify(oldPayload),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ image_analysis: true, server_url: null });
  });

  it("normalizes stored legacy settings without changing their version", () => {
    const dbPath = process.env.DB_PATH;
    if (!dbPath) throw new Error("DB_PATH is required for tests");
    const database = new Database(dbPath);
    const original = database
      .prepare("SELECT settings, version FROM system_settings WHERE id = 1")
      .get() as { settings: string; version: number };
    const legacy = settings();
    const { image_analysis: _imageAnalysis, server_url: _serverUrl, ...oldPayload } = legacy;

    try {
      database
        .prepare("UPDATE system_settings SET settings = ? WHERE id = 1")
        .run(JSON.stringify(oldPayload));
      expect(getSystemSettings()).toMatchObject({
        ...oldPayload,
        image_analysis: true,
        server_url: null,
        version: original.version,
      });
    } finally {
      database
        .prepare("UPDATE system_settings SET settings = ?, version = ? WHERE id = 1")
        .run(original.settings, original.version);
      database.close();
    }
  });

  it("only forwards the model server URL to HTTP-client backends", () => {
    const modelUrl = "http://model.internal:30000/v1";
    const local = {
      ...SystemSettingsSchema.parse(
        settings({ backend: "hybrid-auto-engine", server_url: modelUrl }),
      ),
      version: 1,
    };
    const remote = {
      ...SystemSettingsSchema.parse(
        settings({ backend: "hybrid-http-client", server_url: modelUrl }),
      ),
      version: 1,
    };

    expect(parseOptionsFromSettings(local).server_url).toBeNull();
    expect(parseOptionsFromSettings(remote).server_url).toBe(modelUrl);
  });

  it("increments the cache configuration version when image analysis changes", async () => {
    const before = getSystemSettings();
    const { version: _version, ...publicSettings } = before;
    const response = await putSettings({
      ...publicSettings,
      image_analysis: !before.image_analysis,
    });
    expect(response.status).toBe(200);
    expect(getSystemSettings().version).toBe(before.version + 1);
    expect((await putSettings(publicSettings)).status).toBe(200);
  });

  it("accepts every MineRU 3.2.1 language value", () => {
    const languages = [
      "ch",
      "ch_lite",
      "ch_server",
      "en",
      "korean",
      "japan",
      "chinese_cht",
      "ta",
      "te",
      "ka",
      "th",
      "el",
      "latin",
      "arabic",
      "east_slavic",
      "cyrillic",
      "devanagari",
    ];
    for (const lang of languages) {
      expect(SystemSettingsSchema.safeParse(settings({ lang })).success).toBe(true);
    }
  });

  it("rejects an invalid model server URL", async () => {
    const response = await putSettings(
      settings({ backend: "hybrid-http-client", server_url: "file:///tmp/model" }),
    );
    expect(response.status).toBe(400);
  });

  it("checks the MineRU v2 health endpoint", async () => {
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        requestedPaths.push(new URL(request.url).pathname);
        return Response.json({ status: "healthy", version: "3.2.1", protocol_version: 2 });
      },
    });
    servers.push(server);

    const configured = settings({ mineru_url: `http://127.0.0.1:${server.port}` });
    expect((await putSettings(configured)).status).toBe(200);
    const response = await app.request("/api/admin/settings/test", {
      method: "POST",
      headers: cookieHeader(admin.cookie),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      status: 200,
      version: "3.2.1",
      protocol_version: 2,
    });
    expect(requestedPaths).toEqual(["/health"]);
    expect((await putSettings(settings())).status).toBe(200);
  });

  it("reports an incompatible MineRU protocol", async () => {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({ status: "healthy", version: "3.1.0", protocol_version: 1 });
      },
    });
    servers.push(server);

    expect(
      (await putSettings(settings({ mineru_url: `http://127.0.0.1:${server.port}` }))).status,
    ).toBe(200);
    const response = await app.request("/api/admin/settings/test", {
      method: "POST",
      headers: cookieHeader(admin.cookie),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: false,
      protocol_version: 1,
      message: "Unsupported MineRU protocol 1; expected 2",
    });
    expect((await putSettings(settings())).status).toBe(200);
  });

  it("uses global settings when a user injects multipart overrides", async () => {
    let globalRequests = 0;
    let injectedRequests = 0;
    let submittedFields: Record<string, string> = {};

    const mineRuResponse = async (request: Request, source: "global" | "injected") => {
      if (source === "global") globalRequests += 1;
      else injectedRequests += 1;

      const path = new URL(request.url).pathname;
      if (path === "/tasks" && request.method === "POST") {
        const submittedForm = await request.formData();
        submittedFields = {
          image_analysis: String(submittedForm.get("image_analysis")),
          server_url: String(submittedForm.get("server_url")),
        };
        const taskId = `${source}-${suiteId}`;
        const origin = new URL(request.url).origin;
        return Response.json(
          {
            task_id: taskId,
            status_url: `${origin}/tasks/${taskId}`,
            result_url: `${origin}/tasks/${taskId}/result`,
          },
          { status: 202 },
        );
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
      backend: "hybrid-http-client",
      lang: "en",
      image_analysis: false,
      server_url: "http://model.internal:30000/v1",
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
    form.append("image_analysis", "true");
    form.append("server_url", "http://injected.internal:30000/v1");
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
    expect(submittedFields.image_analysis).toBe("false");
    expect(submittedFields.server_url).toBe("http://model.internal:30000/v1");

    const resetResponse = await putSettings(settings());
    expect(resetResponse.status).toBe(200);
  });
});
