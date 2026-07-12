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

  async function listKeys(cookie: string): Promise<ListedKey[]> {
    const response = await app.request("/api/api-keys", {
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
    expect(keys[0]).not.toHaveProperty("revoked_at");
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
