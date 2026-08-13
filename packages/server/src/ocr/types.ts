import type { ParseResult } from "../mineru.ts";

export type OcrInputKind = "image" | "pdf" | "office";

export interface OcrInput {
  filePath: string;
  originalName: string;
  mimeType?: string;
}

export interface OcrProgress {
  state: string;
  message?: string;
}

/**
 * Provider-neutral parse options. The snake_case names intentionally match the
 * existing MineRU API so callers can migrate without translating every field.
 */
export interface OcrParseOptions {
  backend?: string;
  lang_list?: string[];
  parse_method?: string;
  formula_enable?: boolean;
  table_enable?: boolean;
  /** Zero-based, inclusive page index. */
  start_page_id?: number;
  /** Zero-based, inclusive page index. */
  end_page_id?: number;
  signal?: AbortSignal;
  onProgress?: (progress: OcrProgress) => void;
}

export interface OcrProviderCapabilities {
  inputKinds: readonly OcrInputKind[];
  markdown: boolean;
  contentBlocks: boolean;
  boundingBoxes: boolean;
  tables: boolean;
  formulas: boolean;
  pageRange: boolean;
}

export interface OcrProvider {
  readonly id: string;
  readonly displayName: string;
  readonly capabilities: OcrProviderCapabilities;

  parse(input: OcrInput, options?: OcrParseOptions): Promise<ParseResult>;
}

export type OcrParseResult = ParseResult;
