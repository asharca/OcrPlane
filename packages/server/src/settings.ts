import { z } from "@hono/zod-openapi";
import db, { stmt } from "./db.ts";

const HttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  }, "MineRU URL must use HTTP or HTTPS")
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }, "MineRU URL must not contain credentials");

export const SystemSettingsSchema = z
  .object({
    backend: z.enum([
      "pipeline",
      "vlm-auto-engine",
      "hybrid-auto-engine",
      "vlm-http-client",
      "hybrid-http-client",
    ]),
    lang: z.enum(["ch", "en", "japan", "korean", "latin", "arabic", "cyrillic", "devanagari"]),
    parse_method: z.enum(["auto", "ocr", "txt"]),
    formula_enable: z.boolean(),
    table_enable: z.boolean(),
    mineru_url: HttpUrlSchema,
    max_upload_mb: z.number().int().min(1).max(2_048),
    max_keys_per_user: z.number().int().min(1).max(100),
    registration_enabled: z.boolean(),
  })
  .strict();

export type SystemSettings = z.infer<typeof SystemSettingsSchema>;
export type VersionedSystemSettings = SystemSettings & { version: number };

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  mineru_url: process.env.MINERU_URL || "http://10.0.10.2:8001",
  max_upload_mb: 100,
  max_keys_per_user: 5,
  registration_enabled: true,
};

interface SettingsRow {
  settings: string;
  version: number;
}

stmt.insertSystemSettings.run(JSON.stringify(DEFAULT_SYSTEM_SETTINGS));

export function getSystemSettings(): VersionedSystemSettings {
  const row = stmt.getSystemSettings.get() as SettingsRow | undefined;
  if (!row) throw new Error("System settings have not been initialized");

  let value: unknown;
  try {
    value = JSON.parse(row.settings);
  } catch {
    throw new Error("Stored system settings are not valid JSON");
  }

  const parsed = SystemSettingsSchema.safeParse(value);
  if (!parsed.success) throw new Error("Stored system settings are invalid");
  return { ...parsed.data, version: row.version };
}

export function updateSystemSettings(
  settings: SystemSettings,
  updatedBy: string,
): VersionedSystemSettings {
  const parsed = SystemSettingsSchema.parse(settings);
  return db.transaction(() => {
    stmt.updateSystemSettings.run({
      $settings: JSON.stringify(parsed),
      $updated_by: updatedBy,
    });
    return getSystemSettings();
  })();
}
