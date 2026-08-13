import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Search, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  type AdminApiKey,
  type ApiKey,
  batchDeleteTasks,
  deleteTask,
  getAdminApiKeys,
  getAdminUsers,
  getTasks,
  listApiKeys,
  type OcrTask,
  type TaskFilters,
  type TaskListResponse,
} from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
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
import { useAuth } from "@/contexts/AuthContext";
import { type MessageKey, useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";

const STATUS_MAP: Record<
  string,
  { label: MessageKey; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  pending: { label: "common.pending", variant: "secondary" },
  processing: { label: "common.processing", variant: "outline" },
  completed: { label: "common.completed", variant: "default" },
  failed: { label: "common.failed", variant: "destructive" },
};

const SOURCES = [
  { value: "", label: "history.sourceAll" },
  { value: "web", label: "history.sourceWeb" },
  { value: "api", label: "history.sourceApi" },
] as const;

const TASK_STATUSES = ["pending", "processing", "completed", "failed"] as const;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <mark
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived from a stable regex split
            key={index}
            className="search-highlight"
          >
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [delay, value]);
  return debounced;
}

function Credential({ task, compact = false }: { task: OcrTask; compact?: boolean }) {
  const { t } = useI18n();
  if (task.source === "web") {
    return (
      <span className={cn(compact && "text-xs text-muted-foreground")}>
        {t("history.webUpload")}
      </span>
    );
  }
  if (!task.api_key) {
    return (
      <span className={cn("text-muted-foreground", compact && "text-xs")}>
        {t("history.legacyApi")}
      </span>
    );
  }
  return (
    <div className="min-w-0">
      <p className={cn("truncate", compact ? "text-xs text-muted-foreground" : "text-sm")}>
        {task.api_key.name || t("common.unnamedKey")}
        {task.api_key.revoked_at && t("history.revokedSuffix")}
      </p>
      {!compact && <code className="text-xs text-muted-foreground">{task.api_key.key_prefix}</code>}
    </div>
  );
}

function isTaskStatus(value: string): value is OcrTask["status"] {
  return TASK_STATUSES.includes(value as OcrTask["status"]);
}

