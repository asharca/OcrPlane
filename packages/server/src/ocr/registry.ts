import type { ParseResult } from "../mineru.ts";
import type { OcrInput, OcrParseOptions, OcrProvider } from "./types.ts";

export class DuplicateOcrProviderError extends Error {
  constructor(id: string) {
    super(`OCR provider "${id}" is already registered`);
    this.name = "DuplicateOcrProviderError";
  }
}

export class UnknownOcrProviderError extends Error {
  constructor(id: string, availableIds: string[]) {
    const suffix =
      availableIds.length > 0 ? ` Available providers: ${availableIds.join(", ")}` : "";
    super(`Unknown OCR provider "${id}".${suffix}`);
    this.name = "UnknownOcrProviderError";
  }
}

export class OcrProviderRegistry {
  readonly #providers = new Map<string, OcrProvider>();

  constructor(providers: Iterable<OcrProvider> = []) {
    for (const provider of providers) this.register(provider);
  }

  register(provider: OcrProvider): this {
    const id = provider.id.trim();
    if (!id) throw new TypeError("OCR provider id must not be empty");
    if (id !== provider.id)
      throw new TypeError("OCR provider id must not contain outer whitespace");
    if (this.#providers.has(id)) throw new DuplicateOcrProviderError(id);
    this.#providers.set(id, provider);
    return this;
  }

  has(id: string): boolean {
    return this.#providers.has(id);
  }

  get(id: string): OcrProvider {
    const provider = this.#providers.get(id);
    if (!provider) throw new UnknownOcrProviderError(id, this.ids());
    return provider;
  }

  list(): OcrProvider[] {
    return [...this.#providers.values()];
  }

  ids(): string[] {
    return [...this.#providers.keys()];
  }

  parse(providerId: string, input: OcrInput, options?: OcrParseOptions): Promise<ParseResult> {
    return this.get(providerId).parse(input, options);
  }
}
