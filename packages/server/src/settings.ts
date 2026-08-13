import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { z } from "@hono/zod-openapi";
import db, { stmt } from "./db.ts";

function httpUrlSchema(label: string) {
  return z
    .string()
    .trim()
    .url()
    .refine((value) => {
      const protocol = new URL(value).protocol;
      return protocol === "http:" || protocol === "https:";
    }, `${label} must use HTTP or HTTPS`)
    .refine((value) => {
      const url = new URL(value);
      return !url.username && !url.password;
    }, `${label} must not contain credentials`);
}

const HttpUrlSchema = httpUrlSchema("MineRU URL");
const ModelServerUrlSchema = httpUrlSchema("Model server URL").nullable().default(null);
const UnlimitedOcrUrlSchema = httpUrlSchema("Unlimited-OCR URL");

export const OcrProviderSchema = z.enum(["mineru", "unlimited-ocr-vllm"]);

export const MINERU_BACKENDS = [
  "pipeline",
  "vlm-auto-engine",
  "hybrid-auto-engine",
  "vlm-http-client",
  "hybrid-http-client",
] as const;

export const MineRuBackendSchema = z.enum(MINERU_BACKENDS);
export const OcrModelSchema = z.string().trim().min(1).max(256);

export const OcrRequestSelectionSchema = z
  .object({
    ocr_provider: OcrProviderSchema.optional(),
    ocr_model: OcrModelSchema.optional(),
  })
  .strict();

export type OcrRequestSelection = z.infer<typeof OcrRequestSelectionSchema>;

export const SystemSettingsSchema = z
  .object({
    // Defaults keep settings rows written by pre-provider versions readable.
    // Existing installations therefore continue to use MineRU until an
    // administrator explicitly opts into another provider.
    ocr_provider: OcrProviderSchema.default("mineru"),
    backend: MineRuBackendSchema,
    lang: z.enum([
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
    ]),
    parse_method: z.enum(["auto", "ocr", "txt"]),
    formula_enable: z.boolean(),
    table_enable: z.boolean(),
    image_analysis: z.boolean().default(true),
    server_url: ModelServerUrlSchema,
    mineru_url: HttpUrlSchema,
    unlimited_ocr_url: UnlimitedOcrUrlSchema.default(
      process.env.UNLIMITED_OCR_URL || "http://127.0.0.1:8000/v1",
    ),
    unlimited_ocr_model: OcrModelSchema.default(
      process.env.UNLIMITED_OCR_MODEL || "baidu/Unlimited-OCR",
    ),
    max_upload_mb: z.number().int().min(1).max(2_048),
    max_keys_per_user: z.number().int().min(1).max(100),
    registration_enabled: z.boolean(),
  })
  .strict();

export type SystemSettings = z.infer<typeof SystemSettingsSchema>;
export type VersionedSystemSettings = SystemSettings & { version: number };

const UNLIMITED_OCR_API_KEY_SECRET = "unlimited_ocr_api_key";
const SECRET_ENVELOPE_VERSION = "v1";
const SECRET_ENCRYPTION_KEY = Buffer.from(
  hkdfSync(
    "sha256",
    process.env.BETTER_AUTH_SECRET || "test-secret-change-me-in-production",
    "ocrplane-system-secrets",
    UNLIMITED_OCR_API_KEY_SECRET,
    32,
  ),
);

interface SecretRow {
  value: string;
}

export interface SystemSecretUpdate {
  unlimitedOcrApiKey?: string;
  clearUnlimitedOcrApiKey?: boolean;
}

export class UnlimitedOcrApiKeyDecryptionError extends Error {
  constructor() {
    super("Stored Unlimited-OCR API key cannot be decrypted; save it again in Admin Settings");
    this.name = "UnlimitedOcrApiKeyDecryptionError";
  }
}

export interface PageRange {
  start_page_id?: number;
  end_page_id?: number;
}

export function ocrModelFor(settings: SystemSettings): string {
  return settings.ocr_provider === "mineru" ? settings.backend : settings.unlimited_ocr_model;
}

/**
 * Apply a request-scoped provider/model selection while retaining every
 * administrator-controlled setting, including both provider endpoints. The
 * caller cannot supply a URL or credential through this interface.
 */
export function withOcrSelection<T extends SystemSettings>(
  settings: T,
  selection: { ocr_provider?: unknown; ocr_model?: unknown } = {},
): T {
  const parsed = OcrRequestSelectionSchema.parse(selection);
  const provider = parsed.ocr_provider ?? settings.ocr_provider;

  if (provider === "mineru") {
    const backend =
      parsed.ocr_model === undefined
        ? settings.backend
        : MineRuBackendSchema.parse(parsed.ocr_model);
    return { ...settings, ocr_provider: provider, backend };
  }

  const model = OcrModelSchema.parse(parsed.ocr_model ?? settings.unlimited_ocr_model);
  return { ...settings, ocr_provider: provider, unlimited_ocr_model: model };
}

