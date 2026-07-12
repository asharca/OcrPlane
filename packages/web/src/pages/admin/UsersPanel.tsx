import dayjs from "dayjs";
import { KeyRound, RefreshCw, Search, ShieldCheck, UserRound, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type AdminUser, getAdminUsers } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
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

type RoleFilter = "all" | "user" | "admin";

function formatDate(value: string | null, fallback = "Never"): string {
  return value ? dayjs(value).format("YYYY-MM-DD HH:mm") : fallback;
}

function UserIdentity({ user }: { user: AdminUser }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium">{user.name || "Unnamed user"}</p>
      <p className="truncate text-xs text-muted-foreground">{user.email}</p>
    </div>
  );
}

function RoleBadge({ role }: { role: AdminUser["role"] }) {
  return (
    <Badge variant={role === "admin" ? "default" : "secondary"}>
      {role === "admin" ? <ShieldCheck /> : <UserRound />}
      {role === "admin" ? "Admin" : "User"}
    </Badge>
  );
}

export function UsersPanel() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await getAdminUsers();
      setUsers(result.users);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load users");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const filtered = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return users.filter((user) => {
      if (role !== "all" && user.role !== role) return false;
      if (!normalizedQuery) return true;
      return `${user.name || ""} ${user.email}`.toLowerCase().includes(normalizedQuery);
    });
  }, [query, role, users]);

  if (loading) return <LoadingSkeleton rows={7} />;
  if (error && users.length === 0) {
    return <ErrorState title="Users unavailable" description={error} retry={loadUsers} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="font-medium">Users</h2>
          <p className="text-sm text-muted-foreground">
            {total.toLocaleString()} registered accounts
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Search users"
              placeholder="Search name or email"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 pl-9"
            />
          </div>
          <fieldset className="flex gap-1">
            <legend className="sr-only">Filter users by role</legend>
            {(["all", "user", "admin"] as const).map((value) => (
              <Button
                key={value}
                type="button"
                variant={role === value ? "default" : "outline"}
                className="h-9 flex-1 capitalize sm:flex-none"
                aria-pressed={role === value}
                onClick={() => setRole(value)}
              >
                {value}
              </Button>
            ))}
          </fieldset>
          <Button
            variant="outline"
            size="icon"
            className="size-9"
            aria-label="Refresh users"
            onClick={() => void loadUsers()}
          >
            <RefreshCw />
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title={query || role !== "all" ? "No matching users" : "No users"}
          description={query || role !== "all" ? "Adjust the current filters." : undefined}
        />
      ) : (
        <>
          <div className="hidden overflow-hidden border md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead className="text-right">Keys</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                  <TableHead>Last task</TableHead>
                  <TableHead>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell className="max-w-[22rem]">
                      <UserIdentity user={user} />
                    </TableCell>
                    <TableCell>
                      <RoleBadge role={user.role} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{user.active_keys}</TableCell>
                    <TableCell className="text-right tabular-nums">{user.task_count}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(user.last_task_at)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(user.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y border md:hidden">
            {filtered.map((user) => (
              <article key={user.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <UserIdentity user={user} />
                  <RoleBadge role={user.role} />
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-3.5 text-muted-foreground" />
                    <span>{user.active_keys} keys</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Tasks </span>
                    <span className="tabular-nums">{user.task_count}</span>
                  </div>
                  <div className="col-span-2 text-xs text-muted-foreground">
                    Last task {formatDate(user.last_task_at).toLowerCase()}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
