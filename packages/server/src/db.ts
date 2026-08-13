import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.DB_PATH || "./data/ocr.db";
mkdirSync(dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH, { create: true });
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    source TEXT NOT NULL DEFAULT 'web',
    backend TEXT NOT NULL DEFAULT 'hybrid-auto-engine',
    lang TEXT NOT NULL DEFAULT 'ch',
    result_md TEXT,
    content_list TEXT,
    pages TEXT,
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    file_size INTEGER NOT NULL DEFAULT 0,
    user_id TEXT,
    api_key_id TEXT,
    ocr_provider TEXT NOT NULL DEFAULT 'mineru',
    ocr_model TEXT,
    start_page_id INTEGER,
    end_page_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_tasks_source ON tasks(source);

  CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    key_prefix TEXT NOT NULL,
    name TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_used_at TEXT,
    revoked_at TEXT,
    FOREIGN KEY (user_id) REFERENCES user(id)
  );
  CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_api_keys_hash_unique ON api_keys(key_hash);
`);

// ---- Migration system ----

db.exec(`CREATE TABLE IF NOT EXISTS migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);

function runMigration(name: string, sql: string): void {
  const exists = db.prepare("SELECT 1 FROM migrations WHERE name = ?").get(name);
  if (exists) return;
  try {
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO migrations (name) VALUES (?)").run(name);
    })();
  } catch (e) {
    // ALTER TABLE ADD COLUMN is idempotent: if the column already exists in the
    // CREATE TABLE schema, record the migration as done and continue.
    if (e instanceof Error && e.message.includes("duplicate column name")) {
      db.prepare("INSERT OR IGNORE INTO migrations (name) VALUES (?)").run(name);
      return;
    }
    throw e;
  }
}

runMigration("add_content_list", "ALTER TABLE tasks ADD COLUMN content_list TEXT");
runMigration("add_pages", "ALTER TABLE tasks ADD COLUMN pages TEXT");
runMigration("add_file_hash", "ALTER TABLE tasks ADD COLUMN file_hash TEXT");
runMigration("add_progress", "ALTER TABLE tasks ADD COLUMN progress TEXT");
runMigration("add_user_id", "ALTER TABLE tasks ADD COLUMN user_id TEXT");
runMigration("idx_file_hash", "CREATE INDEX IF NOT EXISTS idx_tasks_file_hash ON tasks(file_hash)");
runMigration("idx_user_id", "CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id)");
runMigration(
  "idx_user_created",
  "CREATE INDEX IF NOT EXISTS idx_tasks_user_created ON tasks(user_id, created_at DESC)",
);

runMigration(
  "fts5_tasks",
  `CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
     task_id UNINDEXED,
     original_name,
     result_md,
     tokenize = 'unicode61'
   )`,
);
runMigration(
  "fts5_populate",
  `INSERT INTO tasks_fts(task_id, original_name, result_md)
   SELECT id, original_name, result_md FROM tasks`,
);
runMigration(
  "fts5_trigger_insert",
  `CREATE TRIGGER IF NOT EXISTS tasks_fts_ai AFTER INSERT ON tasks BEGIN
     INSERT INTO tasks_fts(task_id, original_name, result_md)
       VALUES (new.id, new.original_name, new.result_md);
   END`,
);
runMigration(
  "fts5_trigger_update",
  `CREATE TRIGGER IF NOT EXISTS tasks_fts_au AFTER UPDATE OF original_name, result_md ON tasks BEGIN
     DELETE FROM tasks_fts WHERE task_id = old.id;
     INSERT INTO tasks_fts(task_id, original_name, result_md)
       VALUES (new.id, new.original_name, new.result_md);
   END`,
);
runMigration(
  "fts5_trigger_delete",
  `CREATE TRIGGER IF NOT EXISTS tasks_fts_ad AFTER DELETE ON tasks BEGIN
     DELETE FROM tasks_fts WHERE task_id = old.id;
   END`,
);

