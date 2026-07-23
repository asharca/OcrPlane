import { beforeAll, describe, expect, it } from "bun:test";
import type { Hono } from "hono";
import db from "./db.ts";

interface TestUser {
  id: string;
  email: string;
  password: string;
  cookie: string;
}

interface CreatedKey {
  key: string;
  prefix: string;
}

describe("Administrator user and API key management", () => {
  let app: Hono;
  let admin: TestUser;
  let target: TestUser;
  let adminKey: CreatedKey;
  let targetKey: CreatedKey;
  let targetKeyId: string;
  let targetTaskId: string;
  const suiteId = crypto.randomUUID();

  const cookieHeader = (cookie: string) => ({
    Cookie: `better-auth.session_token=${cookie}`,
  });

  async function signIn(email: string, password: string): Promise<string> {
    const response = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(response.status).toBe(200);
    return (
      response.headers.get("set-cookie")?.match(/better-auth\.session_token=([^;]+)/)?.[1] ?? ""
    );
  }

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
    const session = (await (
      await app.request("/api/auth/get-session", { headers: cookieHeader(cookie) })
    ).json()) as { user: { id: string } };
    return { id: session.user.id, email, password, cookie };
  }

  async function updateUser(id: string, body: unknown) {
    return app.request(`/api/admin/users/${id}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(admin.cookie),
      },
      body: JSON.stringify(body),
    });
  }

  beforeAll(async () => {
    app = (await import("../index.ts")).app;
    admin = await register("management-admin");
    target = await register("management-target");
    db.prepare("UPDATE user SET role = 'admin' WHERE id = ?").run(admin.id);
    admin.cookie = await signIn(admin.email, admin.password);

    const adminKeyResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ name: "admin-automation" }),
    });
    expect(adminKeyResponse.status).toBe(200);
    adminKey = (await adminKeyResponse.json()) as CreatedKey;

    const keyResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(target.cookie) },
      body: JSON.stringify({ name: "production-imports" }),
    });
    expect(keyResponse.status).toBe(200);
    targetKey = (await keyResponse.json()) as CreatedKey;
    targetKeyId = (
      db.prepare("SELECT id FROM api_keys WHERE key_prefix = ?").get(targetKey.prefix) as {
        id: string;
      }
    ).id;

    const form = new FormData();
    form.append("file", new File([`admin-usage-${suiteId}`], "admin-usage.pdf"));
    const taskResponse = await app.request("/api/parse", {
      method: "POST",
      headers: { Authorization: `Bearer ${targetKey.key}` },
      body: form,
    });
    expect(taskResponse.status).toBe(200);
    targetTaskId = ((await taskResponse.json()) as { id: string }).id;
  });

  it("keeps administrator routes session-only", async () => {
    const normal = await app.request("/api/admin/api-keys", {
      headers: cookieHeader(target.cookie),
    });
    expect(normal.status).toBe(403);

    const bearer = await app.request("/api/admin/api-keys", {
      headers: { Authorization: `Bearer ${targetKey.key}` },
    });
    expect(bearer.status).toBe(403);

    const adminBearer = await app.request("/api/admin/api-keys", {
      headers: { Authorization: `Bearer ${adminKey.key}` },
    });
    expect(adminBearer.status).toBe(403);
    expect(
      (
        await app.request("/tasks", {
          headers: { Authorization: `Bearer ${adminKey.key}` },
        })
      ).status,
    ).toBe(200);

    const passwordReset = await app.request(`/api/admin/users/${admin.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(target.cookie) },
      body: JSON.stringify({ new_password: "unauthorized-password" }),
    });
    expect(passwordReset.status).toBe(403);
  });

  it("does not expose Better Auth administrator endpoints over HTTP", async () => {
    const setRole = await app.request("/api/auth/admin/set-role", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ userId: admin.id, role: "user" }),
    });
    expect(setRole.status).toBe(404);

    const ban = await app.request("/api/auth/admin/ban-user", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ userId: admin.id }),
    });
    expect(ban.status).toBe(404);
    expect(
      (db.prepare("SELECT role FROM user WHERE id = ?").get(admin.id) as { role: string }).role,
    ).toBe("admin");
    expect(
      (
        await app.request("/api/admin/users", {
          headers: cookieHeader(admin.cookie),
        })
      ).status,
    ).toBe(200);
  });

  it("lists safe owner and usage metadata and can revoke any active key", async () => {
    const response = await app.request("/api/admin/api-keys", {
      headers: cookieHeader(admin.cookie),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      keys: Array<
        Record<string, unknown> & { id: string; task_count: number; owner_email: string }
      >;
      total: number;
    };
    const key = body.keys.find((item) => item.id === targetKeyId);
    expect(key?.owner_email).toBe(target.email);
    expect(key?.task_count).toBe(1);
    expect(key).not.toHaveProperty("key");
    expect(key).not.toHaveProperty("key_hash");
    expect(body.total).toBeGreaterThan(0);

    const tasksResponse = await app.request(
      `/tasks?user_id=${target.id}&api_key_id=${targetKeyId}`,
      { headers: cookieHeader(admin.cookie) },
    );
    const tasks = (await tasksResponse.json()) as {
      tasks: Array<{
        id: string;
        owner_email?: string;
        api_key: { id: string } | null;
      }>;
    };
    expect(tasks.tasks.map((task) => task.id)).toEqual([targetTaskId]);
    expect(tasks.tasks[0]?.owner_email).toBe(target.email);
    expect(tasks.tasks[0]?.api_key?.id).toBe(targetKeyId);

    const updateTask = await app.request(`/tasks/${targetTaskId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...cookieHeader(admin.cookie),
      },
      body: JSON.stringify({ result_md: "Administrator correction" }),
    });
    expect(updateTask.status).toBe(200);
    expect(((await updateTask.json()) as { owner_email?: string }).owner_email).toBe(target.email);

    const revoke = await app.request(`/api/admin/api-keys/${targetKeyId}`, {
      method: "DELETE",
      headers: cookieHeader(admin.cookie),
    });
    expect(revoke.status).toBe(200);
    expect(
      (
        await app.request("/tasks", {
          headers: { Authorization: `Bearer ${targetKey.key}` },
        })
      ).status,
    ).toBe(401);
  });

  it("changes roles, clears demoted sessions, and protects the acting administrator", async () => {
    const promote = await updateUser(target.id, { role: "admin" });
    expect(promote.status).toBe(200);
    expect(((await promote.json()) as { user: { role: string } }).user.role).toBe("admin");

    db.prepare("UPDATE user SET role = 'user, admin' WHERE id = ?").run(target.id);
    const usersResponse = await app.request("/api/admin/users", {
      headers: cookieHeader(admin.cookie),
    });
    const mixedRole = (
      (await usersResponse.json()) as {
        users: Array<{ id: string; role: string }>;
      }
    ).users.find((user) => user.id === target.id);
    expect(mixedRole?.role).toBe("admin");

    const demote = await updateUser(target.id, { role: "user" });
    expect(demote.status).toBe(200);
    expect(((await demote.json()) as { user: { role: string } }).user.role).toBe("user");
    expect((await app.request("/tasks", { headers: cookieHeader(target.cookie) })).status).toBe(
      401,
    );

    expect((await updateUser(admin.id, { role: "user" })).status).toBe(409);
    expect((await updateUser(admin.id, { banned: true })).status).toBe(409);
    expect((await updateUser(target.id, {})).status).toBe(400);
    expect((await updateUser(target.id, { role: "user", unexpected: true })).status).toBe(400);
  });

  it("bans and unbans users through Better Auth and reports aggregate state", async () => {
    target.cookie = await signIn(target.email, target.password);
    const activeKeyResponse = await app.request("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(target.cookie) },
      body: JSON.stringify({ name: "active-during-ban" }),
    });
    expect(activeKeyResponse.status).toBe(200);
    const activeKey = (await activeKeyResponse.json()) as CreatedKey;
    expect(
      (
        await app.request("/tasks", {
          headers: { Authorization: `Bearer ${activeKey.key}` },
        })
      ).status,
    ).toBe(200);

    const ban = await updateUser(target.id, { banned: true });
    expect(ban.status).toBe(200);
    expect(((await ban.json()) as { user: { banned: boolean } }).user.banned).toBe(true);
    expect((await app.request("/tasks", { headers: cookieHeader(target.cookie) })).status).toBe(
      401,
    );
    expect(
      (
        await app.request("/tasks", {
          headers: { Authorization: `Bearer ${activeKey.key}` },
        })
      ).status,
    ).toBe(401);

    const usersResponse = await app.request("/api/admin/users", {
      headers: cookieHeader(admin.cookie),
    });
    const usersBody = (await usersResponse.json()) as {
      users: Array<{ id: string; banned: boolean; active_keys: number; task_count: number }>;
    };
    const listedTarget = usersBody.users.find((user) => user.id === target.id);
    expect(listedTarget?.banned).toBe(true);
    expect(listedTarget?.active_keys).toBe(1);
    expect(listedTarget?.task_count).toBe(1);

    const unban = await updateUser(target.id, { banned: false });
    expect(unban.status).toBe(200);
    expect(((await unban.json()) as { user: { banned: boolean } }).user.banned).toBe(false);
    expect(await signIn(target.email, target.password)).toBeTruthy();
    expect(
      (
        await app.request("/tasks", {
          headers: { Authorization: `Bearer ${activeKey.key}` },
        })
      ).status,
    ).toBe(200);
  });

  it("resets a user's password and revokes their existing sessions", async () => {
    const passwordTarget = await register("password-reset-target");
    const newPassword = "new-password-456";

    const response = await app.request(`/api/admin/users/${passwordTarget.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ new_password: newPassword }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "Password reset" });
    expect(
      (await app.request("/tasks", { headers: cookieHeader(passwordTarget.cookie) })).status,
    ).toBe(401);

    const oldPasswordSignIn = await app.request("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: passwordTarget.email, password: passwordTarget.password }),
    });
    expect(oldPasswordSignIn.status).toBe(401);
    expect(await signIn(passwordTarget.email, newPassword)).toBeTruthy();

    const tooShort = await app.request(`/api/admin/users/${passwordTarget.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ new_password: "short" }),
    });
    expect(tooShort.status).toBe(400);

    const missing = await app.request("/api/admin/users/missing-user/reset-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...cookieHeader(admin.cookie) },
      body: JSON.stringify({ new_password: newPassword }),
    });
    expect(missing.status).toBe(404);
  });
});
