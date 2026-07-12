import {
  CheckCircle2,
  CircleDashed,
  Clock3,
  Database,
  History,
  KeyRound,
  RefreshCw,
  Upload,
  Users,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { type AdminOverview, getAdminOverview } from "@/api";
import { Button, buttonVariants } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${unit}`;
}

const TASK_STATES = [
  { key: "pending", label: "Pending", icon: Clock3, color: "bg-muted-foreground" },
  { key: "processing", label: "Processing", icon: CircleDashed, color: "bg-warning" },
  { key: "completed", label: "Completed", icon: CheckCircle2, color: "bg-success" },
  { key: "failed", label: "Failed", icon: XCircle, color: "bg-destructive" },
] as const;

export function OverviewPanel() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setOverview(await getAdminOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load system overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  if (loading) return <LoadingSkeleton rows={5} />;
  if (error || !overview) {
    return <ErrorState title="Overview unavailable" description={error} retry={loadOverview} />;
  }

  const inFlight = overview.tasks.pending + overview.tasks.processing;

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-medium">System totals</h2>
          <p className="text-sm text-muted-foreground">Current service inventory</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void loadOverview()}>
          <RefreshCw />
          Refresh
        </Button>
      </div>

      <section
        aria-label="System totals"
        className="grid grid-cols-2 divide-x divide-y border-y sm:grid-cols-4 sm:divide-y-0"
      >
        <Metric icon={Users} label="Users" value={overview.users.toLocaleString()} />
        <Metric icon={KeyRound} label="Active keys" value={overview.active_keys.toLocaleString()} />
        <Metric icon={History} label="Tasks" value={overview.tasks.total.toLocaleString()} />
        <Metric icon={Database} label="Storage" value={formatBytes(overview.storage_bytes)} />
      </section>

      <section aria-labelledby="task-state-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 id="task-state-heading" className="font-medium">
              Task state
            </h2>
            <p className="text-sm text-muted-foreground">
              {inFlight === 0
                ? "No work currently queued"
                : `${inFlight} task${inFlight === 1 ? "" : "s"} in flight`}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/upload" className={cn(buttonVariants({ variant: "outline" }), "h-9")}>
              <Upload />
              Upload
            </Link>
            <Link to="/history" className={cn(buttonVariants({ variant: "default" }), "h-9")}>
              <History />
              Open tasks
            </Link>
          </div>
        </div>

        <div className="overflow-hidden border">
          <div
            className="flex h-2 bg-muted"
            role="img"
            aria-label={`${overview.tasks.completed} completed, ${overview.tasks.failed} failed, ${overview.tasks.processing} processing, ${overview.tasks.pending} pending`}
          >
            {TASK_STATES.map(({ key, color }) => {
              const value = overview.tasks[key];
              const width = overview.tasks.total > 0 ? (value / overview.tasks.total) * 100 : 0;
              return <span key={key} className={color} style={{ width: `${width}%` }} />;
            })}
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4">
            {TASK_STATES.map(({ key, label, icon: Icon, color }, index) => (
              <div
                key={key}
                className={cn(
                  "flex items-center gap-3 border-b px-4 py-4 last:border-b-0 sm:border-r",
                  index >= 2 && "sm:border-b-0",
                  index === 1 && "sm:border-r-0 lg:border-r",
                  index === 3 && "sm:border-r-0",
                )}
              >
                <span
                  className={cn("flex size-8 items-center justify-center text-background", color)}
                >
                  <Icon className="size-4" />
                </span>
                <div>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {overview.tasks[key].toLocaleString()}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Users;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 px-4 py-5">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="truncate text-xl font-semibold tabular-nums">{value}</p>
      </div>
    </div>
  );
}
