import {
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Terminal,
  Trash2,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { type ApiKey, createApiKey, listApiKeys, revokeApiKey } from "@/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { type Locale, useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";

type CopyTarget = "key" | "curl" | null;

function formatTimestamp(value: string | null, locale: Locale, never: string): string {
  return value
    ? new Intl.DateTimeFormat(locale, {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : never;
}

export default function KeysPage() {
  const { locale, t } = useI18n();
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [copied, setCopied] = useState<CopyTarget>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setKeys(await listApiKeys(true));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("keys.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const curlSnippet = useMemo(() => {
    const baseUrl =
      typeof window === "undefined" ? "https://ocr.example.com" : window.location.origin;
    const credential = secret || "$OCRPLANE_API_KEY";
    return [
      `curl -X POST "${baseUrl}/api/parse" \\`,
      `  -H "Authorization: Bearer ${credential}" \\`,
      '  -F "file=@document.pdf" \\',
      '  -F "ocr_provider=mineru" \\',
      '  -F "ocr_model=pipeline"',
    ].join("\n");
  }, [secret]);

  const activeKeyCount = keys.filter((key) => !key.revoked_at).length;

  const copyText = async (value: string, target: Exclude<CopyTarget, null>) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(target);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setError(t("keys.clipboardDenied"));
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setError("");
    try {
      const result = await createApiKey(name.trim() || undefined);
      setSecret(result.key);
      setShowSecret(false);
      setName("");
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("keys.createFailed"));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    setError("");
    try {
      await revokeApiKey(revokeTarget.id);
      setRevokeTarget(null);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("keys.revokeFailed"));
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            {t("keys.eyebrow")}
          </p>
          <h1 className="text-2xl font-semibold">{t("keys.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("keys.description")}</p>
        </div>
        <a
          href="/docs"
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: "outline" }), "h-9 self-start sm:self-auto")}
        >
          <BookOpen />
          {t("keys.reference")}
        </a>
      </header>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <section aria-labelledby="create-key-heading" className="border-y bg-muted/20 px-4 py-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(18rem,28rem)] md:items-end">
          <div>
            <h2 id="create-key-heading" className="font-medium">
              {t("keys.createTitle")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("keys.createDescription")}</p>
          </div>
          <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <Label htmlFor="key-name" className="sr-only">
                {t("keys.name")}
              </Label>
              <Input
                id="key-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("keys.namePlaceholder")}
                maxLength={64}
                autoComplete="off"
              />
            </div>
            <Button type="submit" loading={creating} className="h-9">
              {!creating && <Plus />}
              {t("keys.create")}
            </Button>
          </form>
        </div>
      </section>

      {secret && (
        <section
          aria-labelledby="new-key-heading"
          className="border border-primary/40 bg-primary/5 p-4"
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="new-key-heading" className="flex items-center gap-2 font-medium">
                  <KeyRound className="size-4 text-primary" />
                  {t("keys.storeNow")}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">{t("keys.onceNotice")}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSecret(null);
                  setShowSecret(false);
                }}
              >
                {t("common.done")}
              </Button>
            </div>

            <div className="flex gap-2">
              <Input
                type={showSecret ? "text" : "password"}
                value={secret}
                readOnly
                aria-label={t("keys.newKey")}
                className="font-mono"
              />
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label={showSecret ? t("keys.hide") : t("keys.show")}
                onClick={() => setShowSecret((current) => !current)}
              >
                {showSecret ? <EyeOff /> : <Eye />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label={t("keys.copy")}
                onClick={() => void copyText(secret, "key")}
              >
                {copied === "key" ? <Check /> : <Copy />}
              </Button>
            </div>

            <div className="border-t border-primary/20 pt-4">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Terminal className="size-4" />
                  {t("keys.firstRequest")}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(curlSnippet, "curl")}
                >
                  {copied === "curl" ? <Check /> : <Copy />}
                  {copied === "curl" ? t("common.copied") : t("keys.copyCurl")}
                </Button>
              </div>
              <pre className="overflow-x-auto border bg-background p-3 text-xs leading-6">
                <code>{curlSnippet}</code>
              </pre>
            </div>
          </div>
          <span className="sr-only" aria-live="polite">
            {copied ? t("keys.copiedAnnouncement", { target: copied }) : ""}
          </span>
        </section>
      )}

      <section aria-labelledby="credentials-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 id="credentials-heading" className="font-medium">
              {t("keys.credentialsUsage")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {loading
                ? t("keys.loadingCredentials")
                : t("keys.counts", {
                    active: activeKeyCount,
                    revoked: keys.length - activeKeyCount,
                  })}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void loadKeys()} disabled={loading}>
            {t("common.refresh")}
          </Button>
        </div>

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title={t("keys.noKeys")}
            description={t("keys.noKeysDescription")}
          />
        ) : (
          <div className="overflow-hidden border">
            <div className="hidden grid-cols-[minmax(0,1.3fr)_7rem_10rem_minmax(8rem,1fr)_6rem] gap-4 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground lg:grid">
              <span>{t("keys.credential")}</span>
              <span>{t("common.status")}</span>
              <span>{t("keys.requests")}</span>
              <span>{t("keys.lastUsed")}</span>
              <span className="sr-only">{t("keys.actions")}</span>
            </div>
            {keys.map((key) => (
              <div
                key={key.id}
                className="grid gap-3 border-b px-4 py-3 last:border-b-0 lg:grid-cols-[minmax(0,1.3fr)_7rem_10rem_minmax(8rem,1fr)_6rem] lg:items-center lg:gap-4"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {key.name || t("common.unnamedKey")}
                  </p>
                  <code className="text-xs text-muted-foreground">{key.key_prefix}</code>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t("keys.createdAt", {
                      date: formatTimestamp(key.created_at, locale, t("common.never")),
                    })}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">
                    {t("common.status")}{" "}
                  </span>
                  <Badge variant={key.revoked_at ? "secondary" : "outline"}>
                    {key.revoked_at ? t("common.revoked") : t("common.active")}
                  </Badge>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">
                    {t("keys.requests")}{" "}
                  </span>
                  <span className="text-sm tabular-nums">{key.task_count}</span>
                  <p className="text-xs text-muted-foreground">
                    {t("keys.taskCounts", {
                      completed: key.completed_tasks,
                      failed: key.failed_tasks,
                    })}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">
                    {t("keys.lastUsed")}{" "}
                  </span>
                  <span className="text-sm">
                    {formatTimestamp(key.last_used_at, locale, t("common.never"))}
                  </span>
                </div>
                <div className="flex justify-self-end gap-1">
                  <Link
                    to={`/history?source=api&api_key_id=${encodeURIComponent(key.id)}`}
                    className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-9")}
                    aria-label={t("keys.viewHistory", { name: key.name || key.key_prefix })}
                  >
                    <ExternalLink />
                  </Link>
                  {!key.revoked_at && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9 text-muted-foreground hover:text-destructive"
                      aria-label={t("keys.revokeNamed", { name: key.name || key.key_prefix })}
                      onClick={() => setRevokeTarget(key)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="curl-heading" className="border-t pt-5">
        <div className="mb-3 flex items-center justify-between gap-4">
          <div>
            <h2 id="curl-heading" className="font-medium">
              {t("keys.requestTemplate")}
            </h2>
            <p className="text-sm text-muted-foreground">{t("keys.exportHint")}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void copyText(curlSnippet, "curl")}>
            {copied === "curl" ? <Check /> : <Copy />}
            {t("common.copy")}
          </Button>
        </div>
        <pre className="overflow-x-auto border bg-muted/20 p-4 text-xs leading-6">
          <code>{curlSnippet}</code>
        </pre>
      </section>

      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("keys.revokeTitle")}</DialogTitle>
            <DialogDescription>
              {t("keys.revokeDescription", {
                name: revokeTarget?.name || revokeTarget?.key_prefix || "",
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)} disabled={revoking}>
              {t("common.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void handleRevoke()} loading={revoking}>
              {t("keys.revoke")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
