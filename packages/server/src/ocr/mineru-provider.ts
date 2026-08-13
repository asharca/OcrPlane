import { type ParseOptions, type ParseResult, parseFile } from "../mineru.ts";
import type { OcrInput, OcrParseOptions, OcrProvider, OcrProviderCapabilities } from "./types.ts";

export interface MineRuProviderConfig {
  mineruUrl?: string;
  defaults?: Omit<ParseOptions, "mineru_url" | "onProgress">;
}

export type MineRuParseFile = (
  filePath: string,
  originalName: string,
  options?: ParseOptions,
) => Promise<ParseResult>;

export class MineRuProvider implements OcrProvider {
  readonly id = "mineru";
  readonly displayName = "MineRU";
  readonly capabilities: OcrProviderCapabilities = Object.freeze({
    inputKinds: Object.freeze(["image", "pdf", "office"] as const),
    markdown: true,
    contentBlocks: true,
    boundingBoxes: true,
    tables: true,
    formulas: true,
    pageRange: true,
  });

  readonly #config: MineRuProviderConfig;
  readonly #parseFile: MineRuParseFile;

  constructor(config: MineRuProviderConfig = {}, parseFileImpl: MineRuParseFile = parseFile) {
    this.#config = config;
    this.#parseFile = parseFileImpl;
  }

  parse(input: OcrInput, options: OcrParseOptions = {}): Promise<ParseResult> {
    // MineRU does not currently expose cancellation through parseFile. Keep the
    // provider-neutral signal out of its options until that API supports it.
    const { signal: _signal, ...parseOptions } = options;
    return this.#parseFile(input.filePath, input.originalName, {
      ...this.#config.defaults,
      ...parseOptions,
      ...(this.#config.mineruUrl ? { mineru_url: this.#config.mineruUrl } : {}),
    });
  }
}
