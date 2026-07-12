import { Hono } from "hono";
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

adminApp.get("/api/admin/users", (c) => {
  const rows = db
    .prepare(
      `SELECT user.id, user.name, user.email, user.role, user.banned,
              user.createdAt AS created_at,
              COUNT(DISTINCT CASE WHEN api_keys.revoked_at IS NULL THEN api_keys.id END) AS active_keys,
              COUNT(DISTINCT tasks.id) AS task_count,
              MAX(tasks.created_at) AS last_task_at
       FROM user
       LEFT JOIN api_keys ON api_keys.user_id = user.id
       LEFT JOIN tasks ON tasks.user_id = user.id
       GROUP BY user.id
       ORDER BY user.createdAt DESC`,
    )
    .all() as Array<{
    id: string;
    name: string;
    email: string;
    role: string | null;
    banned: boolean | number | null;
    created_at: string | number;
    active_keys: number;
    task_count: number;
    last_task_at: string | null;
  }>;

  const users = rows.map((row) => ({
    ...row,
    role: row.role || "user",
    banned: row.banned === true || row.banned === 1,
    created_at: serializeDate(row.created_at),
  }));
  return c.json({ users, total: users.length });
});
