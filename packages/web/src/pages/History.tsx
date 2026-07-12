import dayjs from "dayjs";
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Search, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { batchDeleteTasks, deleteTask, getTasks, type TaskListResponse } from "../api.ts";

const STATUS_MAP: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  pending: { label: "Pending", variant: "secondary" },
  processing: { label: "Processing", variant: "outline" },
  completed: { label: "Completed", variant: "default" },
  failed: { label: "Failed", variant: "destructive" },
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const FILTERS = [
  { value: "", label: "All" },
  { value: "web", label: "Web" },
  { value: "api", label: "API" },
];

function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark
            // biome-ignore lint/suspicious/noArrayIndexKey: parts are derived from a stable regex split
            key={i}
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
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

export default function HistoryPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [data, setData] = useState<TaskListResponse | null>(null);
  const [page, setPage] = useState(1);
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [error, setError] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const search = useDebounce(searchInput, 350);

  // Load data whenever page/source/search changes
  useEffect(() => {
    let cancelled = false;
    const doLoad = async () => {
      setLoading(true);
      setError("");
      try {
        const res = await getTasks(page, 20, source || undefined, search || undefined);
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    doLoad();
    return () => {
      cancelled = true;
    };
  }, [page, source, search]);

  // Reset to page 1 and clear selection when search/source changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: search/source are intentional triggers
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [search, source]);

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this record?")) return;
    try {
      await deleteTask(id);
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      // Refresh current page
      const res = await getTasks(page, 20, source || undefined, search || undefined);
      setData(res);
      if (res.tasks.length === 0 && page > 1) {
        setPage(page - 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleBulkDelete = async () => {
    if (!confirm(`Delete ${selected.size} selected record(s)?`)) return;
    setBulkDeleting(true);
    setError("");
    try {
      await batchDeleteTasks([...selected]);
      setSelected(new Set());
      // Refresh and handle empty page
      const res = await getTasks(page, 20, source || undefined, search || undefined);
      setData(res);
      if (res.tasks.length === 0 && page > 1) {
        setPage(page - 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBulkDeleting(false);
    }
  };

  const tasks = data?.tasks ?? [];
  const allIds = tasks.map((t) => t.id);
  const allChecked = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someChecked = allIds.some((id) => selected.has(id)) && !allChecked;

  const toggleAll = () => {
    if (allChecked) {
      // All checked -> deselect all on this page
      setSelected((prev) => {
        const next = new Set(prev);
        allIds.forEach((id) => {
          next.delete(id);
        });
        return next;
      });
    } else {
      // None or some checked -> select all on this page
      setSelected((prev) => new Set([...prev, ...allIds]));
    }
  };

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const clearError = () => setError("");

  return (
    <div>
      {/* Header */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
            {isAdmin ? "Operations" : "Recognition"}
          </p>
          <h1 className="text-2xl font-semibold">Tasks</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {isAdmin
              ? "Review OCR work across all users and access channels."
              : "Review your web uploads and API recognition history."}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <Button
              key={f.value}
              variant={source === f.value ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setSource(f.value);
                setPage(1);
              }}
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>

      {/* Search bar */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <Input
          ref={searchRef}
          placeholder="Search by filename…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          className="pl-9 pr-9"
        />
        {searchInput && (
          <button
            type="button"
            aria-label="Clear task search"
            onClick={() => setSearchInput("")}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-center gap-2 mb-4 px-4 py-2.5 rounded-lg border border-destructive/30 bg-destructive/5 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-destructive"
            onClick={clearError}
          >
            Dismiss
          </Button>
        </div>
      )}

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="mb-3 flex items-center gap-3 rounded-lg border bg-muted/60 px-4 py-2.5">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => setSelected(new Set())}
          >
            Clear
          </Button>
          <div className="flex-1" />
          <Button
            variant="destructive"
            size="sm"
            disabled={bulkDeleting}
            onClick={handleBulkDelete}
            className="gap-1.5"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {bulkDeleting ? "Deleting…" : `Delete ${selected.size}`}
          </Button>
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : !data || tasks.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title={search ? "No results found" : "No records yet"}
          description={
            search ? `Nothing matched "${search}"` : "Upload a document and it will appear here"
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
                      aria-label="Select all"
                    />
                  </TableHead>
                  <TableHead>File</TableHead>
                  {isAdmin && <TableHead className="hidden lg:table-cell">User</TableHead>}
                  <TableHead className="hidden md:table-cell">Source</TableHead>
                  <TableHead className="hidden xl:table-cell">Backend</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden xl:table-cell">Size</TableHead>
                  <TableHead className="hidden sm:table-cell">Created</TableHead>
                  <TableHead className="w-10" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {tasks.map((t) => {
                  const status = STATUS_MAP[t.status] || STATUS_MAP.pending;
                  const isChecked = selected.has(t.id);
                  return (
                    <TableRow
                      key={t.id}
                      data-state={isChecked ? "selected" : undefined}
                      className={cn(isChecked && "bg-muted/40")}
                    >
                      <TableCell>
                        <Checkbox
                          checked={isChecked}
                          onCheckedChange={() => toggleOne(t.id)}
                          aria-label={`Select ${t.original_name}`}
                        />
                      </TableCell>
                      <TableCell className="max-w-[140px] font-medium sm:max-w-[260px]">
                        <Link
                          to={`/task/${t.id}`}
                          className="text-primary hover:underline truncate block"
                        >
                          <HighlightText text={t.original_name} query={search} />
                        </Link>
                        {search && t.snippet && (
                          <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 font-normal">
                            <HighlightText text={t.snippet} query={search} />
                          </p>
                        )}
                      </TableCell>
                      {isAdmin && (
                        <TableCell className="hidden lg:table-cell text-muted-foreground">
                          {t.owner_email || "—"}
                        </TableCell>
                      )}
                      <TableCell className="hidden md:table-cell">
                        <Badge
                          variant={t.source === "web" ? "secondary" : "outline"}
                          className="text-[11px]"
                        >
                          {t.source.toUpperCase()}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell text-muted-foreground">
                        {t.backend}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={status.variant}
                          className={cn(
                            t.status === "processing" && "border-warning text-warning",
                            t.status === "completed" && "border-success text-success bg-success/10",
                          )}
                        >
                          {status.label}
                          {t.status === "processing" &&
                            t.progress &&
                            (() => {
                              try {
                                const p = JSON.parse(t.progress) as { message?: string };
                                if (p.message)
                                  return <span className="ml-1 opacity-70">{p.message}</span>;
                              } catch {
                                /* ignore */
                              }
                              return null;
                            })()}
                        </Badge>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell text-muted-foreground">
                        {formatSize(t.file_size)}
                      </TableCell>
                      <TableCell className="hidden text-muted-foreground sm:table-cell">
                        {dayjs(t.created_at).format("MM-DD HH:mm")}
                      </TableCell>
                      <TableCell className="w-10">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label={`Delete ${t.original_name}`}
                          onClick={() => handleDelete(t.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {data.pagination.pages > 1 && (
            <div className="flex items-center justify-center gap-2 mt-4">
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                disabled={page <= 1}
                aria-label="Previous task page"
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="text-sm text-muted-foreground tabular-nums min-w-[60px] text-center">
                {page} / {data.pagination.pages}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="h-8 w-8"
                disabled={page >= data.pagination.pages}
                aria-label="Next task page"
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
