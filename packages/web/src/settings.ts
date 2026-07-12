export const BACKENDS = [
  { value: "hybrid-auto-engine", label: "Hybrid Auto (新一代多语言高精度)" },
  { value: "hybrid-http-client", label: "Hybrid HTTP (远程高精度)" },
  { value: "pipeline", label: "Pipeline (通用多语言)" },
  { value: "vlm-auto-engine", label: "VLM Auto (中英高精度)" },
  { value: "vlm-http-client", label: "VLM HTTP (远程中英高精度)" },
] as const;

export const LANGS = [
  { value: "ch", label: "中文/英文" },
  { value: "en", label: "English" },
  { value: "japan", label: "日本語" },
  { value: "korean", label: "한국어" },
  { value: "latin", label: "Latin languages" },
  { value: "arabic", label: "Arabic" },
  { value: "cyrillic", label: "Cyrillic" },
  { value: "devanagari", label: "Devanagari" },
] as const;

export const PARSE_METHODS = [
  { value: "auto", label: "Auto (自动)" },
  { value: "ocr", label: "OCR (强制 OCR)" },
  { value: "txt", label: "TXT (文本提取)" },
] as const;

export interface OcrSettings {
  backend: string;
  lang: string;
  parse_method: string;
  formula_enable: boolean;
  table_enable: boolean;
  mineru_url: string;
}

export interface AdminSettings extends OcrSettings {
  max_upload_mb: number;
  max_keys_per_user: number;
  registration_enabled: boolean;
}

export const DEFAULTS: OcrSettings = {
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  mineru_url: "",
};

export const ADMIN_DEFAULTS: AdminSettings = {
  ...DEFAULTS,
  max_upload_mb: 50,
  max_keys_per_user: 5,
  registration_enabled: true,
};