export default function HistoryPage() {
  const { user } = useAuth();
  const { locale, t } = useI18n();
  const isAdmin = user?.role === "admin";
  const [searchParams, setSearchParams] = useSearchParams();
  const [data, setData] = useState<TaskListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(() => searchParams.get("search") || "");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [error, setError] = useState("");
  const [keys, setKeys] = useState<Array<ApiKey | AdminApiKey>>([]);
  const [users, setUsers] = useState<Array<{ id: string; name: string | null; email: string }>>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  const source =
    searchParams.get("source") === "web" || searchParams.get("source") === "api"
      ? (searchParams.get("source") as "web" | "api")
      : "";
  const rawStatus = searchParams.get("status") || "";
  const status = isTaskStatus(rawStatus) ? rawStatus : "";
  const apiKeyId = searchParams.get("api_key_id") || "";
  const userId = isAdmin ? searchParams.get("user_id") || "" : "";
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const search = useDebounce(searchInput, 350).trim();

  const setFilter = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(searchParams);
      if (value) next.set(key, value);
      else next.delete(key);
      next.delete("page");
      if (key === "source" && value === "web") next.delete("api_key_id");
      if (key === "user_id") next.delete("api_key_id");
      setSearchParams(next, { replace: true });
      setSelected(new Set());
    },
    [searchParams, setSearchParams],
  );

  const setPage = (nextPage: number) => {
    const next = new URLSearchParams(searchParams);
    if (nextPage <= 1) next.delete("page");
    else next.set("page", String(nextPage));
    setSearchParams(next, { replace: true });
    setSelected(new Set());
  };

  useEffect(() => {
    const current = searchParams.get("search") || "";
    if (current === search) return;
    const next = new URLSearchParams(searchParams);
    if (search) next.set("search", search);
    else next.delete("search");
    next.delete("page");
    setSearchParams(next, { replace: true });
    setSelected(new Set());
  }, [search, searchParams, setSearchParams]);

  useEffect(() => {
    let cancelled = false;
    const loadOptions = async () => {
      try {
        if (isAdmin) {
          const [userResult, keyResult] = await Promise.all([getAdminUsers(), getAdminApiKeys()]);
          if (!cancelled) {
            setUsers(userResult.users);
            setKeys(keyResult.keys);
          }
        } else {
          const ownKeys = await listApiKeys(true);
          if (!cancelled) setKeys(ownKeys);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t("history.loadFiltersFailed"));
        }
      }
    };
    void loadOptions();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, t]);

  const filters = useMemo<TaskFilters>(
    () => ({
      source: source || undefined,
      status: status || undefined,
      api_key_id: apiKeyId || undefined,
      user_id: userId || undefined,
      search: search || undefined,
    }),
    [apiKeyId, search, source, status, userId],
  );

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await getTasks(page, 20, filters));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("history.loadFailed"));
    } finally {
      setLoading(false);
    }
  }, [filters, page, t]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const availableKeys = useMemo(() => {
    if (!isAdmin || !userId) return keys;
    return keys.filter((key) => "owner_id" in key && key.owner_id === userId);
  }, [isAdmin, keys, userId]);

  const handleDelete = async (id: string) => {
    if (!confirm(t("history.confirmDelete"))) return;
    try {
      await deleteTask(id);
      setSelected((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
      const refreshed = await getTasks(page, 20, filters);
      setData(refreshed);
      if (refreshed.tasks.length === 0 && page > 1) setPage(page - 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("history.deleteFailed"));
    }
  };

  const handleBulkDelete = async () => {
    if (!confirm(t("history.confirmDeleteCount", { count: selected.size }))) return;
    setBulkDeleting(true);
    setError("");
    try {
      await batchDeleteTasks([...selected]);
      setSelected(new Set());
      const refreshed = await getTasks(page, 20, filters);
      setData(refreshed);
      if (refreshed.tasks.length === 0 && page > 1) setPage(page - 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("history.deleteFailed"));
    } finally {
      setBulkDeleting(false);
    }
  };

  const tasks = data?.tasks ?? [];
  const allIds = tasks.map((task) => task.id);
  const allChecked = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someChecked = allIds.some((id) => selected.has(id)) && !allChecked;

  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allChecked) {
        allIds.forEach((id) => {
          next.delete(id);
        });
      } else {
        allIds.forEach((id) => {
          next.add(id);
        });
      }
      return next;
    });
  };

  const toggleOne = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            {isAdmin ? t("history.operations") : t("history.recognition")}
          </p>
          <h1 className="text-2xl font-semibold">{t("history.title")}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {isAdmin ? t("history.adminDescription") : t("history.userDescription")}
          </p>
        </div>
        <fieldset className="flex flex-wrap gap-1">
          <legend className="sr-only">{t("history.filterChannel")}</legend>
          {SOURCES.map((item) => (
            <Button
              key={item.value}
              variant={source === item.value ? "default" : "outline"}
              size="sm"
              aria-pressed={source === item.value}
              onClick={() => setFilter("source", item.value)}
            >
              {t(item.label)}
            </Button>
          ))}
        </fieldset>
      </div>

      <div
        className={cn(
          "mb-4 grid gap-2 md:grid-cols-2",
          isAdmin
            ? "xl:grid-cols-[minmax(16rem,1fr)_minmax(11rem,14rem)_minmax(12rem,16rem)_minmax(10rem,13rem)]"
            : "xl:grid-cols-[minmax(16rem,1fr)_minmax(12rem,16rem)_minmax(10rem,13rem)]",
        )}
      >
        <div className="relative min-w-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            type="search"
            aria-label={t("history.searchAria")}
            placeholder={t("history.searchPlaceholder")}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            className="h-9 pl-9 pr-9"
          />
          {searchInput && (
            <button
              type="button"
              aria-label={t("history.clearSearch")}
              onClick={() => setSearchInput("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        {isAdmin && (
          <Select
            value={userId || "all"}
            onValueChange={(value) => setFilter("user_id", value === "all" ? "" : value || "")}
          >
            <SelectTrigger className="h-9 w-full" aria-label={t("history.filterUser")}>
              <SelectValue>
                {userId
                  ? users.find((account) => account.id === userId)?.name ||
                    users.find((account) => account.id === userId)?.email ||
                    t("history.selectedUser")
                  : t("history.allUsers")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("history.allUsers")}</SelectItem>
              {users.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.name || account.email}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select
          value={apiKeyId || "all"}
          disabled={source === "web"}
          onValueChange={(value) => {
            const nextValue = value === "all" ? "" : value || "";
            const next = new URLSearchParams(searchParams);
            if (nextValue) {
              next.set("api_key_id", nextValue);
              next.set("source", "api");
            } else {
              next.delete("api_key_id");
            }
            next.delete("page");
            setSearchParams(next, { replace: true });
            setSelected(new Set());
          }}
        >
          <SelectTrigger className="h-9 w-full" aria-label={t("history.filterKey")}>
            <SelectValue>
              {apiKeyId === "none"
                ? t("history.legacyApiNoKey")
                : availableKeys.find((key) => key.id === apiKeyId)?.name ||
                  availableKeys.find((key) => key.id === apiKeyId)?.key_prefix ||
                  t("history.allKeys")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("history.allKeys")}</SelectItem>
            <SelectItem value="none">{t("history.legacyApiNoKey")}</SelectItem>
            {availableKeys.map((key) => (
              <SelectItem key={key.id} value={key.id}>
                {key.name || t("common.unnamedKey")} · {key.key_prefix}
                {isAdmin && "owner_email" in key ? ` · ${key.owner_email}` : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={status || "all"}
          onValueChange={(value) => setFilter("status", value === "all" ? "" : value || "")}
        >
          <SelectTrigger className="h-9 w-full" aria-label={t("history.filterStatus")}>
            <SelectValue>
              {status ? t(STATUS_MAP[status].label) : t("history.allStatuses")}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("history.allStatuses")}</SelectItem>
            {TASK_STATUSES.map((value) => (
              <SelectItem key={value} value={value}>
                {t(STATUS_MAP[value].label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-2 border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive"
            onClick={() => setError("")}
          >
            {t("common.dismiss")}
          </Button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="mb-3 flex items-center gap-3 border bg-muted/60 px-4 py-2.5">
          <span className="text-sm font-medium">
            {t("history.selected", { count: selected.size })}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
            {t("common.clear")}
          </Button>
          <div className="flex-1" />
          <Button
            variant="destructive"
            size="sm"
            loading={bulkDeleting}
            onClick={() => void handleBulkDelete()}
          >
            {!bulkDeleting && <Trash2 />}
            {t("history.deleteCount", { count: selected.size })}
          </Button>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : !data || tasks.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={
            search || source || status || apiKeyId || userId
              ? t("history.noMatches")
              : t("history.noRecords")
          }
          description={
            search || source || status || apiKeyId || userId
              ? t("history.adjustFilters")
              : t("history.uploadHint")
          }
        />
      ) : (
        <>
          <div className="overflow-hidden border">
            <Table className="table-fixed sm:table-auto">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allChecked}
                      indeterminate={someChecked}
                      onCheckedChange={toggleAll}
                      aria-label={t("history.selectAll")}
                    />
                  </TableHead>
                  <TableHead>{t("history.file")}</TableHead>
                  {isAdmin && (
                    <TableHead className="hidden lg:table-cell">{t("common.user")}</TableHead>
                  )}
                  <TableHead className="hidden md:table-cell">{t("history.credential")}</TableHead>
                  <TableHead>{t("common.status")}</TableHead>
                  <TableHead className="hidden xl:table-cell">{t("history.size")}</TableHead>
                  <TableHead className="hidden sm:table-cell">{t("common.created")}</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {tasks.map((task) => {
                  const taskStatus = STATUS_MAP[task.status] || STATUS_MAP.pending;
                  const checked = selected.has(task.id);
                  return (
                    <TableRow
                      key={task.id}
                      data-state={checked ? "selected" : undefined}
                      className={cn(checked && "bg-muted/40")}
                    >
                      <TableCell>
                        <Checkbox
                          checked={checked}
                          onCheckedChange={() => toggleOne(task.id)}
                          aria-label={t("history.selectFile", { name: task.original_name })}
                        />
                      </TableCell>
                      <TableCell className="max-w-[140px] font-medium sm:max-w-[260px]">
                        <Link
                          to={`/task/${task.id}`}
                          className="block truncate text-primary hover:underline"
                        >
                          <HighlightText text={task.original_name} query={search} />
                        </Link>
                        <p className="mt-0.5 truncate text-xs font-normal text-muted-foreground">
                          {task.ocr_provider === "unlimited-ocr-vllm" ? "Unlimited-OCR" : "MineRU"}
                          {` · ${task.ocr_model || task.backend}`}
                        </p>
                        {isAdmin && (
                          <p className="mt-0.5 truncate text-xs font-normal text-muted-foreground lg:hidden">
                            {task.owner_email || t("history.deletedUser")}
                          </p>
                        )}
                        <div className="mt-0.5 md:hidden">
                          <Credential task={task} compact />
                        </div>
                        {search && task.snippet && (
                          <p className="mt-0.5 line-clamp-2 text-xs font-normal text-muted-foreground">
                            <HighlightText text={task.snippet} query={search} />
                          </p>
                        )}
                      </TableCell>
                      {isAdmin && (
                        <TableCell className="hidden max-w-56 truncate text-muted-foreground lg:table-cell">
                          {task.owner_email || t("history.deletedUser")}
                        </TableCell>
                      )}
                      <TableCell className="hidden md:table-cell">
                        <Credential task={task} />
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={taskStatus.variant}
                          className={cn(
                            task.status === "processing" && "border-warning text-warning",
                            task.status === "completed" &&
                              "border-success bg-success/10 text-success",
                          )}
                        >
                          {t(taskStatus.label)}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground xl:table-cell">
                        {formatSize(task.file_size)}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {new Intl.DateTimeFormat(locale, {
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        }).format(new Date(task.created_at))}
                      </TableCell>
                      <TableCell className="w-10">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-muted-foreground hover:text-destructive"
                          aria-label={t("history.deleteFile", { name: task.original_name })}
                          onClick={() => void handleDelete(task.id)}
                        >
                          <Trash2 />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {data.pagination.pages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-2">
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                disabled={page <= 1}
                aria-label={t("history.previousPage")}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
              <span className="min-w-16 text-center text-sm tabular-nums text-muted-foreground">
                {page} / {data.pagination.pages}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-8"
                disabled={page >= data.pagination.pages}
                aria-label={t("history.nextPage")}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
