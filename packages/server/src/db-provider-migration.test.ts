import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function bootDatabase(dbPath: string): Promise<{
  settings: Record<string, unknown>;
  task: Record<string, unknown>;
  migrationCount: number;
}> {
  const dbModule = new URL("./db.ts", import.meta.url).href;
  const settingsModule = new URL("./settings.ts", import.meta.url).href;
  const script = `
    const dbModule = await import(${JSON.stringify(dbModule)});
    const settingsModule = await import(${JSON.stringify(settingsModule)});
    const task = dbModule.default.prepare("SELECT status, result_md, backend, ocr_provider, ocr_model, config_fingerprint, start_page_id, end_page_id FROM tasks WHERE id = 'legacy-task'").get();
    const migrationCount = dbModule.default.prepare("SELECT COUNT(*) AS count FROM migrations").get().count;
    console.log(JSON.stringify({ settings: settingsModule.getSystemSettings(), task, migrationCount }));
  `;
  const child = Bun.spawn([process.execPath, "-e", script], {
    cwd: import.meta.dir,
    env: { ...process.env, DB_PATH: dbPath },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (exitCode !== 0) throw new Error(`Migration subprocess failed: ${stderr}`);
  return JSON.parse(stdout.trim()) as {
    settings: Record<string, unknown>;
    task: Record<string, unknown>;
    migrationCount: number;
  };
}

describe("OCR provider database migration", () => {
  it("upgrades a real legacy database, preserves results, and remains idempotent", async () => {
    const root = await mkdtemp(join(tmpdir(), "ocrplane-provider-migration-"));
    temporaryRoots.push(root);
    const dbPath = join(root, "legacy.db");
    const legacyDb = new Database(dbPath, { create: true });
    legacyDb.exec(`
      CREATE TABLE tasks (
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
        file_hash TEXT,
        progress TEXT,
        user_id TEXT,
        config_version INTEGER NOT NULL DEFAULT 1,
        api_key_id TEXT
      );
      CREATE TABLE system_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        settings TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_by TEXT
      );
    `);
    legacyDb
      .prepare(
        `INSERT INTO tasks (
           id, filename, original_name, status, source, backend, lang, result_md,
           content_list, pages, file_size, file_hash, config_version
         ) VALUES (?, ?, ?, 'completed', 'web', 'pipeline', 'ch', ?, '[]', '[]', 12, ?, 7)`,
      )
      .run("legacy-task", "legacy.pdf", "legacy.pdf", "# Preserved", "legacy-hash");
    legacyDb.prepare("INSERT INTO system_settings (id, settings, version) VALUES (1, ?, 7)").run(
      JSON.stringify({
        backend: "pipeline",
        lang: "ch",
        parse_method: "auto",
        formula_enable: true,
        table_enable: true,
        mineru_url: "http://127.0.0.1:8001",
        max_upload_mb: 100,
        max_keys_per_user: 5,
        registration_enabled: true,
      }),
    );
    legacyDb.close();

    const firstBoot = await bootDatabase(dbPath);
    expect(firstBoot.settings).toMatchObject({
      version: 7,
      ocr_provider: "mineru",
      unlimited_ocr_url: "http://127.0.0.1:8000/v1",
      unlimited_ocr_model: "baidu/Unlimited-OCR",
    });
    expect(firstBoot.task).toEqual({
      status: "completed",
      result_md: "# Preserved",
      backend: "pipeline",
      ocr_provider: "mineru",
      ocr_model: "pipeline",
      config_fingerprint: null,
      start_page_id: null,
      end_page_id: null,
    });

    const secondBoot = await bootDatabase(dbPath);
    expect(secondBoot).toEqual(firstBoot);

    const migratedDb = new Database(dbPath);
    expect(migratedDb.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    const taskColumns = migratedDb.prepare("PRAGMA table_info(tasks)").all() as Array<{
      name: string;
    }>;
    expect(taskColumns.map((column) => column.name)).toEqual(
      expect.arrayContaining(["start_page_id", "end_page_id"]),
    );
    expect(
      migratedDb
        .prepare("PRAGMA table_info(system_secrets)")
        .all()
        .map((column) => (column as { name: string }).name),
    ).toEqual(expect.arrayContaining(["name", "value", "updated_at", "updated_by"]));
    migratedDb.close();
  });
});
