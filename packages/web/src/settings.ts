export const APP_REPOSITORY = {
  name: "asharca/OcrPlane",
  url: "https://github.com/asharca/OcrPlane.git",
} as const;

export const BACKENDS = [
  {
    value: "hybrid-auto-engine",
    label: "Hybrid Auto (next-generation multilingual accuracy)",
    labelZh: "Hybrid Auto（新一代多语言高精度）",
  },
  {
    value: "hybrid-http-client",
    label: "Hybrid HTTP (remote high accuracy)",
    labelZh: "Hybrid HTTP（远程高精度）",
  },
  {
    value: "pipeline",
    label: "Pipeline (general multilingual)",
    labelZh: "Pipeline（通用多语言）",
  },
  {
    value: "vlm-auto-engine",
    label: "VLM Auto (high-accuracy Chinese and English)",
    labelZh: "VLM Auto（中英高精度）",
  },
  {
    value: "vlm-http-client",
    label: "VLM HTTP (remote high-accuracy Chinese and English)",
    labelZh: "VLM HTTP（远程中英高精度）",
  },
] as const;

export const LANGS = [
  { value: "ch", label: "Chinese / English", labelZh: "中文 / 英文" },
  {
    value: "ch_lite",
    label: "Chinese / English / Japanese (Lite)",
    labelZh: "中文 / 英文 / 日文（Lite）",
  },
  {
    value: "ch_server",
    label: "Chinese / English / Japanese (Server)",
    labelZh: "中文 / 英文 / 日文（Server）",
  },
  { value: "en", label: "English", labelZh: "英语" },
  { value: "japan", label: "Japanese", labelZh: "日语" },
  { value: "korean", label: "Korean", labelZh: "韩语" },
  { value: "chinese_cht", label: "Traditional Chinese", labelZh: "繁体中文" },
  { value: "ta", label: "Tamil", labelZh: "泰米尔语" },
  { value: "te", label: "Telugu", labelZh: "泰卢固语" },
  { value: "ka", label: "Kannada", labelZh: "卡纳达语" },
  { value: "th", label: "Thai", labelZh: "泰语" },
  { value: "el", label: "Greek", labelZh: "希腊语" },
  { value: "latin", label: "Latin languages", labelZh: "拉丁语系" },
  { value: "arabic", label: "Arabic", labelZh: "阿拉伯语" },
  { value: "east_slavic", label: "East Slavic", labelZh: "东斯拉夫语系" },
  { value: "cyrillic", label: "Cyrillic", labelZh: "西里尔语系" },
  { value: "devanagari", label: "Devanagari", labelZh: "天城文" },
] as const;

export const PARSE_METHODS = [
  { value: "auto", label: "Auto", labelZh: "自动" },
  { value: "ocr", label: "OCR (forced OCR)", labelZh: "OCR（强制 OCR）" },
  { value: "txt", label: "TXT (text extraction)", labelZh: "TXT（文本提取）" },
] as const;

export const OCR_PROVIDERS = [
  {
    value: "mineru",
    label: "MineRU",
    labelZh: "MineRU",
    sourceUrl: "https://github.com/opendatalab/MinerU",
  },
  {
    value: "unlimited-ocr-vllm",
    label: "Unlimited-OCR (OpenAI-compatible)",
    labelZh: "Unlimited-OCR（OpenAI 兼容）",
    sourceUrl: "https://github.com/baidu/Unlimited-OCR",
  },
] as const;

export function ocrSourceUrls(providerId: string, model: string) {
  return {
    provider: OCR_PROVIDERS.find((provider) => provider.value === providerId)?.sourceUrl,
    model:
      providerId === "unlimited-ocr-vllm" && model.startsWith("baidu/Unlimited-OCR")
        ? "https://huggingface.co/baidu/Unlimited-OCR"
        : undefined,
  };
}

export function localizedOptionLabel(
  option: { label: string; labelZh: string },
  locale: "en" | "zh-CN",
): string {
  return locale === "zh-CN" ? option.labelZh : option.label;
}

export type OcrProvider = (typeof OCR_PROVIDERS)[number]["value"];

export interface OcrSettings {
  backend: string;
  lang: string;
  parse_method: string;
  formula_enable: boolean;
  table_enable: boolean;
  image_analysis: boolean;
  server_url: string | null;
  mineru_url: string;
}

export interface AdminSettings extends OcrSettings {
  ocr_provider: OcrProvider;
  unlimited_ocr_url: string;
  unlimited_ocr_model: string;
  unlimited_ocr_api_key_configured: boolean;
  max_upload_mb: number;
  max_keys_per_user: number;
  registration_enabled: boolean;
}

export type AdminSettingsUpdate = Omit<AdminSettings, "unlimited_ocr_api_key_configured"> & {
  unlimited_ocr_api_key?: string;
  clear_unlimited_ocr_api_key?: boolean;
};

export const DEFAULTS: OcrSettings = {
  backend: "hybrid-auto-engine",
  lang: "ch",
  parse_method: "auto",
  formula_enable: true,
  table_enable: true,
  image_analysis: true,
  server_url: null,
  mineru_url: "",
};

export const ADMIN_DEFAULTS: AdminSettings = {
  ...DEFAULTS,
  ocr_provider: "mineru",
  unlimited_ocr_url: "http://127.0.0.1:8000/v1",
  unlimited_ocr_model: "baidu/Unlimited-OCR",
  unlimited_ocr_api_key_configured: false,
  max_upload_mb: 100,
  max_keys_per_user: 5,
  registration_enabled: true,
};
