import { beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";

interface TestUser {
  cookie: string;
}

interface CreatedKey {
  key: string;
  prefix: string;
}

interface ListedKey {
  id: string;
  name: string | null;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  task_count: number;
  completed_tasks: number;
  failed_tasks: number;
  storage_bytes: number;
  last_task_at: string | null;
}

describe("API Keys", () => {
  let app: Hono;
  let userCounter = 0;
  const suiteId = crypto.randomUUID();

  const cookieHeader = (cookie: string) => ({
    Cookie: `better-auth.session_token=${cookie}`,
  });

  beforeAll(async () => {
    const mod = await import("../index.ts");
    app = mod.app;
  });

  async function registerUser(): Promise<TestUser> {
    userCounter += 1;
    const email = `key-user-${suiteId}-${userCounter}@test.example`;
    const response = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "password123", name: email }),
    });
    expect(response.status).toBe(200);
    const cookie =
      response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? "";
    expect(cookie).toBeTruthy();
    return { cookie };
  }

  async function createKey(cookie: string, name?: string): Promise<Response> {
    return app.request("/api/api-keys", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(cookie),
      },
      body: JSON.stringify(name === undefined ? {} : { name }),
    });
  }

  async function createKeySuccessfully(cookie: string, name?: string): Promise<CreatedKey> {
    const response = await createKey(cookie, name);
    expect(response.status).toBe(200);
    return response.json() as Promise<CreatedKey>;
  }

  async function listKeys(
    cookie: string,
    status: "active" | "revoked" | "all" = "active",
  ): Promise<ListedKey[]> {
    const response = await app.request(`/api/api-keys?status=${status}`, {
      headers: cookieHeader(cookie),
    });
    expect(response.status).toBe(200);
    return response.json() as Promise<ListedKey[]>;
  }

  it("requires authentication for key management", async () => {
    const listResponse = await app.request("/api/api-keys");
    expect(listResponse.status).toBe(401);

    const createResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "unauthenticated" }),
    });
    expect(createResponse.status).toBe(401);

    const revokeResponse = await app.request("/api/api-keys/00000000-0000-0000-0000-000000000000", {
      method: "DELETE",
    });
    expect(revokeResponse.status).toBe(401);
  });

  it("creates a key once and lists only its non-secret metadata", async () => {
    const user = await registerUser();
    const createResponse = await createKey(user.cookie, "primary");
    expect(createResponse.status).toBe(200);
    expect(createResponse.headers.get("cache-control")).toContain("no-store");
    const created = (await createResponse.json()) as CreatedKey;
    expect(created.key).toStartWith("mk_");
    expect(created.prefix).toContain("...");

    const keys = await listKeys(user.cookie);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.name).toBe("primary");
    expect(keys[0]?.key_prefix).toBe(created.prefix);
    expect(keys[0]).not.toHaveProperty("key");
    expect(keys[0]).not.toHaveProperty("key_hash");
    expect(keys[0]).not.toHaveProperty("user_id");
    expect(keys[0]?.revoked_at).toBeNull();
  });

  it("supports creating an unnamed key", async () => {
    const user = await registerUser();
    const created = await createKeySuccessfully(user.cookie);
    expect(created.key).toStartWith("mk_");

    const keys = await listKeys(user.cookie);
    expect(keys).toHaveLength(1);
    expect(keys[0]?.name).toBeNull();
  });

  it("does not expose or revoke another user's keys", async () => {
    const owner = await registerUser();
    const other = await registerUser();
    await createKeySuccessfully(owner.cookie, "owner-only");

    expect(await listKeys(other.cookie)).toEqual([]);
    const ownerKeys = await listKeys(owner.cookie);
    const target = ownerKeys[0];
    if (!target) throw new Error("Owner key was not listed");

    const revokeResponse = await app.request(`/api/api-keys/${target.id}`, {
      method: "DELETE",
      headers: cookieHeader(other.cookie),
    });
    expect(revokeResponse.status).toBe(404);
    expect(await listKeys(owner.cookie)).toHaveLength(1);
  });

  it("revokes a key immediately", async () => {
    const user = await registerUser();
    const created = await createKeySuccessfully(user.cookie, "revoke-me");
    const [listed] = await listKeys(user.cookie);
    if (!listed) throw new Error("Created key was not listed");

    const before = await app.request("/tasks", {
      headers: { Authorization: `Bearer ${created.key}` },
    });
    expect(before.status).toBe(200);

    const revokeResponse = await app.request(`/api/api-keys/${listed.id}`, {
      method: "DELETE",
      headers: cookieHeader(user.cookie),
    });
    expect(revokeResponse.status).toBe(200);
    expect(await listKeys(user.cookie)).toEqual([]);

    const after = await app.request("/tasks", {
      headers: { Authorization: `Bearer ${created.key}` },
    });
    expect(after.status).toBe(401);
  });

  it("accepts an active key on OCR resources and rejects invalid keys", async () => {
    const user = await registerUser();
    const created = await createKeySuccessfully(user.cookie, "ocr-client");

    const validResponse = await app.request("/tasks", {
      headers: { Authorization: `Bearer ${created.key}` },
    });
    expect(validResponse.status).toBe(200);

    const invalidResponse = await app.request("/tasks", {
      headers: { Authorization: "Bearer mk_invalid_key_value" },
    });
    expect(invalidResponse.status).toBe(401);
  });

  it("attributes fresh and cached tasks to the calling key and isolates keys", async () => {
    const user = await registerUser();
    const first = await createKeySuccessfully(user.cookie, "first-pipeline");
    const second = await createKeySuccessfully(user.cookie, "second-pipeline");
    const listed = await listKeys(user.cookie, "all");
    const firstMeta = listed.find((key) => key.key_prefix === first.prefix);
    const secondMeta = listed.find((key) => key.key_prefix === second.prefix);
    if (!firstMeta || !secondMeta) throw new Error("Created keys were not listed");

    const content = `per-key-cache-${crypto.randomUUID()}`;
    const firstForm = new FormData();
    firstForm.append("file", new File([content], "first.pdf", { type: "application/pdf" }));
    const firstResponse = await app.request("/api/parse", {
      method: "POST",
      headers: { Authorization: `Bearer ${first.key}` },
      body: firstForm,
    });
    expect(firstResponse.status).toBe(200);
    const firstTaskId = ((await firstResponse.json()) as { id: string }).id;

    const { default: db } = await import("./db.ts");
    db.prepare(
      `UPDATE tasks
       SET status = 'completed', result_md = '# Cached', content_list = '[]', pages = '[]'
       WHERE id = ?`,
    ).run(firstTaskId);

    const secondForm = new FormData();
    secondForm.append("file", new File([content], "second.pdf", { type: "application/pdf" }));
    const secondResponse = await app.request("/api/parse", {
      method: "POST",
      headers: { Authorization: `Bearer ${second.key}` },
      body: secondForm,
    });
    expect(secondResponse.status).toBe(200);
    const secondBody = (await secondResponse.json()) as { id: string; status: string };
    expect(secondBody.status).toBe("completed");

    const firstList = await app.request("/tasks", {
      headers: { Authorization: `Bearer ${first.key}` },
    });
    const firstTasks = (await firstList.json()) as {
      tasks: Array<{ id: string; api_key: { id: string } | null; owner_email?: string }>;
    };
    expect(firstTasks.tasks.map((task) => task.id)).toEqual([firstTaskId]);
    expect(firstTasks.tasks[0]?.api_key?.id).toBe(firstMeta.id);
    expect(firstTasks.tasks[0]).not.toHaveProperty("owner_email");

    const secondList = await app.request(`/tasks?api_key_id=${secondMeta.id}`, {
      headers: cookieHeader(user.cookie),
    });
    const secondTasks = (await secondList.json()) as {
      tasks: Array<{ id: string; api_key: { id: string } | null }>;
    };
    expect(secondTasks.tasks.map((task) => task.id)).toEqual([secondBody.id]);
    expect(secondTasks.tasks[0]?.api_key?.id).toBe(secondMeta.id);

    const crossDetail = await app.request(`/tasks/${secondBody.id}`, {
      headers: { Authorization: `Bearer ${first.key}` },
    });
    expect(crossDetail.status).toBe(404);
    const crossPatch = await app.request(`/tasks/${secondBody.id}`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${first.key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ result_md: "cross-key update" }),
    });
    expect(crossPatch.status).toBe(404);
    const secondDetail = (await (
      await app.request(`/tasks/${secondBody.id}`, { headers: cookieHeader(user.cookie) })
    ).json()) as { filename: string };
    expect(
      (
        await app.request(`/files/${secondDetail.filename}`, {
          headers: { Authorization: `Bearer ${first.key}` },
        })
      ).status,
    ).toBe(404);

    expect(
      (
        await app.request(`/api/api-keys/${firstMeta.id}`, {
          method: "DELETE",
          headers: cookieHeader(user.cookie),
        })
      ).status,
    ).toBe(200);
    const history = await listKeys(user.cookie, "all");
    const revoked = history.find((key) => key.id === firstMeta.id);
    expect(revoked?.revoked_at).toBeTruthy();
    expect(revoked?.task_count).toBe(1);

    const detail = await app.request(`/tasks/${firstTaskId}`, {
      headers: cookieHeader(user.cookie),
    });
    const task = (await detail.json()) as {
      api_key: { id: string; revoked_at: string | null } | null;
    };
    expect(task.api_key?.id).toBe(firstMeta.id);
    expect(task.api_key?.revoked_at).toBeTruthy();
  });

  it("does not let an API key list, create, or revoke API keys", async () => {
    const user = await registerUser();
    const created = await createKeySuccessfully(user.cookie, "boundary");
    const [listed] = await listKeys(user.cookie);
    if (!listed) throw new Error("Created key was not listed");
    const bearer = { Authorization: `Bearer ${created.key}` };

    const listResponse = await app.request("/api/api-keys", {
      headers: bearer,
    });
    expect(listResponse.status).toBe(403);

    const createResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: { ...bearer, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "minted-from-key" }),
    });
    expect(createResponse.status).toBe(403);

    const revokeResponse = await app.request(`/api/api-keys/${listed.id}`, {
      method: "DELETE",
      headers: bearer,
    });
    expect(revokeResponse.status).toBe(403);

    expect(await listKeys(user.cookie)).toHaveLength(1);
  });

  it("does not let an API key use the session-only web upload route", async () => {
    const user = await registerUser();
    const created = await createKeySuccessfully(user.cookie, "api-client");
    const form = new FormData();
    form.append("file", new File([suiteId], "web.pdf", { type: "application/pdf" }));

    const response = await app.request("/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${created.key}` },
      body: form,
    });
    expect(response.status).toBe(403);
  });

  it("limits each user to five active API keys", async () => {
    const user = await registerUser();
    for (let index = 1; index <= 5; index += 1) {
      const response = await createKey(user.cookie, `active-${index}`);
      expect(response.status).toBe(200);
    }

    const response = await createKey(user.cookie, "over-limit");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "API key limit reached" });

    const keys = await listKeys(user.cookie);
    expect(keys).toHaveLength(5);
    const keyToRevoke = keys[0];
    if (!keyToRevoke) throw new Error("No active key available to revoke");
    const revokeResponse = await app.request(`/api/api-keys/${keyToRevoke.id}`, {
      method: "DELETE",
      headers: cookieHeader(user.cookie),
    });
    expect(revokeResponse.status).toBe(200);

    const replacement = await createKey(user.cookie, "replacement");
    expect(replacement.status).toBe(200);
    expect(await listKeys(user.cookie)).toHaveLength(5);
  });
});
