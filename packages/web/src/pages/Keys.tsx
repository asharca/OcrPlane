import dayjs from "dayjs";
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
import { cn } from "@/lib/utils";

type CopyTarget = "key" | "curl" | null;

function formatTimestamp(value: string | null): string {
  return value ? dayjs(value).format("YYYY-MM-DD HH:mm") : "Never";
}

export default function KeysPage() {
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
      setError(err instanceof Error ? err.message : "Failed to load API keys");
    } finally {
      setLoading(false);
    }
  }, []);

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
      '  -F "file=@document.pdf"',
    ].join("\n");
  }, [secret]);

  const activeKeyCount = keys.filter((key) => !key.revoked_at).length;

  const copyText = async (value: string, target: Exclude<CopyTarget, null>) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(target);
      window.setTimeout(() => setCopied(null), 1600);
    } catch {
      setError("Clipboard access was denied. Select and copy the value manually.");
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
      setError(err instanceof Error ? err.message : "Failed to create API key");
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
      setError(err instanceof Error ? err.message : "Failed to revoke API key");
    } finally {
      setRevoking(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl space-y-8">
      <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Access</p>
          <h1 className="text-2xl font-semibold">API keys</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Create credentials for programmatic OCR access.
          </p>
        </div>
        <a
          href="/docs"
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: "outline" }), "h-9 self-start sm:self-auto")}
        >
          <BookOpen />
          API reference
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
              Create a key
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Use a short name to identify the application using it.
            </p>
          </div>
          <form onSubmit={handleCreate} className="flex flex-col gap-2 sm:flex-row">
            <div className="min-w-0 flex-1">
              <Label htmlFor="key-name" className="sr-only">
                Key name
              </Label>
              <Input
                id="key-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. document-worker"
                maxLength={64}
                autoComplete="off"
              />
            </div>
            <Button type="submit" loading={creating} className="h-9">
              {!creating && <Plus />}
              Create key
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
                  Store this key now
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  The full credential is shown once and cannot be recovered later.
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setSecret(null);
                  setShowSecret(false);
                }}
              >
                Done
              </Button>
            </div>

            <div className="flex gap-2">
              <Input
                type={showSecret ? "text" : "password"}
                value={secret}
                readOnly
                aria-label="New API key"
                className="font-mono"
              />
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label={showSecret ? "Hide API key" : "Show API key"}
                onClick={() => setShowSecret((current) => !current)}
              >
                {showSecret ? <EyeOff /> : <Eye />}
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="size-9"
                aria-label="Copy API key"
                onClick={() => void copyText(secret, "key")}
              >
                {copied === "key" ? <Check /> : <Copy />}
              </Button>
            </div>

            <div className="border-t border-primary/20 pt-4">
              <div className="mb-2 flex items-center justify-between gap-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <Terminal className="size-4" />
                  First request
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(curlSnippet, "curl")}
                >
                  {copied === "curl" ? <Check /> : <Copy />}
                  {copied === "curl" ? "Copied" : "Copy curl"}
                </Button>
              </div>
              <pre className="overflow-x-auto border bg-background p-3 text-xs leading-6">
                <code>{curlSnippet}</code>
              </pre>
            </div>
          </div>
          <span className="sr-only" aria-live="polite">
            {copied ? `${copied} copied` : ""}
          </span>
        </section>
      )}

      <section aria-labelledby="credentials-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 id="credentials-heading" className="font-medium">
              Credentials and usage
            </h2>
            <p className="text-sm text-muted-foreground">
              {loading
                ? "Loading credentials"
                : `${activeKeyCount} active, ${keys.length - activeKeyCount} revoked`}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void loadKeys()} disabled={loading}>
            Refresh
          </Button>
        </div>

        {loading ? (
          <LoadingSkeleton rows={3} />
        ) : keys.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No API keys"
            description="Create a credential above to make your first request."
          />
        ) : (
          <div className="overflow-hidden border">
            <div className="hidden grid-cols-[minmax(0,1.3fr)_7rem_10rem_minmax(8rem,1fr)_6rem] gap-4 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground lg:grid">
              <span>Credential</span>
              <span>Status</span>
              <span>Requests</span>
              <span>Last used</span>
              <span className="sr-only">Actions</span>
            </div>
            {keys.map((key) => (
              <div
                key={key.id}
                className="grid gap-3 border-b px-4 py-3 last:border-b-0 lg:grid-cols-[minmax(0,1.3fr)_7rem_10rem_minmax(8rem,1fr)_6rem] lg:items-center lg:gap-4"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{key.name || "Unnamed key"}</p>
                  <code className="text-xs text-muted-foreground">{key.key_prefix}</code>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Created {formatTimestamp(key.created_at)}
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">Status </span>
                  <Badge variant={key.revoked_at ? "secondary" : "outline"}>
                    {key.revoked_at ? "Revoked" : "Active"}
                  </Badge>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">Requests </span>
                  <span className="text-sm tabular-nums">{key.task_count}</span>
                  <p className="text-xs text-muted-foreground">
                    {key.completed_tasks} completed · {key.failed_tasks} failed
                  </p>
                </div>
                <div>
                  <span className="text-xs text-muted-foreground lg:hidden">Last used </span>
                  <span className="text-sm">{formatTimestamp(key.last_used_at)}</span>
                </div>
                <div className="flex justify-self-end gap-1">
                  <Link
                    to={`/history?source=api&api_key_id=${encodeURIComponent(key.id)}`}
                    className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-9")}
                    aria-label={`View history for ${key.name || key.key_prefix}`}
                  >
                    <ExternalLink />
                  </Link>
                  {!key.revoked_at && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9 text-muted-foreground hover:text-destructive"
                      aria-label={`Revoke ${key.name || key.key_prefix}`}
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
              Request template
            </h2>
            <p className="text-sm text-muted-foreground">
              Export your key as OCRPLANE_API_KEY before running this command.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void copyText(curlSnippet, "curl")}>
            {copied === "curl" ? <Check /> : <Copy />}
            Copy
          </Button>
        </div>
        <pre className="overflow-x-auto border bg-muted/20 p-4 text-xs leading-6">
          <code>{curlSnippet}</code>
        </pre>
      </section>

      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke API key</DialogTitle>
            <DialogDescription>
              Requests using {revokeTarget?.name || revokeTarget?.key_prefix} will stop working
              immediately.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeTarget(null)} disabled={revoking}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void handleRevoke()} loading={revoking}>
              Revoke key
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
