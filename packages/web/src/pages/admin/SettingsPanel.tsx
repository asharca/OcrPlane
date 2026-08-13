import { Check, FlaskConical, RotateCcw, Save } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  type AdminSettingsTestResult,
  getAdminSettings,
  testAdminSettings,
  updateAdminSettings,
} from "@/api";
import { OcrSourceLinks } from "@/components/OcrSourceLinks";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import {
  type AdminSettings,
  type AdminSettingsUpdate,
  BACKENDS,
  LANGS,
  localizedOptionLabel,
  OCR_PROVIDERS,
  type OcrProvider,
  PARSE_METHODS,
} from "@/settings";

interface SettingRowProps {
  id: string;
  label: string;
  description: string;
  children: ReactNode;
}

function SettingRow({ id, label, description, children }: SettingRowProps) {
  return (
    <div className="grid gap-3 border-b py-4 last:border-b-0 md:grid-cols-[minmax(0,1fr)_minmax(16rem,24rem)] md:items-center md:gap-8">
      <div>
        <Label id={`${id}-label`} htmlFor={id} className="font-medium">
          {label}
        </Label>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function validate(settings: AdminSettingsUpdate, t: ReturnType<typeof useI18n>["t"]): string {
  for (const [providerName, providerUrl, required] of [
    ["MineRU", settings.mineru_url, true],
    ["Unlimited-OCR", settings.unlimited_ocr_url, true],
    ["Model server", settings.server_url, false],
  ] as const) {
    if (!providerUrl) {
      if (required) return t("settings.urlRequired", { provider: providerName });
      continue;
    }

    try {
      const url = new URL(providerUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return t("settings.urlProtocol", { provider: providerName });
      }
      if (url.username || url.password) {
        return t("settings.urlCredentials", { provider: providerName });
      }
    } catch {
      return t("settings.urlInvalid", { provider: providerName });
    }
  }

  if (settings.ocr_provider === "unlimited-ocr-vllm" && !settings.unlimited_ocr_model) {
    return t("settings.modelRequired");
  }

  if (!Number.isInteger(settings.max_upload_mb) || settings.max_upload_mb < 1) {
    return t("settings.uploadPositive");
  }
  if (!Number.isInteger(settings.max_keys_per_user) || settings.max_keys_per_user < 1) {
    return t("settings.keyLimitPositive");
  }
  return "";
}

export function SettingsPanel() {
  const { locale, t } = useI18n();
  const [saved, setSaved] = useState<AdminSettings | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingProvider, setTestingProvider] = useState<OcrProvider | null>(null);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [testResults, setTestResults] = useState<
    Partial<Record<OcrProvider, AdminSettingsTestResult>>
  >({});
  const [unlimitedOcrApiKey, setUnlimitedOcrApiKey] = useState("");
  const [clearUnlimitedOcrApiKey, setClearUnlimitedOcrApiKey] = useState(false);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await getAdminSettings();
      setSaved(next);
      setDraft(next);
      setUnlimitedOcrApiKey("");
      setClearUnlimitedOcrApiKey(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (!savedNotice) return;
    const timeout = window.setTimeout(() => setSavedNotice(false), 1800);
    return () => window.clearTimeout(timeout);
  }, [savedNotice]);

  const dirty = useMemo(
    () =>
      Boolean(
        saved &&
          draft &&
          (JSON.stringify(saved) !== JSON.stringify(draft) ||
            unlimitedOcrApiKey ||
            clearUnlimitedOcrApiKey),
      ),
    [clearUnlimitedOcrApiKey, draft, saved, unlimitedOcrApiKey],
  );

  const setField = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K]) => {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
    setError("");
    setTestResults({});
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const normalized: AdminSettingsUpdate = {
      ocr_provider: draft.ocr_provider,
      backend: draft.backend,
      lang: draft.lang,
      parse_method: draft.parse_method,
      formula_enable: draft.formula_enable,
      table_enable: draft.table_enable,
      image_analysis: draft.image_analysis,
      mineru_url: draft.mineru_url.trim(),
      server_url: draft.backend.endsWith("-http-client") ? draft.server_url?.trim() || null : null,
      unlimited_ocr_url: draft.unlimited_ocr_url.trim(),
      unlimited_ocr_model: draft.unlimited_ocr_model.trim(),
      max_upload_mb: draft.max_upload_mb,
      max_keys_per_user: draft.max_keys_per_user,
      registration_enabled: draft.registration_enabled,
      ...(clearUnlimitedOcrApiKey
        ? { clear_unlimited_ocr_api_key: true }
        : unlimitedOcrApiKey
          ? { unlimited_ocr_api_key: unlimitedOcrApiKey }
          : {}),
    };
    const validationError = validate(normalized, t);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const next = await updateAdminSettings(normalized);
      setSaved(next);
      setDraft(next);
      setUnlimitedOcrApiKey("");
      setClearUnlimitedOcrApiKey(false);
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (provider: OcrProvider) => {
    setTestingProvider(provider);
    setError("");
    setTestResults((current) => {
      const next = { ...current };
      delete next[provider];
      return next;
    });
    try {
      const result = await testAdminSettings(provider);
      setTestResults((current) => ({ ...current, [provider]: result }));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("settings.testFailed"));
    } finally {
      setTestingProvider(null);
    }
  };

  if (loading) return <LoadingSkeleton rows={9} />;
  if (!draft || !saved) {
    return (
      <ErrorState
        title={t("settings.unavailable")}
        description={error || t("settings.loadFailed")}
        retry={loadSettings}
      />
    );
  }

  const usesHttpClient = draft.backend.endsWith("-http-client");
  const supportsImageAnalysis = draft.backend !== "pipeline";

  return (
    <form onSubmit={handleSave} className="space-y-8" noValidate>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-medium">{t("settings.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("settings.description")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {savedNotice ? (
              <span className="inline-flex items-center gap-1 text-foreground">
                <Check className="size-3.5" /> {t("settings.saved")}
              </span>
            ) : dirty ? (
              t("settings.unsaved")
            ) : (
              t("settings.noPending")
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setDraft(saved);
              setUnlimitedOcrApiKey("");
              setClearUnlimitedOcrApiKey(false);
              setError("");
              setTestResults({});
            }}
            disabled={!dirty || saving}
          >
            <RotateCcw />
            {t("settings.discard")}
          </Button>
          <Button type="submit" loading={saving} disabled={!dirty}>
            {!saving && <Save />}
            {t("settings.saveChanges")}
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="service-settings-heading">
        <div className="border-b pb-2">
          <h3
            id="service-settings-heading"
            className="text-xs font-semibold uppercase text-muted-foreground"
          >
            {t("settings.service")}
          </h3>
        </div>
        <SettingRow
          id="ocr-provider"
          label={t("settings.provider")}
          description={t("settings.providerDescription")}
        >
          <Select
            value={draft.ocr_provider}
            onValueChange={(value) => value && setField("ocr_provider", value)}
          >
            <SelectTrigger
              id="ocr-provider"
              aria-labelledby="ocr-provider-label"
              className="w-full"
            >
              <SelectValue>
                {localizedOptionLabel(
                  OCR_PROVIDERS.find((option) => option.value === draft.ocr_provider) ||
                    OCR_PROVIDERS[0],
                  locale,
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {OCR_PROVIDERS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {localizedOptionLabel(option, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <OcrSourceLinks
            providerId={draft.ocr_provider}
            model={
              draft.ocr_provider === "unlimited-ocr-vllm"
                ? draft.unlimited_ocr_model
                : draft.backend
            }
          />
        </SettingRow>
        <SettingRow
          id="mineru-url"
          label={t("settings.mineRuEndpoint")}
          description={t("settings.mineRuEndpointDescription")}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="mineru-url"
              type="url"
              value={draft.mineru_url}
              onChange={(event) => setField("mineru_url", event.target.value)}
              placeholder="http://127.0.0.1:8001"
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleTest("mineru")}
              loading={testingProvider === "mineru"}
              disabled={dirty}
            >
              {testingProvider !== "mineru" && <FlaskConical />}
              {t("settings.test")}
            </Button>
          </div>
          {dirty && (
            <p className="mt-1 text-xs text-muted-foreground">{t("settings.saveBeforeTest")}</p>
          )}
          {testResults.mineru && (
            <p
              className={cn(
                "mt-2 text-xs",
                testResults.mineru.ok ? "text-foreground" : "text-destructive",
              )}
              role="status"
            >
              {testResults.mineru.ok
                ? t("settings.connectionSucceeded")
                : t("settings.connectionFailed")}
              {` · HTTP ${testResults.mineru.status} · ${testResults.mineru.latency_ms} ms`}
            </p>
          )}
        </SettingRow>
        <SettingRow
          id="unlimited-ocr-url"
          label={t("settings.unlimitedEndpoint")}
          description={t("settings.unlimitedEndpointDescription")}
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="unlimited-ocr-url"
              type="url"
              value={draft.unlimited_ocr_url}
              onChange={(event) => setField("unlimited_ocr_url", event.target.value)}
              placeholder="http://127.0.0.1:8000/v1"
              className="flex-1"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleTest("unlimited-ocr-vllm")}
              loading={testingProvider === "unlimited-ocr-vllm"}
              disabled={dirty}
            >
              {testingProvider !== "unlimited-ocr-vllm" && <FlaskConical />}
              {t("settings.test")}
            </Button>
          </div>
          {dirty && (
            <p className="mt-1 text-xs text-muted-foreground">{t("settings.saveBeforeTest")}</p>
          )}
          {testResults["unlimited-ocr-vllm"] && (
            <p
              className={cn(
                "mt-2 text-xs",
                testResults["unlimited-ocr-vllm"].ok ? "text-foreground" : "text-destructive",
              )}
              role="status"
            >
              {testResults["unlimited-ocr-vllm"].ok
                ? t("settings.connectionSucceeded")
                : t("settings.connectionFailed")}
              {` · HTTP ${testResults["unlimited-ocr-vllm"].status} · ${testResults["unlimited-ocr-vllm"].latency_ms} ms`}
            </p>
          )}
        </SettingRow>
        <SettingRow
          id="unlimited-ocr-model"
          label={t("settings.unlimitedModel")}
          description={t("settings.unlimitedModelDescription")}
        >
          <Input
            id="unlimited-ocr-model"
            value={draft.unlimited_ocr_model}
            onChange={(event) => setField("unlimited_ocr_model", event.target.value)}
            placeholder="baidu/Unlimited-OCR"
          />
        </SettingRow>
        <SettingRow
          id="unlimited-ocr-api-key"
          label={t("settings.unlimitedApiKey")}
          description={t("settings.unlimitedApiKeyDescription")}
        >
          <div className="space-y-2">
            <Input
              id="unlimited-ocr-api-key"
              type="password"
              autoComplete="new-password"
              value={unlimitedOcrApiKey}
              onChange={(event) => {
                setUnlimitedOcrApiKey(event.target.value);
                setClearUnlimitedOcrApiKey(false);
                setError("");
                setTestResults({});
              }}
              placeholder={t(
                draft.unlimited_ocr_api_key_configured
                  ? "settings.unlimitedApiKeyReplace"
                  : "settings.unlimitedApiKeyEnter",
              )}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground" role="status">
                {clearUnlimitedOcrApiKey
                  ? t("settings.unlimitedApiKeyPendingClear")
                  : draft.unlimited_ocr_api_key_configured
                    ? t("settings.unlimitedApiKeyConfigured")
                    : t("settings.unlimitedApiKeyNotConfigured")}
              </p>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={!draft.unlimited_ocr_api_key_configured || clearUnlimitedOcrApiKey}
                onClick={() => {
                  setUnlimitedOcrApiKey("");
                  setClearUnlimitedOcrApiKey(true);
                  setError("");
                  setTestResults({});
                }}
              >
                {t("settings.unlimitedApiKeyClear")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("settings.unlimitedApiKeyClearHint")}
            </p>
          </div>
        </SettingRow>
      </section>

      <section aria-labelledby="recognition-settings-heading">
        <div className="border-b pb-2">
          <h3
            id="recognition-settings-heading"
            className="text-xs font-semibold uppercase text-muted-foreground"
          >
            {t("settings.recognitionDefaults")}
          </h3>
        </div>
        <SettingRow
          id="backend"
          label={t("settings.backend")}
          description={t("settings.backendDescription")}
        >
          <Select
            value={draft.backend}
            onValueChange={(value) => value && setField("backend", value)}
          >
            <SelectTrigger id="backend" aria-labelledby="backend-label" className="w-full">
              <SelectValue>
                {localizedOptionLabel(
                  BACKENDS.find((option) => option.value === draft.backend) || BACKENDS[0],
                  locale,
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {BACKENDS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {localizedOptionLabel(option, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        {usesHttpClient && (
          <SettingRow
            id="server-url"
            label={locale === "zh-CN" ? "模型服务地址" : "Model server endpoint"}
            description={
              locale === "zh-CN"
                ? "所选 HTTP client 后端的可选 OpenAI 兼容地址。留空时 MineRU 使用自身的模型服务环境配置。"
                : "Optional OpenAI-compatible endpoint for the selected HTTP client backend. When empty, MineRU uses its own model-server environment configuration."
            }
          >
            <Input
              id="server-url"
              type="url"
              value={draft.server_url ?? ""}
              onChange={(event) => setField("server_url", event.target.value || null)}
              placeholder="http://127.0.0.1:30000"
            />
          </SettingRow>
        )}
        <SettingRow
          id="language"
          label={t("settings.language")}
          description={t("settings.languageDescription")}
        >
          <Select value={draft.lang} onValueChange={(value) => value && setField("lang", value)}>
            <SelectTrigger id="language" aria-labelledby="language-label" className="w-full">
              <SelectValue>
                {localizedOptionLabel(
                  LANGS.find((option) => option.value === draft.lang) || LANGS[0],
                  locale,
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {LANGS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {localizedOptionLabel(option, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          id="parse-method"
          label={t("settings.parseMethod")}
          description={t("settings.parseMethodDescription")}
        >
          <Select
            value={draft.parse_method}
            onValueChange={(value) => value && setField("parse_method", value)}
          >
            <SelectTrigger
              id="parse-method"
              aria-labelledby="parse-method-label"
              className="w-full"
            >
              <SelectValue>
                {localizedOptionLabel(
                  PARSE_METHODS.find((option) => option.value === draft.parse_method) ||
                    PARSE_METHODS[0],
                  locale,
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {PARSE_METHODS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {localizedOptionLabel(option, locale)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          id="formula"
          label={t("settings.formula")}
          description={t("settings.formulaDescription")}
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="formula"
              checked={draft.formula_enable}
              onCheckedChange={(checked) => setField("formula_enable", checked)}
            />
            <span className="text-sm">
              {draft.formula_enable ? t("common.enabled") : t("common.disabled")}
            </span>
          </div>
        </SettingRow>
        <SettingRow
          id="table"
          label={t("settings.table")}
          description={t("settings.tableDescription")}
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="table"
              checked={draft.table_enable}
              onCheckedChange={(checked) => setField("table_enable", checked)}
            />
            <span className="text-sm">
              {draft.table_enable ? t("common.enabled") : t("common.disabled")}
            </span>
          </div>
        </SettingRow>
        <SettingRow
          id="image-analysis"
          label={locale === "zh-CN" ? "图片和图表分析" : "Image and chart analysis"}
          description={
            locale === "zh-CN"
              ? "使用 VLM 或 Hybrid 后端分析视觉区域；Pipeline 不使用此设置。"
              : "Analyze visual regions with VLM or hybrid backends. Pipeline does not consume this setting."
          }
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="image-analysis"
              checked={draft.image_analysis}
              disabled={!supportsImageAnalysis}
              onCheckedChange={(checked) => setField("image_analysis", checked)}
            />
            <span className="text-sm">
              {supportsImageAnalysis
                ? draft.image_analysis
                  ? t("common.enabled")
                  : t("common.disabled")
                : locale === "zh-CN"
                  ? "Pipeline 不支持"
                  : "Not available for Pipeline"}
            </span>
          </div>
        </SettingRow>
        <p className="py-4 text-sm text-muted-foreground">{t("settings.unlimitedHint")}</p>
      </section>

      <section aria-labelledby="policy-settings-heading">
        <div className="border-b pb-2">
          <h3
            id="policy-settings-heading"
            className="text-xs font-semibold uppercase text-muted-foreground"
          >
            {t("settings.accessPolicy")}
          </h3>
        </div>
        <SettingRow
          id="max-upload"
          label={t("settings.maxUpload")}
          description={t("settings.maxUploadDescription")}
        >
          <div className="relative">
            <Input
              id="max-upload"
              type="number"
              min={1}
              step={1}
              value={draft.max_upload_mb}
              onChange={(event) => setField("max_upload_mb", Number(event.target.value))}
              className="pr-12"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
              MB
            </span>
          </div>
        </SettingRow>
        <SettingRow
          id="max-keys"
          label={t("settings.keysPerUser")}
          description={t("settings.keysPerUserDescription")}
        >
          <Input
            id="max-keys"
            type="number"
            min={1}
            step={1}
            value={draft.max_keys_per_user}
            onChange={(event) => setField("max_keys_per_user", Number(event.target.value))}
          />
        </SettingRow>
        <SettingRow
          id="registration"
          label={t("settings.registration")}
          description={t("settings.registrationDescription")}
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="registration"
              checked={draft.registration_enabled}
              onCheckedChange={(checked) => setField("registration_enabled", checked)}
            />
            <span className="text-sm">
              {draft.registration_enabled ? t("settings.open") : t("settings.closed")}
            </span>
          </div>
        </SettingRow>
      </section>
    </form>
  );
}
