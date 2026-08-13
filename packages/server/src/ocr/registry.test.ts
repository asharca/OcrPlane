import { describe, expect, it } from "bun:test";
import type { ParseResult } from "../mineru.ts";
import {
  DuplicateOcrProviderError,
  OcrProviderRegistry,
  UnknownOcrProviderError,
} from "./registry.ts";
import type { OcrProvider } from "./types.ts";

function stubProvider(id: string, markdown = id): OcrProvider {
  return {
    id,
    displayName: id,
    capabilities: {
      inputKinds: ["image"],
      markdown: true,
      contentBlocks: false,
      boundingBoxes: false,
      tables: false,
      formulas: false,
      pageRange: false,
    },
    async parse(): Promise<ParseResult> {
      return { markdown, contentList: [], pages: [], raw: null };
    },
  };
}

describe("OcrProviderRegistry", () => {
  it("registers, lists, resolves, and dispatches providers", async () => {
    const registry = new OcrProviderRegistry([stubProvider("mineru")]);
    registry.register(stubProvider("unlimited", "parsed locally"));

    expect(registry.ids()).toEqual(["mineru", "unlimited"]);
    expect(registry.has("unlimited")).toBe(true);
    expect(registry.get("mineru").displayName).toBe("mineru");
    expect(
      await registry.parse("unlimited", { filePath: "/tmp/input.png", originalName: "input.png" }),
    ).toMatchObject({ markdown: "parsed locally" });
  });

  it("rejects duplicate and unknown provider ids with actionable errors", () => {
    const registry = new OcrProviderRegistry([stubProvider("mineru")]);
    expect(() => registry.register(stubProvider("mineru"))).toThrow(DuplicateOcrProviderError);
    expect(() => registry.get("missing")).toThrow(UnknownOcrProviderError);
    expect(() => registry.get("missing")).toThrow("Available providers: mineru");
  });
});
