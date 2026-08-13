import dayjs from "dayjs";
import { ExternalLink, HardDrive, KeyRound, RefreshCw, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { type AdminApiKey, getAdminApiKeys, revokeAdminApiKey } from "@/api";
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
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | "active" | "revoked";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function formatDate(value: string | null, fallback: string): string {
  return value ? dayjs(value).format("YYYY-MM-DD HH:mm") : fallback;
}

function keyLabel(key: AdminApiKey): string {
  return key.name || key.key_prefix;
}

function historyUrl(key: AdminApiKey): string {
  const params = new URLSearchParams({
    source: "api",
    user_id: key.owner_id,
    api_key_id: key.id,
  });
  return `/history?${params}`;
}

function KeyStatus({ revokedAt }: { revokedAt: string | null }) {
  const { t } = useI18n();
  return (
    <Badge variant={revokedAt ? "secondary" : "outline"}>
      {revokedAt ? t("common.revoked") : t("common.active")}
    </Badge>
  );
}

export function AdminKeysPanel() {
  const { t } = useI18n();
  const [keys, setKeys] = useState<AdminApiKey[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [ownerId, setOwnerId] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [revokeTarget, setRevokeTarget] = useState<AdminApiKey | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getAdminApiKeys();
      setKeys(result.keys);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("keys.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const owners = useMemo(() => {
    const byId = new Map<string, { id: string; name: string | null; email: string }>();
    for (const key of keys) {
      byId.set(key.owner_id, {
        id: key.owner_id,
        name: key.owner_name,
        email: key.owner_email,
      });
    }
    return [...byId.values()].sort((a, b) => a.email.localeCompare(b.email));
  }, [keys]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return keys.filter((key) => {
      if (ownerId !== "all" && key.owner_id !== ownerId) return false;
      if (status === "active" && key.revoked_at) return false;
      if (status === "revoked" && !key.revoked_at) return false;
      if (!normalized) return true;
      return `${key.name || ""} ${key.key_prefix} ${key.owner_name || ""} ${key.owner_email}`
        .toLowerCase()
        .includes(normalized);
    });
  }, [keys, ownerId, query, status]);

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    setError("");
    try {
      await revokeAdminApiKey(revokeTarget.id);
      setRevokeTarget(null);
      await loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("keys.revokeFailed"));
    } finally {
      setRevoking(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={7} />;
  if (error && keys.length === 0) {
    return <ErrorState title={t("adminKeys.unavailable")} description={error} retry={loadKeys} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h2 className="font-medium">{t("nav.apiKeys")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("adminKeys.credentials", { count: total.toLocaleString() })}
          </p>
        </div>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-[minmax(14rem,1fr)_minmax(12rem,16rem)_auto_auto]">
          <div className="relative min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label={t("adminKeys.searchAria")}
              placeholder={t("adminKeys.searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 pl-9"
            />
          </div>
          <Select value={ownerId} onValueChange={(value) => setOwnerId(value ?? "all")}>
            <SelectTrigger className="h-9 w-full" aria-label={t("adminKeys.filterOwner")}>
              <SelectValue>
                {ownerId === "all"
                  ? t("adminKeys.allOwners")
                  : owners.find((owner) => owner.id === ownerId)?.name ||
                    owners.find((owner) => owner.id === ownerId)?.email ||
                    t("history.selectedUser")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("adminKeys.allOwners")}</SelectItem>
              {owners.map((owner) => (
                <SelectItem key={owner.id} value={owner.id}>
                  {owner.name || owner.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <fieldset className="flex gap-1">
            <legend className="sr-only">{t("adminKeys.filterStatus")}</legend>
            {(["all", "active", "revoked"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant={status === value ? "default" : "outline"}
                className="h-9 flex-1 capitalize"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
              >
                {value === "all"
                  ? t("adminKeys.allStatuses")
                  : value === "active"
                    ? t("common.active")
                    : t("common.revoked")}
              </Button>
            ))}
          </fieldset>
          <Button
            variant="outline"
            size="icon"
            className="size-9"
            aria-label={t("adminKeys.refresh")}
            onClick={() => void loadKeys()}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={KeyRound}
          title={
            query || ownerId !== "all" || status !== "all"
              ? t("adminKeys.noMatches")
              : t("adminKeys.noKeys")
          }
          description={
            query || ownerId !== "all" || status !== "all" ? t("history.adjustFilters") : undefined
          }
        />
      ) : (
        <>
          <div className="hidden overflow-hidden border lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("keys.credential")}</TableHead>
                  <TableHead>{t("adminKeys.owner")}</TableHead>
                  <TableHead>{t("common.status")}</TableHead>
                  <TableHead className="text-right">{t("keys.requests")}</TableHead>
                  <TableHead className="text-right">{t("common.failed")}</TableHead>
                  <TableHead>{t("adminKeys.storage")}</TableHead>
                  <TableHead>{t("keys.lastUsed")}</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell className="max-w-64">
                      <p className="truncate text-sm font-medium">
                        {key.name || t("common.unnamedKey")}
                      </p>
                      <code className="text-xs text-muted-foreground">{key.key_prefix}</code>
                    </TableCell>
                    <TableCell className="max-w-64">
                      <p className="truncate text-sm">
                        {key.owner_name || t("common.unnamedUser")}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">{key.owner_email}</p>
                    </TableCell>
                    <TableCell>
                      <KeyStatus revokedAt={key.revoked_at} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{key.task_count}</TableCell>
                    <TableCell className="text-right tabular-nums">{key.failed_tasks}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatBytes(key.storage_bytes)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(key.last_used_at, t("common.never"))}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Link
                          to={historyUrl(key)}
                          aria-label={t("users.viewTasksFor", { email: keyLabel(key) })}
                          className={cn(
                            buttonVariants({ variant: "ghost", size: "icon" }),
                            "size-8",
                          )}
                        >
                          <ExternalLink />
                        </Link>
                        {!key.revoked_at && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-8 text-muted-foreground hover:text-destructive"
                            aria-label={t("keys.revokeNamed", { name: keyLabel(key) })}
                            onClick={() => setRevokeTarget(key)}
                          >
                            <Trash2 />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y border lg:hidden">
            {filtered.map((key) => (
              <article key={key.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {key.name || t("common.unnamedKey")}
                    </p>
                    <code className="text-xs text-muted-foreground">{key.key_prefix}</code>
                  </div>
                  <KeyStatus revokedAt={key.revoked_at} />
                </div>
                <div className="min-w-0 text-sm">
                  <p className="truncate">{key.owner_name || key.owner_email}</p>
                  {key.owner_name && (
                    <p className="truncate text-xs text-muted-foreground">{key.owner_email}</p>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-3 border-y py-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">{t("keys.requests")}</p>
                    <p className="font-medium tabular-nums">{key.task_count}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("common.failed")}</p>
                    <p className="font-medium tabular-nums">{key.failed_tasks}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">{t("adminKeys.storage")}</p>
                    <p className="font-medium tabular-nums">{formatBytes(key.storage_bytes)}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <HardDrive className="size-3.5 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">
                    {t("adminKeys.lastUsedAt", {
                      date: formatDate(key.last_used_at, t("common.never")),
                    })}
                  </span>
                  <div className="flex-1" />
                  <Link
                    to={historyUrl(key)}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    {t("users.viewTasks")}
                  </Link>
                  {!key.revoked_at && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-9 text-muted-foreground hover:text-destructive"
                      aria-label={t("keys.revokeNamed", { name: keyLabel(key) })}
                      onClick={() => setRevokeTarget(key)}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <Dialog open={Boolean(revokeTarget)} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("keys.revokeTitle")}</DialogTitle>
            <DialogDescription>
              {t("adminKeys.revokeDescription", {
                name: revokeTarget ? keyLabel(revokeTarget) : t("adminKeys.thisKey"),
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
