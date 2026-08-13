import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";
import { parseOptionsFromSettings } from "./routes/helpers.ts";
import {
  getSystemSettings,
  getUnlimitedOcrApiKey,
  recognitionFingerprint,
  SystemSettingsSchema,
} from "./settings.ts";

interface AdminSettings {
  ocr_provider: "mineru" | "unlimited-ocr-vllm";
  backend: string;
  lang: string;
  parse_method: string;
  formula_enable: boolean;
  table_enable: boolean;
  image_analysis: boolean;
  server_url: string | null;
  mineru_url: string;
  unlimited_ocr_url: string;
  unlimited_ocr_model: string;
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
      ocr_provider: "mineru",
      backend: "hybrid-auto-engine",
      lang: "en",
      parse_method: "ocr",
      formula_enable: false,
      table_enable: false,
      image_analysis: true,
      server_url: null,
      mineru_url: "http://127.0.0.1:1",
      unlimited_ocr_url: "http://127.0.0.1:8000/v1",
      unlimited_ocr_model: "baidu/Unlimited-OCR",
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

  it("lets a request select configured Unlimited-OCR and a compatible custom model", async () => {
    let receivedPayload: Record<string, unknown> | undefined;
    const vllmServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/v1/models") {
          return Response.json({ data: [{ id: "baidu/Unlimited-OCR" }] });
        }
        if (url.pathname !== "/v1/chat/completions") {
          return new Response("Not found", { status: 404 });
        }
        receivedPayload = (await request.json()) as Record<string, unknown>;
        return Response.json({
          choices: [
            {
              message: {
                content: "<|ref|>title<|/ref|><|det|>[[10,20,900,100]]<|/det|># Local Unlimited",
              },
            },
          ],
        });
      },
    });
    servers.push(vllmServer);

    const configured = settings({
      ocr_provider: "mineru",
      unlimited_ocr_url: `http://127.0.0.1:${vllmServer.port}/v1`,
      unlimited_ocr_model: "baidu/Unlimited-OCR",
    });
    expect((await putSettings(configured)).status).toBe(200);

    const healthResponse = await app.request("/api/admin/settings/test", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ ocr_provider: "unlimited-ocr-vllm" }),
    });
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toMatchObject({
      ok: true,
      status: 200,
    });

    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );
    const form = new FormData();
    form.append("file", new File([png], `unlimited-${suiteId}.png`, { type: "image/png" }));
    form.append("ocr_provider", "unlimited-ocr-vllm");
    form.append("ocr_model", "compatible/Unlimited-OCR-custom");
    const uploadResponse = await app.request("/upload", {
      method: "POST",
      headers: cookieHeader(user.cookie),
      body: form,
    });
    expect(uploadResponse.status).toBe(200);
    const { id } = (await uploadResponse.json()) as { id: string };

    const deadline = Date.now() + 5_000;
    let task:
      | {
          status: string;
          ocr_provider: string;
          ocr_model: string | null;
          result_md: string | null;
          content_list: Array<{ bbox: number[] }> | null;
        }
      | undefined;
    while (Date.now() < deadline) {
      const response = await app.request(`/tasks/${id}`, { headers: cookieHeader(user.cookie) });
      expect(response.status).toBe(200);
      task = (await response.json()) as typeof task;
      if (task?.status === "completed" || task?.status === "failed") break;
      await Bun.sleep(25);
    }

    expect(task).toMatchObject({
      status: "completed",
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "compatible/Unlimited-OCR-custom",
      result_md: "# Local Unlimited",
    });
    expect(task?.content_list?.[0]?.bbox).toEqual([10, 20, 900, 100]);
    expect(receivedPayload).toMatchObject({
      model: "compatible/Unlimited-OCR-custom",
      temperature: 0,
      skip_special_tokens: false,
      vllm_xargs: { ngram_size: 35, window_size: 128 },
    });

    const asyncForm = new FormData();
    asyncForm.append(
      "file",
      new File([png], `unlimited-api-${suiteId}.png`, { type: "image/png" }),
    );
    asyncForm.append("ocr_provider", "unlimited-ocr-vllm");
    asyncForm.append("ocr_model", "compatible/Unlimited-OCR-api");
    const asyncResponse = await app.request("/api/parse", {
      method: "POST",
      headers: cookieHeader(user.cookie),
      body: asyncForm,
    });
    expect(asyncResponse.status).toBe(200);
    const asyncTaskResponse = await app.request(
      `/tasks/${((await asyncResponse.json()) as { id: string }).id}`,
      { headers: cookieHeader(user.cookie) },
    );
    expect(await asyncTaskResponse.json()).toMatchObject({
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "compatible/Unlimited-OCR-api",
    });

    const syncForm = new FormData();
    syncForm.append(
      "file",
      new File([png], `unlimited-sync-${suiteId}.png`, { type: "image/png" }),
    );
    syncForm.append("ocr_provider", "unlimited-ocr-vllm");
    syncForm.append("ocr_model", "compatible/Unlimited-OCR-sync");
    const syncResponse = await app.request("/api/parse/sync", {
      method: "POST",
      headers: cookieHeader(user.cookie),
      body: syncForm,
    });
    expect(syncResponse.status).toBe(200);
    const syncResult = (await syncResponse.json()) as { id: string; markdown: string };
    expect(syncResult.markdown).toBe("# Local Unlimited");
    const syncTaskResponse = await app.request(`/tasks/${syncResult.id}`, {
      headers: cookieHeader(user.cookie),
    });
    expect(await syncTaskResponse.json()).toMatchObject({
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "compatible/Unlimited-OCR-sync",
    });

    expect((await putSettings(settings())).status).toBe(200);
  });

  it("saves, retains, replaces, clears, and safely falls back for the Unlimited-OCR API key", async () => {
    const originalEnv = process.env.UNLIMITED_OCR_API_KEY;
    const database = new Database(process.env.DB_PATH as string);
    const originalSecret = database
      .prepare("SELECT value, updated_at, updated_by FROM system_secrets WHERE name = ?")
      .get("unlimited_ocr_api_key") as
      | { value: string; updated_at: string; updated_by: string | null }
      | undefined;
    const originalSettings = getSystemSettings();
    const authorizations: string[] = [];
    const vllmServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        authorizations.push(request.headers.get("authorization") || "");
        if (new URL(request.url).pathname === "/v1/models") {
          return Response.json({ data: [{ id: "baidu/Unlimited-OCR" }] });
        }
        return Response.json({ choices: [{ message: { content: "# Secret-safe OCR" } }] });
      },
    });
    servers.push(vllmServer);
    const firstSecret = `first-${suiteId}`;
    const secondSecret = `second-${suiteId}`;
    const databasePrioritySecret = `database-${suiteId}`;
    const environmentSecret = `environment-${suiteId}`;

    const save = (body: Record<string, unknown>) =>
      app.request("/api/admin/settings", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...cookieHeader(admin.cookie),
        },
        body: JSON.stringify(body),
      });
    const load = () => app.request("/api/admin/settings", { headers: cookieHeader(admin.cookie) });

    try {
      delete process.env.UNLIMITED_OCR_API_KEY;
      database.prepare("DELETE FROM system_secrets WHERE name = ?").run("unlimited_ocr_api_key");
      const configured = settings({
        ocr_provider: "unlimited-ocr-vllm",
        unlimited_ocr_url: `http://127.0.0.1:${vllmServer.port}/v1`,
      });
      const savedResponse = await save({
        ...configured,
        unlimited_ocr_api_key: firstSecret,
      });
      expect(savedResponse.status).toBe(200);
      const savedText = await savedResponse.text();
      expect(savedText).not.toContain(firstSecret);
      const saved = JSON.parse(savedText) as Record<string, unknown>;
      expect(saved.unlimited_ocr_api_key_configured).toBe(true);
      expect(saved).not.toHaveProperty("unlimited_ocr_api_key");
      expect(saved).not.toHaveProperty("clear_unlimited_ocr_api_key");
      expect(getUnlimitedOcrApiKey()).toBe(firstSecret);
      const encrypted = database
        .prepare("SELECT value FROM system_secrets WHERE name = ?")
        .get("unlimited_ocr_api_key") as { value: string };
      expect(encrypted.value).toStartWith("v1.");
      expect(encrypted.value).not.toContain(firstSecret);

      const versionAfterConfiguration = getSystemSettings().version;
      const fingerprint = recognitionFingerprint(getSystemSettings());
      expect((await save(saved)).status).toBe(200);
      expect(getUnlimitedOcrApiKey()).toBe(firstSecret);
      expect((await save({ ...saved, unlimited_ocr_api_key: "   " })).status).toBe(400);
      expect((await save({ ...saved, unlimited_ocr_api_key: "bad\nkey" })).status).toBe(400);
      expect((await save({ ...saved, unlimited_ocr_api_key: "bad-key\r" })).status).toBe(400);
      expect((await save({ ...saved, unlimited_ocr_api_key: "bad\0key" })).status).toBe(400);
      expect(getUnlimitedOcrApiKey()).toBe(firstSecret);
      expect(getSystemSettings().version).toBe(versionAfterConfiguration);

      const replacedResponse = await save({
        ...saved,
        unlimited_ocr_api_key: secondSecret,
      });
      expect(replacedResponse.status).toBe(200);
      expect(await replacedResponse.text()).not.toContain(secondSecret);
      expect(getUnlimitedOcrApiKey()).toBe(secondSecret);
      expect(getSystemSettings().version).toBe(versionAfterConfiguration);
      expect(recognitionFingerprint(getSystemSettings())).toBe(fingerprint);

      const healthResponse = await app.request("/api/admin/settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
        body: JSON.stringify({ ocr_provider: "unlimited-ocr-vllm" }),
      });
      expect(healthResponse.status).toBe(200);
      expect(authorizations.at(-1)).toBe(`Bearer ${secondSecret}`);

      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      );
      const form = new FormData();
      form.append("file", new File([png], `secret-${suiteId}.png`, { type: "image/png" }));
      const ocrResponse = await app.request("/api/parse/sync", {
        method: "POST",
        headers: cookieHeader(user.cookie),
        body: form,
      });
      expect(ocrResponse.status).toBe(200);
      expect(await ocrResponse.text()).not.toContain(secondSecret);
      expect(authorizations.at(-1)).toBe(`Bearer ${secondSecret}`);

      const clearedResponse = await save({
        ...saved,
        clear_unlimited_ocr_api_key: true,
      });
      expect(clearedResponse.status).toBe(200);
      expect(await clearedResponse.json()).toMatchObject({
        unlimited_ocr_api_key_configured: false,
      });
      expect(getUnlimitedOcrApiKey()).toBeUndefined();
      expect(
        database
          .prepare("SELECT value FROM system_secrets WHERE name = ?")
          .get("unlimited_ocr_api_key"),
      ).toBeNull();

      process.env.UNLIMITED_OCR_API_KEY = environmentSecret;
      expect(getUnlimitedOcrApiKey()).toBe(environmentSecret);
      expect(await (await load()).json()).toMatchObject({
        unlimited_ocr_api_key_configured: true,
      });

      expect(
        (
          await save({
            ...saved,
            unlimited_ocr_api_key: databasePrioritySecret,
          })
        ).status,
      ).toBe(200);
      expect(getUnlimitedOcrApiKey()).toBe(databasePrioritySecret);

      database
        .prepare("UPDATE system_secrets SET value = ? WHERE name = ?")
        .run("v1.invalid-after-auth-secret-rotation", "unlimited_ocr_api_key");
      expect(() => getUnlimitedOcrApiKey()).toThrow(
        "Stored Unlimited-OCR API key cannot be decrypted; save it again in Admin Settings",
      );
      expect(await (await load()).json()).toMatchObject({
        unlimited_ocr_api_key_configured: false,
      });
      const corruptHealthResponse = await app.request("/api/admin/settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
        body: JSON.stringify({ ocr_provider: "unlimited-ocr-vllm" }),
      });
      expect(await corruptHealthResponse.json()).toMatchObject({
        ok: false,
        message:
          "Stored Unlimited-OCR API key cannot be decrypted; save it again in Admin Settings",
      });

      const failedForm = new FormData();
      failedForm.append(
        "file",
        new File([`corrupt-key-${suiteId}`], `corrupt-key-${suiteId}.png`, {
          type: "image/png",
        }),
      );
      const failedUploadResponse = await app.request("/upload", {
        method: "POST",
        headers: cookieHeader(user.cookie),
        body: failedForm,
      });
      expect(failedUploadResponse.status).toBe(200);
      const failedTaskId = ((await failedUploadResponse.json()) as { id: string }).id;
      const failureDeadline = Date.now() + 2_000;
      let failedTask: { status: string; error?: string } | undefined;
      while (Date.now() < failureDeadline) {
        const taskResponse = await app.request(`/tasks/${failedTaskId}`, {
          headers: cookieHeader(user.cookie),
        });
        failedTask = (await taskResponse.json()) as typeof failedTask;
        if (failedTask?.status === "failed") break;
        await Bun.sleep(10);
      }
      expect(failedTask).toMatchObject({
        status: "failed",
        error: "Stored Unlimited-OCR API key cannot be decrypted; save it again in Admin Settings",
      });

      expect(
        (
          await save({
            ...saved,
            unlimited_ocr_api_key: databasePrioritySecret,
          })
        ).status,
      ).toBe(200);
      expect(getUnlimitedOcrApiKey()).toBe(databasePrioritySecret);
      const fallbackResponse = await save({
        ...saved,
        clear_unlimited_ocr_api_key: true,
      });
      expect(await fallbackResponse.json()).toMatchObject({
        unlimited_ocr_api_key_configured: true,
      });
      expect(getUnlimitedOcrApiKey()).toBe(environmentSecret);
    } finally {
      if (originalEnv === undefined) delete process.env.UNLIMITED_OCR_API_KEY;
      else process.env.UNLIMITED_OCR_API_KEY = originalEnv;
      const { version: _version, ...settingsToRestore } = originalSettings;
      await save({ ...settingsToRestore, clear_unlimited_ocr_api_key: true });
      if (originalSecret) {
        database
          .prepare(
            `INSERT INTO system_secrets (name, value, updated_at, updated_by)
             VALUES (?, ?, ?, ?)`,
          )
          .run(
            "unlimited_ocr_api_key",
            originalSecret.value,
            originalSecret.updated_at,
            originalSecret.updated_by,
          );
      }
      database.close();
    }
  });
});