/**
 * Stable cache identity for recognition-only settings. Access policy and
 * upload limits are deliberately excluded so unrelated admin changes do not
 * invalidate OCR results.
 */
export function recognitionFingerprint(
  settings: SystemSettings,
  pageRange: PageRange = {},
): string {
  const providerConfig =
    settings.ocr_provider === "mineru"
      ? {
          provider: settings.ocr_provider,
          endpoint: settings.mineru_url.replace(/\/+$/, ""),
          model: settings.backend,
          lang: settings.lang,
          parse_method: settings.parse_method,
          formula_enable: settings.formula_enable,
          table_enable: settings.table_enable,
          image_analysis: settings.image_analysis,
          server_url: settings.backend.endsWith("-http-client")
            ? (settings.server_url?.replace(/\/+$/, "") ?? null)
            : null,
        }
      : {
          provider: settings.ocr_provider,
          endpoint: settings.unlimited_ocr_url.replace(/\/+$/, ""),
          model: settings.unlimited_ocr_model,
          // Bump when the required prompt, decoding recipe, or result
          // normalization changes in a cache-incompatible way.
          adapter_version: 1,
        };

  const payload = JSON.stringify({
    ...providerConfig,
    start_page_id: pageRange.start_page_id ?? null,
    end_page_id: pageRange.end_page_id ?? null,
  });
  return new Bun.CryptoHasher("sha256").update(payload).digest("hex");
}

export const DEFAULT_SYSTEM_SETTINGS: SystemSettings = {
  ocr_provider: "mineru",
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  image_analysis: true,
  server_url: null,
  mineru_url: process.env.MINERU_URL || "http://10.0.10.2:8001",
  unlimited_ocr_url: process.env.UNLIMITED_OCR_URL || "http://127.0.0.1:8000/v1",
  unlimited_ocr_model: process.env.UNLIMITED_OCR_MODEL || "baidu/Unlimited-OCR",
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

/** The database value takes precedence; the environment variable remains a legacy fallback. */
export function getUnlimitedOcrApiKey(): string | undefined {
  const row = stmt.getSystemSecret.get(UNLIMITED_OCR_API_KEY_SECRET) as SecretRow | undefined;
  if (row) return decryptSystemSecret(row.value);
  return process.env.UNLIMITED_OCR_API_KEY?.trim() || undefined;
}

export function isUnlimitedOcrApiKeyConfigured(): boolean {
  try {
    return Boolean(getUnlimitedOcrApiKey());
  } catch (error) {
    if (error instanceof UnlimitedOcrApiKeyDecryptionError) return false;
    throw error;
  }
}

export function updateSystemSettings(
  settings: SystemSettings,
  updatedBy: string,
  secretUpdate: SystemSecretUpdate = {},
): VersionedSystemSettings {
  const parsed = SystemSettingsSchema.parse(settings);
  const apiKey = secretUpdate.unlimitedOcrApiKey?.trim();
  if (apiKey && secretUpdate.clearUnlimitedOcrApiKey) {
    throw new Error("Cannot set and clear the Unlimited-OCR API key together");
  }
  return db.transaction(() => {
    const { version: _version, ...current } = getSystemSettings();
    if (JSON.stringify(parsed) !== JSON.stringify(current)) {
      stmt.updateSystemSettings.run({
        $settings: JSON.stringify(parsed),
        $updated_by: updatedBy,
      });
    }
    if (secretUpdate.clearUnlimitedOcrApiKey) {
      stmt.deleteSystemSecret.run(UNLIMITED_OCR_API_KEY_SECRET);
    } else if (apiKey) {
      stmt.upsertSystemSecret.run({
        $name: UNLIMITED_OCR_API_KEY_SECRET,
        $value: encryptSystemSecret(apiKey),
        $updated_by: updatedBy,
      });
    }
    return getSystemSettings();
  })();
}

function encryptSystemSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", SECRET_ENCRYPTION_KEY, iv);
  cipher.setAAD(Buffer.from(UNLIMITED_OCR_API_KEY_SECRET));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [
    SECRET_ENVELOPE_VERSION,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

function decryptSystemSecret(envelope: string): string {
  try {
    const [version, encodedIv, encodedTag, encodedValue, ...extra] = envelope.split(".");
    if (
      version !== SECRET_ENVELOPE_VERSION ||
      !encodedIv ||
      !encodedTag ||
      encodedValue === undefined ||
      extra.length > 0
    ) {
      throw new Error("Invalid secret envelope");
    }
    const iv = Buffer.from(encodedIv, "base64url");
    const tag = Buffer.from(encodedTag, "base64url");
    if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid secret envelope");
    const decipher = createDecipheriv("aes-256-gcm", SECRET_ENCRYPTION_KEY, iv);
    decipher.setAAD(Buffer.from(UNLIMITED_OCR_API_KEY_SECRET));
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(encodedValue, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new UnlimitedOcrApiKeyDecryptionError();
  }
}
