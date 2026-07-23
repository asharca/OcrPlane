import { Hono } from "hono";
import { z } from "zod";
import { revokeApiKeyAdmin } from "../apikey.ts";
import { auth, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../auth.ts";
import db from "../db.ts";
import { getSystemSettings, SystemSettingsSchema, updateSystemSettings } from "../settings.ts";
import { getUserId } from "./helpers.ts";

export const adminApp = new Hono();

function publicSettings() {
  const { version: _version, ...settings } = getSystemSettings();
  return settings;
}

adminApp.get("/api/admin/settings", (c) => c.json(publicSettings()));

adminApp.put("/api/admin/settings", async (c) => {
  let input: unknown;
  try {
    input = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const parsed = SystemSettingsSchema.safeParse(input);
  if (!parsed.success) {
    return c.json({ error: "Invalid system settings" }, 400);
  }

  const userId = getUserId(c);
  if (!userId) return c.json({ error: "Unauthorized" }, 401);
  updateSystemSettings(parsed.data, userId);
  return c.json(publicSettings());
});

adminApp.post("/api/admin/settings/test", async (c) => {
  const { mineru_url } = getSystemSettings();
  const startedAt = performance.now();

  try {
    const response = await fetch(mineru_url, {
      signal: AbortSignal.timeout(5_000),
    });
    const latency_ms = Math.round(performance.now() - startedAt);
    return c.json({
      ok: true,
      status: response.status,
      latency_ms,
      message: `MineRU is reachable (HTTP ${response.status})`,
    });
  } catch {
    return c.json({
      ok: false,
      status: 0,
      latency_ms: Math.round(performance.now() - startedAt),
      message: "MineRU connection failed",
    });
  }
});

adminApp.get("/api/admin/overview", (c) => {
  const users = (db.prepare("SELECT COUNT(*) AS total FROM user").get() as { total: number }).total;
  const active_keys = (
    db.prepare("SELECT COUNT(*) AS total FROM api_keys WHERE revoked_at IS NULL").get() as {
      total: number;
    }
  ).total;
  const taskStats = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
              SUM(CASE WHEN status = 'processing' THEN 1 ELSE 0 END) AS processing,
              SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
              COALESCE(SUM(file_size), 0) AS storage_bytes
       FROM tasks`,
    )
    .get() as Record<string, number | null>;

  return c.json({
    users,
    active_keys,
    tasks: {
      total: taskStats.total ?? 0,
      pending: taskStats.pending ?? 0,
      processing: taskStats.processing ?? 0,
      completed: taskStats.completed ?? 0,
      failed: taskStats.failed ?? 0,
    },
    storage_bytes: taskStats.storage_bytes ?? 0,
  });
});

function serializeDate(value: string | number): string {
  if (typeof value === "number") return new Date(value).toISOString();
  return value;
}

interface AdminUserRow {
  id: string;
  name: string | null;
  email: string;
  role: string | null;
  banned: boolean | number | null;
  created_at: string | number;
  active_keys: number;
  task_count: number;
  last_task_at: string | null;
}

const adminUserSelect = `
  SELECT u.id, u.name, u.email, u.role, u.banned, u.createdAt AS created_at,
         (SELECT COUNT(*) FROM api_keys k
          WHERE k.user_id = u.id AND k.revoked_at IS NULL) AS active_keys,
         (SELECT COUNT(*) FROM tasks t WHERE t.user_id = u.id) AS task_count,
         (SELECT MAX(t.created_at) FROM tasks t WHERE t.user_id = u.id) AS last_task_at
  FROM user u`;

function serializeAdminUser(row: AdminUserRow) {
  const isAdmin = (row.role ?? "").split(",").some((role) => role.trim() === "admin");
  return {
    ...row,
    role: isAdmin ? ("admin" as const) : ("user" as const),
    banned: row.banned === true || row.banned === 1,
    created_at: serializeDate(row.created_at),
  };
}

function findAdminUser(id: string) {
  const row = db.prepare(`${adminUserSelect} WHERE u.id = ?`).get(id) as AdminUserRow | undefined;
  return row ? serializeAdminUser(row) : undefined;
}

adminApp.get("/api/admin/users", (c) => {
  const rows = db
    .prepare(
      `${adminUserSelect}
       ORDER BY u.createdAt DESC`,
    )
    .all() as AdminUserRow[];

  const users = rows.map(serializeAdminUser);
  return c.json({ users, total: users.length });
});

const AdminUserUpdateSchema = z
  .object({
    role: z.enum(["user", "admin"]).optional(),
    banned: z.boolean().optional(),
  })
  .strict()
  .refine((value) => value.role !== undefined || value.banned !== undefined);

adminApp.patch("/api/admin/users/:id", async (c) => {
  let input: unknown;
  try {
    input = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = AdminUserUpdateSchema.safeParse(input);
  if (!parsed.success) return c.json({ error: "Invalid user update" }, 400);

  const targetId = c.req.param("id");
  const actorId = getUserId(c);
  if (!actorId) return c.json({ error: "Unauthorized" }, 401);
  if (targetId === actorId && parsed.data.role === "user") {
    return c.json({ error: "Administrators cannot demote themselves" }, 409);
  }
  if (targetId === actorId && parsed.data.banned === true) {
    return c.json({ error: "Administrators cannot ban themselves" }, 409);
  }
  if (!findAdminUser(targetId)) return c.json({ error: "User not found" }, 404);

  const headers = c.req.raw.headers;
  if (parsed.data.role) {
    await auth.api.setRole({ headers, body: { userId: targetId, role: parsed.data.role } });
  }
  if (parsed.data.banned === true) {
    await auth.api.banUser({ headers, body: { userId: targetId } });
  } else if (parsed.data.banned === false) {
    await auth.api.unbanUser({ headers, body: { userId: targetId } });
  }
  if (parsed.data.role === "user" || parsed.data.banned === true) {
    await auth.api.revokeUserSessions({ headers, body: { userId: targetId } });
  }

  const user = findAdminUser(targetId);
  if (!user) return c.json({ error: "User not found" }, 404);
  return c.json({ user });
});

const AdminPasswordResetSchema = z
  .object({
    new_password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  })
  .strict();

adminApp.post("/api/admin/users/:id/reset-password", async (c) => {
  let input: unknown;
  try {
    input = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  const parsed = AdminPasswordResetSchema.safeParse(input);
  if (!parsed.success) {
    return c.json(
      {
        error: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters`,
      },
      400,
    );
  }

  const targetId = c.req.param("id");
  if (!findAdminUser(targetId)) return c.json({ error: "User not found" }, 404);

  const headers = c.req.raw.headers;
  await auth.api.setUserPassword({
    headers,
    body: { userId: targetId, newPassword: parsed.data.new_password },
  });
  await auth.api.revokeUserSessions({ headers, body: { userId: targetId } });

  return c.json({ message: "Password reset" });
});

adminApp.get("/api/admin/api-keys", (c) => {
  const keys = db
    .prepare(
      `SELECT k.id, k.key_prefix, k.name, k.created_at, k.last_used_at, k.revoked_at,
              u.id AS owner_id, u.name AS owner_name, u.email AS owner_email,
              COUNT(t.id) AS task_count,
              SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_tasks,
              SUM(CASE WHEN t.status = 'failed' THEN 1 ELSE 0 END) AS failed_tasks,
              COALESCE(SUM(t.file_size), 0) AS storage_bytes,
              MAX(t.created_at) AS last_task_at
       FROM api_keys k
       JOIN user u ON u.id = k.user_id
       LEFT JOIN tasks t ON t.api_key_id = k.id
       GROUP BY k.id
       ORDER BY k.created_at DESC`,
    )
    .all();
  c.header("Cache-Control", "private, no-store");
  return c.json({ keys, total: keys.length });
});

adminApp.delete("/api/admin/api-keys/:id", (c) => {
  if (!revokeApiKeyAdmin(c.req.param("id"))) {
    return c.json({ error: "Active API key not found" }, 404);
  }
  return c.json({ message: "Revoked" });
});
