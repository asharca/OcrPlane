import { Check, FlaskConical, RotateCcw, Save } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  type AdminSettingsTestResult,
  getAdminSettings,
  testAdminSettings,
  updateAdminSettings,
} from "@/api";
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
import { cn } from "@/lib/utils";
import { type AdminSettings, BACKENDS, LANGS, PARSE_METHODS } from "@/settings";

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

function validate(settings: AdminSettings): string {
  for (const [value, label] of [
    [settings.mineru_url, "MineRU URL"],
    [settings.server_url, "Model server URL"],
  ] as const) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") {
        return `${label} must use HTTP or HTTPS.`;
      }
      if (url.username || url.password) return `${label} must not contain credentials.`;
    } catch {
      return `${label} is not valid.`;
    }
  }
  if (!Number.isInteger(settings.max_upload_mb) || settings.max_upload_mb < 1) {
    return "Maximum upload size must be a positive whole number.";
  }
  if (!Number.isInteger(settings.max_keys_per_user) || settings.max_keys_per_user < 1) {
    return "Key limit must be a positive whole number.";
  }
  return "";
}

export function SettingsPanel() {
  const [saved, setSaved] = useState<AdminSettings | null>(null);
  const [draft, setDraft] = useState<AdminSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");
  const [savedNotice, setSavedNotice] = useState(false);
  const [testResult, setTestResult] = useState<AdminSettingsTestResult | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const next = await getAdminSettings();
      setSaved(next);
      setDraft(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system configuration");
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
    () => Boolean(saved && draft && JSON.stringify(saved) !== JSON.stringify(draft)),
    [draft, saved],
  );

  const setField = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K]) => {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
    setError("");
    setTestResult(null);
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    const normalized = {
      ...draft,
      mineru_url: draft.mineru_url.trim(),
      server_url: draft.backend.endsWith("-http-client") ? draft.server_url?.trim() || null : null,
    };
    const validationError = validate(normalized);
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
      setSavedNotice(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save system configuration");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setError("");
    setTestResult(null);
    try {
      setTestResult(await testAdminSettings());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection test failed");
    } finally {
      setTesting(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={9} />;
  if (!draft || !saved) {
    return (
      <ErrorState title="Configuration unavailable" description={error} retry={loadSettings} />
    );
  }

  const usesHttpClient = draft.backend.endsWith("-http-client");
  const supportsImageAnalysis = draft.backend !== "pipeline";

  return (
    <form onSubmit={handleSave} className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-medium">System configuration</h2>
          <p className="text-sm text-muted-foreground">Changes apply to all web and API tasks.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {savedNotice ? (
              <span className="inline-flex items-center gap-1 text-foreground">
                <Check className="size-3.5" /> Saved
              </span>
            ) : dirty ? (
              "Unsaved changes"
            ) : (
              "No pending changes"
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setDraft(saved);
              setError("");
              setTestResult(null);
            }}
            disabled={!dirty || saving}
          >
            <RotateCcw />
            Discard
          </Button>
          <Button type="submit" loading={saving} disabled={!dirty}>
            {!saving && <Save />}
            Save changes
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
            Service
          </h3>
        </div>
        <SettingRow
          id="mineru-url"
          label="MineRU endpoint"
          description="Base URL used by the server for recognition requests."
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
              onClick={() => void handleTest()}
              loading={testing}
              disabled={dirty}
            >
              {!testing && <FlaskConical />}
              Test
            </Button>
          </div>
          {dirty && <p className="mt-1 text-xs text-muted-foreground">Save before testing.</p>}
          {testResult && (
            <p
              className={cn("mt-2 text-xs", testResult.ok ? "text-foreground" : "text-destructive")}
              role="status"
            >
              {testResult.message || (testResult.ok ? "Connection succeeded" : "Connection failed")}
              {` · HTTP ${testResult.status} · ${testResult.latency_ms} ms`}
            </p>
          )}
        </SettingRow>
      </section>

      <section aria-labelledby="recognition-settings-heading">
        <div className="border-b pb-2">
          <h3
            id="recognition-settings-heading"
            className="text-xs font-semibold uppercase text-muted-foreground"
          >
            Recognition defaults
          </h3>
        </div>
        <SettingRow
          id="backend"
          label="Backend"
          description="Recognition engine used for new tasks."
        >
          <Select
            value={draft.backend}
            onValueChange={(value) => value && setField("backend", value)}
          >
            <SelectTrigger id="backend" aria-labelledby="backend-label" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BACKENDS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        {usesHttpClient && (
          <SettingRow
            id="server-url"
            label="Model server endpoint"
            description="Optional OpenAI-compatible endpoint for the selected HTTP client backend. When empty, MineRU uses its own model-server environment configuration."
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
          label="Language"
          description="Primary language for document recognition."
        >
          <Select value={draft.lang} onValueChange={(value) => value && setField("lang", value)}>
            <SelectTrigger id="language" aria-labelledby="language-label" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          id="parse-method"
          label="Parse method"
          description="Content extraction strategy."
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
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PARSE_METHODS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow
          id="formula"
          label="Formula recognition"
          description="Detect mathematical formulas in documents."
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="formula"
              checked={draft.formula_enable}
              onCheckedChange={(checked) => setField("formula_enable", checked)}
            />
            <span className="text-sm">{draft.formula_enable ? "Enabled" : "Disabled"}</span>
          </div>
        </SettingRow>
        <SettingRow
          id="table"
          label="Table recognition"
          description="Detect and reconstruct table structures."
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="table"
              checked={draft.table_enable}
              onCheckedChange={(checked) => setField("table_enable", checked)}
            />
            <span className="text-sm">{draft.table_enable ? "Enabled" : "Disabled"}</span>
          </div>
        </SettingRow>
        <SettingRow
          id="image-analysis"
          label="Image and chart analysis"
          description="Analyze visual regions with VLM or hybrid backends. Pipeline does not consume this setting."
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
                  ? "Enabled"
                  : "Disabled"
                : "Not available for Pipeline"}
            </span>
          </div>
        </SettingRow>
      </section>

      <section aria-labelledby="policy-settings-heading">
        <div className="border-b pb-2">
          <h3
            id="policy-settings-heading"
            className="text-xs font-semibold uppercase text-muted-foreground"
          >
            Access policy
          </h3>
        </div>
        <SettingRow
          id="max-upload"
          label="Maximum upload"
          description="Largest accepted document, in megabytes."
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
          label="Keys per user"
          description="Maximum number of active credentials per account."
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
          label="Public registration"
          description="Allow new users to create an account."
        >
          <div className="flex items-center justify-between gap-4 md:justify-start">
            <Switch
              id="registration"
              checked={draft.registration_enabled}
              onCheckedChange={(checked) => setField("registration_enabled", checked)}
            />
            <span className="text-sm">{draft.registration_enabled ? "Open" : "Closed"}</span>
          </div>
        </SettingRow>
      </section>
    </form>
  );
}