runMigration(
  "user_settings",
  `CREATE TABLE IF NOT EXISTS user_settings (
     user_id    TEXT PRIMARY KEY,
     settings   TEXT NOT NULL,
     updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,
);

runMigration(
  "system_settings",
  `CREATE TABLE IF NOT EXISTS system_settings (
     id         INTEGER PRIMARY KEY CHECK (id = 1),
     settings   TEXT NOT NULL,
     version    INTEGER NOT NULL DEFAULT 1,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_by TEXT
   )`,
);
runMigration(
  "system_secrets",
  `CREATE TABLE IF NOT EXISTS system_secrets (
     name       TEXT PRIMARY KEY,
     value      TEXT NOT NULL,
     updated_at TEXT NOT NULL DEFAULT (datetime('now')),
     updated_by TEXT
   )`,
);
runMigration(
  "add_config_version",
  "ALTER TABLE tasks ADD COLUMN config_version INTEGER NOT NULL DEFAULT 1",
);
runMigration(
  "idx_user_hash_config",
  `CREATE INDEX IF NOT EXISTS idx_tasks_user_hash_config
   ON tasks(user_id, file_hash, config_version, created_at DESC)`,
);
runMigration("add_api_key_id", "ALTER TABLE tasks ADD COLUMN api_key_id TEXT");
runMigration(
  "add_ocr_provider",
  "ALTER TABLE tasks ADD COLUMN ocr_provider TEXT NOT NULL DEFAULT 'mineru'",
);
runMigration("add_ocr_model", "ALTER TABLE tasks ADD COLUMN ocr_model TEXT");
runMigration("add_config_fingerprint", "ALTER TABLE tasks ADD COLUMN config_fingerprint TEXT");
runMigration("add_start_page_id", "ALTER TABLE tasks ADD COLUMN start_page_id INTEGER");
runMigration("add_end_page_id", "ALTER TABLE tasks ADD COLUMN end_page_id INTEGER");
runMigration(
  "backfill_ocr_model",
  "UPDATE tasks SET ocr_model = backend WHERE ocr_model IS NULL OR ocr_model = ''",
);
// Keep the backfill self-healing if an installation temporarily rolls back to
// a pre-provider build and creates more legacy MineRU rows before upgrading
// again. The named migration itself has already been recorded in that case.
db.exec(
  "UPDATE tasks SET ocr_model = backend WHERE ocr_provider = 'mineru' AND (ocr_model IS NULL OR ocr_model = '')",
);
runMigration(
  "idx_user_hash_fingerprint",
  `CREATE INDEX IF NOT EXISTS idx_tasks_user_hash_fingerprint
   ON tasks(user_id, file_hash, config_fingerprint, created_at DESC)`,
);
runMigration(
  "idx_api_key_created",
  "CREATE INDEX IF NOT EXISTS idx_tasks_api_key_created ON tasks(api_key_id, created_at DESC)",
);
runMigration(
  "idx_api_keys_user_created",
  "CREATE INDEX IF NOT EXISTS idx_api_keys_user_created ON api_keys(user_id, created_at DESC)",
);

export interface ContentBlock {
  type: string;
  bbox?: [number, number, number, number];
  text?: string;
  text_level?: number;
  text_format?: string;
  sub_type?: string;
  content?: string;
  page_idx?: number;
  img_path?: string;
  img_url?: string;
  table_body?: string;
  list_items?: string[];
  image_caption?: string[];
  image_footnote?: string[];
  table_caption?: string[];
  table_footnote?: string[];
  chart_caption?: string[];
  chart_footnote?: string[];
  code_body?: string;
  code_caption?: string[];
  code_footnote?: string[];
  anchor?: string;
}

export interface OcrTask {
  id: string;
  filename: string;
  original_name: string;
  status: "pending" | "processing" | "completed" | "failed";
  source: "web" | "api";
  backend: string;
  lang: string;
  result_md: string | null;
  content_list: string | null;
  pages: string | null;
  progress: string | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
  file_size: number;
  file_hash: string | null;
  user_id: string | null;
  api_key_id: string | null;
  ocr_provider: string;
  ocr_model: string | null;
  config_fingerprint: string | null;
  start_page_id: number | null;
  end_page_id: number | null;
  config_version: number;
  owner_email?: string | null;
  api_key_name?: string | null;
  api_key_prefix?: string | null;
  api_key_revoked_at?: string | null;
}

export const stmt = {
  insert: db.prepare(
    `INSERT INTO tasks (id, filename, original_name, status, source, backend, lang, file_size, file_hash, user_id, api_key_id, ocr_provider, ocr_model, config_fingerprint, start_page_id, end_page_id, config_version)
     VALUES ($id, $filename, $original_name, $status, $source, $backend, $lang, $file_size, $file_hash, $user_id, $api_key_id, $ocr_provider, $ocr_model, $config_fingerprint, $start_page_id, $end_page_id, $config_version)`,
  ),
  insertCached: db.prepare(
    `INSERT INTO tasks (id, filename, original_name, status, source, backend, lang, file_size, file_hash, result_md, content_list, pages, completed_at, user_id, api_key_id, ocr_provider, ocr_model, config_fingerprint, start_page_id, end_page_id, config_version)
     VALUES ($id, $filename, $original_name, 'completed', $source, $backend, $lang, $file_size, $file_hash, $result_md, $content_list, $pages, datetime('now'), $user_id, $api_key_id, $ocr_provider, $ocr_model, $config_fingerprint, $start_page_id, $end_page_id, $config_version)`,
  ),
  findByHash: db.prepare(
    `SELECT * FROM tasks
     WHERE user_id = ?1 AND file_hash = ?2 AND config_fingerprint = ?3
       AND status = 'completed'
     ORDER BY created_at DESC LIMIT 1`,
  ),
  setResult: db.prepare(
    `UPDATE tasks SET status='completed', result_md=$result_md, content_list=$content_list, pages=$pages, error=NULL, completed_at=datetime('now') WHERE id=$id`,
  ),
  updateContent: db.prepare(
    `UPDATE tasks SET result_md=$result_md, content_list=$content_list WHERE id=$id AND user_id = $user_id`,
  ),
  updateContentAdmin: db.prepare(
    `UPDATE tasks SET result_md=$result_md, content_list=$content_list WHERE id=$id`,
  ),
  setError: db.prepare(
    `UPDATE tasks SET status='failed', error=$error, completed_at=datetime('now') WHERE id=$id`,
  ),
  setProgress: db.prepare(`UPDATE tasks SET progress=$progress WHERE id=$id`),
  setStatus: db.prepare(`UPDATE tasks SET status=$status WHERE id=$id`),
  setConfig: db.prepare(
    `UPDATE tasks
     SET backend=$backend, lang=$lang, ocr_provider=$ocr_provider, ocr_model=$ocr_model,
         config_fingerprint=$config_fingerprint, start_page_id=$start_page_id,
         end_page_id=$end_page_id, config_version=$config_version
     WHERE id=$id`,
  ),
  restoreCompletedAfterReprocessFailure: db.prepare(
    `UPDATE tasks
     SET status='completed', backend=$backend, lang=$lang, ocr_provider=$ocr_provider,
         ocr_model=$ocr_model, config_fingerprint=$config_fingerprint,
         start_page_id=$start_page_id, end_page_id=$end_page_id,
         config_version=$config_version, error=$error, completed_at=$completed_at
     WHERE id=$id`,
  ),
  getById: db.prepare(
    `SELECT tasks.*, api_keys.name AS api_key_name, api_keys.key_prefix AS api_key_prefix,
            api_keys.revoked_at AS api_key_revoked_at
     FROM tasks LEFT JOIN api_keys ON api_keys.id = tasks.api_key_id
     WHERE tasks.id = ?1 AND tasks.user_id = ?2`,
  ),
  getByIdAndKey: db.prepare(
    `SELECT tasks.*, api_keys.name AS api_key_name, api_keys.key_prefix AS api_key_prefix,
            api_keys.revoked_at AS api_key_revoked_at
     FROM tasks LEFT JOIN api_keys ON api_keys.id = tasks.api_key_id
     WHERE tasks.id = ?1 AND tasks.user_id = ?2 AND tasks.api_key_id = ?3`,
  ),
  getByIdAdmin: {
    get: (id: string) =>
      db
        .prepare(
          `SELECT tasks.*, user.email AS owner_email,
                  api_keys.name AS api_key_name, api_keys.key_prefix AS api_key_prefix,
                  api_keys.revoked_at AS api_key_revoked_at
           FROM tasks
           LEFT JOIN user ON user.id = tasks.user_id
           LEFT JOIN api_keys ON api_keys.id = tasks.api_key_id
           WHERE tasks.id = ?1`,
        )
        .get(id),
  },
  deleteById: db.prepare(`DELETE FROM tasks WHERE id=?1 AND user_id = ?2`),
  deleteByIdAdmin: db.prepare(`DELETE FROM tasks WHERE id=?1`),
  deleteByIds: (ids: string[], userId: string) => {
    const placeholders = ids.map((_, i) => `?${i + 2}`).join(",");
    return db
      .prepare(`DELETE FROM tasks WHERE id IN (${placeholders}) AND user_id = ?1`)
      .run(userId, ...ids);
  },
  deleteByIdsAdmin: (ids: string[]) => {
    const placeholders = ids.map((_, i) => `?${i + 1}`).join(",");
    return db.prepare(`DELETE FROM tasks WHERE id IN (${placeholders})`).run(...ids);
  },
  getSettings: db.prepare(`SELECT settings FROM user_settings WHERE user_id = ?1`),
  upsertSettings: db.prepare(
    `INSERT INTO user_settings (user_id, settings, updated_at)
     VALUES ($user_id, $settings, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET settings = $settings, updated_at = datetime('now')`,
  ),
  getSystemSettings: db.prepare(
    `SELECT settings, version, updated_at, updated_by FROM system_settings WHERE id = 1`,
  ),
  insertSystemSettings: db.prepare(
    `INSERT OR IGNORE INTO system_settings (id, settings, version) VALUES (1, ?1, 1)`,
  ),
  updateSystemSettings: db.prepare(
    `UPDATE system_settings
     SET settings = $settings, version = version + 1, updated_at = datetime('now'), updated_by = $updated_by
     WHERE id = 1`,
  ),
  getSystemSecret: db.prepare(`SELECT value FROM system_secrets WHERE name = ?1`),
  upsertSystemSecret: db.prepare(
    `INSERT INTO system_secrets (name, value, updated_at, updated_by)
     VALUES ($name, $value, datetime('now'), $updated_by)
     ON CONFLICT(name) DO UPDATE SET
       value = $value, updated_at = datetime('now'), updated_by = $updated_by`,
  ),
  deleteSystemSecret: db.prepare(`DELETE FROM system_secrets WHERE name = ?1`),
};

export default db;
