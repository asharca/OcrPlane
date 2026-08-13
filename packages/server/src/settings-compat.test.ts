import { describe, expect, it } from "bun:test";
import {
  DEFAULT_SYSTEM_SETTINGS,
  recognitionFingerprint,
  SystemSettingsSchema,
} from "./settings.ts";

describe("OCR provider settings compatibility", () => {
  it("upgrades a legacy MineRU settings object with provider defaults", () => {
    const legacy = {
      backend: "hybrid-auto-engine",
      lang: "ch",
      parse_method: "auto",
      formula_enable: true,
      table_enable: true,
      mineru_url: "http://127.0.0.1:8001",
      max_upload_mb: 100,
      max_keys_per_user: 5,
      registration_enabled: true,
    };

    expect(SystemSettingsSchema.parse(legacy)).toMatchObject({
      ...legacy,
      ocr_provider: "mineru",
      unlimited_ocr_url: "http://127.0.0.1:8000/v1",
      unlimited_ocr_model: "baidu/Unlimited-OCR",
    });
  });

  it("keeps access-policy changes out of the recognition cache identity", () => {
    const before = recognitionFingerprint(DEFAULT_SYSTEM_SETTINGS);
    const after = recognitionFingerprint({
      ...DEFAULT_SYSTEM_SETTINGS,
      registration_enabled: !DEFAULT_SYSTEM_SETTINGS.registration_enabled,
      max_keys_per_user: DEFAULT_SYSTEM_SETTINGS.max_keys_per_user + 1,
      max_upload_mb: DEFAULT_SYSTEM_SETTINGS.max_upload_mb + 1,
    });
    expect(after).toBe(before);
  });

  it("separates providers, models, and page ranges in the cache identity", () => {
    const mineRu = recognitionFingerprint(DEFAULT_SYSTEM_SETTINGS);
    const unlimited = recognitionFingerprint({
      ...DEFAULT_SYSTEM_SETTINGS,
      ocr_provider: "unlimited-ocr-vllm",
    });
    const unlimitedOtherModel = recognitionFingerprint({
      ...DEFAULT_SYSTEM_SETTINGS,
      ocr_provider: "unlimited-ocr-vllm",
      unlimited_ocr_model: "Unlimited-OCR-pinned",
    });
    const ranged = recognitionFingerprint(DEFAULT_SYSTEM_SETTINGS, {
      start_page_id: 1,
      end_page_id: 2,
    });

    expect(new Set([mineRu, unlimited, unlimitedOtherModel, ranged]).size).toBe(4);
  });
});
