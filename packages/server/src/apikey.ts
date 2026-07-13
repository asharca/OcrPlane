import type { AuthUser } from "./auth.ts";
import db from "./db.ts";

export interface ApiKey {
  id: string;
  user_id: string;
  key_hash: string;
  key_prefix: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ApiKeySummary {
  id: string;
  key_prefix: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  task_count: number;
  completed_tasks: number;
  failed_tasks: number;
  storage_bytes: number;
  last_task_at: string | null;
}

export interface ValidatedApiKey {
  user: AuthUser;
  keyId: string;
}

export class ApiKeyLimitError extends Error {
  constructor() {
    super("API key limit reached");
    this.name = "ApiKeyLimitError";
  }
}

function generateKey(): { full: string; prefix: string } {
  const random = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  const full = `mk_${random}`;
  const prefix = `${full.slice(0, 10)}...`;
  return { full, prefix };
}

function hashKey(key: string): string {
  return new Bun.CryptoHasher("sha256").update(key).digest("hex");
}

export function createApiKey(
  userId: string,
  maxActiveKeys: number,
  name?: string,
): { key: string; prefix: string } {
  const { full, prefix } = generateKey();
  const hash = hashKey(full);
  const id = crypto.randomUUID();

  db.transaction(() => {
    const row = db
      .prepare(`SELECT COUNT(*) AS total FROM api_keys WHERE user_id = ? AND revoked_at IS NULL`)
      .get(userId) as { total: number };
    if (row.total >= maxActiveKeys) throw new ApiKeyLimitError();

    db.prepare(
      `INSERT INTO api_keys (id, user_id, key_hash, key_prefix, name) VALUES (?, ?, ?, ?, ?)`,
    ).run(id, userId, hash, prefix, name ?? null);
  })();

  return { key: full, prefix };
}

export function validateApiKey(key: string): ValidatedApiKey | null {
  const hash = hashKey(key);
  const row = db
    .prepare(
      `SELECT api_keys.id AS key_id, user.*
       FROM api_keys
       JOIN user ON user.id = api_keys.user_id
       WHERE api_keys.key_hash = ?
         AND api_keys.revoked_at IS NULL
         AND COALESCE(user.banned, 0) = 0`,
    )
    .get(hash) as ({ key_id: string } & AuthUser) | undefined;

  if (!row) return null;

  // Update last_used_at
  db.prepare(`UPDATE api_keys SET last_used_at = datetime('now') WHERE key_hash = ?`).run(hash);

  const { key_id, ...user } = row;
  return { user: user as AuthUser, keyId: key_id };
}

export function revokeApiKey(keyId: string, userId: string): boolean {
  const result = db
    .prepare(
      `UPDATE api_keys SET revoked_at = datetime('now')
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    )
    .run(keyId, userId);
  return result.changes > 0;
}

export function revokeApiKeyAdmin(keyId: string): boolean {
  const result = db
    .prepare(`UPDATE api_keys SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`)
    .run(keyId);
  return result.changes > 0;
}

export function listApiKeys(
  userId: string,
  status: "active" | "revoked" | "all" = "active",
): ApiKeySummary[] {
  const statusClause =
    status === "active"
      ? "AND api_keys.revoked_at IS NULL"
      : status === "revoked"
        ? "AND api_keys.revoked_at IS NOT NULL"
        : "";
  return db
    .prepare(
      `SELECT api_keys.id, api_keys.key_prefix, api_keys.name, api_keys.created_at,
              api_keys.last_used_at, api_keys.revoked_at,
              COUNT(tasks.id) AS task_count,
              SUM(CASE WHEN tasks.status = 'completed' THEN 1 ELSE 0 END) AS completed_tasks,
              SUM(CASE WHEN tasks.status = 'failed' THEN 1 ELSE 0 END) AS failed_tasks,
              COALESCE(SUM(tasks.file_size), 0) AS storage_bytes,
              MAX(tasks.created_at) AS last_task_at
       FROM api_keys
       LEFT JOIN tasks ON tasks.api_key_id = api_keys.id
       WHERE api_keys.user_id = ?
       ${statusClause}
       GROUP BY api_keys.id
       ORDER BY api_keys.created_at DESC`,
    )
    .all(userId) as ApiKeySummary[];
}
