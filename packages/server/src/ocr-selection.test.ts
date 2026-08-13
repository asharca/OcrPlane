import { describe, expect, it } from "bun:test";
import { DEFAULT_SYSTEM_SETTINGS, recognitionFingerprint, withOcrSelection } from "./settings.ts";

describe("request-scoped OCR selection", () => {
  it("uses configured defaults when the request omits a selection", () => {
    expect(withOcrSelection(DEFAULT_SYSTEM_SETTINGS)).toEqual(DEFAULT_SYSTEM_SETTINGS);
  });

  it("selects MineRU only through its known backend enum", () => {
    const selected = withOcrSelection(
      {
        ...DEFAULT_SYSTEM_SETTINGS,
        ocr_provider: "unlimited-ocr-vllm",
        mineru_url: "http://configured-mineru.internal",
      },
      { ocr_provider: "mineru", ocr_model: "pipeline" },
    );
    expect(selected).toMatchObject({
      ocr_provider: "mineru",
      backend: "pipeline",
      mineru_url: "http://configured-mineru.internal",
    });
    expect(() =>
      withOcrSelection(DEFAULT_SYSTEM_SETTINGS, {
        ocr_provider: "mineru",
        ocr_model: "http://attacker.example/ocr",
      }),
    ).toThrow();
  });

  it("allows a bounded custom Unlimited model without accepting other configuration", () => {
    const configured = {
      ...DEFAULT_SYSTEM_SETTINGS,
      unlimited_ocr_url: "http://configured-vllm.internal/v1",
    };
    const selected = withOcrSelection(configured, {
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "  compatible/custom-model  ",
    });
    expect(selected).toMatchObject({
      ocr_provider: "unlimited-ocr-vllm",
      unlimited_ocr_model: "compatible/custom-model",
      unlimited_ocr_url: "http://configured-vllm.internal/v1",
    });
    expect(() =>
      withOcrSelection(configured, {
        ocr_provider: "unlimited-ocr-vllm",
        ocr_model: "x".repeat(257),
      }),
    ).toThrow();
  });

  it("separates cache fingerprints by effective provider and model", () => {
    const first = withOcrSelection(DEFAULT_SYSTEM_SETTINGS, {
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "model-a",
    });
    const second = withOcrSelection(DEFAULT_SYSTEM_SETTINGS, {
      ocr_provider: "unlimited-ocr-vllm",
      ocr_model: "model-b",
    });
    expect(recognitionFingerprint(first)).not.toBe(recognitionFingerprint(second));
    expect(recognitionFingerprint(first)).not.toBe(recognitionFingerprint(DEFAULT_SYSTEM_SETTINGS));
  });
});
