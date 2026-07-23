import dayjs from "dayjs";
import {
  Ban,
  ExternalLink,
  KeyRound,
  MoreHorizontal,
  RefreshCw,
  RotateCcwKey,
  Search,
  ShieldCheck,
  ShieldOff,
  UserRound,
  Users,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { type AdminUser, getAdminUsers, resetAdminUserPassword, updateAdminUser } from "@/api";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { FormField } from "@/components/ui/form-field";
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

type RoleFilter = "all" | "user" | "admin";
type StatusFilter = "all" | "active" | "banned";

interface PendingAction {
  user: AdminUser;
  updates: { role?: "user" | "admin"; banned?: boolean };
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
}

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

function StatusBadge({ banned }: { banned: boolean }) {
  return <Badge variant={banned ? "destructive" : "outline"}>{banned ? "Banned" : "Active"}</Badge>;
}

function taskUrl(user: AdminUser): string {
  return `/history?user_id=${encodeURIComponent(user.id)}`;
}

function userAction(user: AdminUser, kind: "role" | "ban"): PendingAction {
  if (kind === "role") {
    const promote = user.role !== "admin";
    return {
      user,
      updates: { role: promote ? "admin" : "user" },
      title: promote ? "Promote user" : "Remove administrator access",
      description: promote
        ? `${user.email} will be able to manage all users, keys, tasks, and system configuration.`
        : `${user.email} will lose access to administrator controls.`,
      confirmLabel: promote ? "Make administrator" : "Set as user",
      destructive: !promote,
    };
  }

  const ban = !user.banned;
  return {
    user,
    updates: { banned: ban },
    title: ban ? "Ban user" : "Restore user access",
    description: ban
      ? `${user.email} will be signed out and their API keys will stop authenticating.`
      : `${user.email} will be able to sign in and use active API keys again.`,
    confirmLabel: ban ? "Ban user" : "Unban user",
    destructive: ban,
  };
}

function UserActions({
  user,
  onAction,
  onResetPassword,
}: {
  user: AdminUser;
  onAction: (action: PendingAction) => void;
  onResetPassword: (user: AdminUser) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Manage ${user.email}`}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-8")}
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onClick={() => onResetPassword(user)}>
          <RotateCcwKey />
          Reset password
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => onAction(userAction(user, "role"))}>
          {user.role === "admin" ? <ShieldOff /> : <ShieldCheck />}
          {user.role === "admin" ? "Set as user" : "Make administrator"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className={user.banned ? undefined : "text-destructive"}
          onClick={() => onAction(userAction(user, "ban"))}
        >
          {user.banned ? <UserRound /> : <Ban />}
          {user.banned ? "Unban user" : "Ban user"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PasswordResetDialog({
  user,
  onClose,
  onSuccess,
}: {
  user: AdminUser | null;
  onClose: () => void;
  onSuccess: (user: AdminUser) => void;
}) {
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const close = () => {
    if (submitting) return;
    setNewPassword("");
    setConfirmation("");
    setError("");
    onClose();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!user) return;
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmation) {
      setError("Passwords do not match");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      await resetAdminUserPassword(user.id, newPassword);
      onSuccess(user);
      setNewPassword("");
      setConfirmation("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={Boolean(user)} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="contents">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              Set a new password for {user?.email}. Their active web sessions will be signed out.
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-4">
            <FormField label="New password" htmlFor="admin-new-password">
              <Input
                id="admin-new-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                disabled={submitting}
              />
            </FormField>
            <FormField label="Confirm password" htmlFor="admin-confirm-password">
              <Input
                id="admin-confirm-password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                required
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                disabled={submitting}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Reset password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function UsersPanel() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<AdminUser | null>(null);
  const [updating, setUpdating] = useState(false);
  const [notice, setNotice] = useState("");

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotice("");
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
      if (status === "active" && user.banned) return false;
      if (status === "banned" && !user.banned) return false;
      if (!normalizedQuery) return true;
      return `${user.name || ""} ${user.email}`.toLowerCase().includes(normalizedQuery);
    });
  }, [query, role, status, users]);

  const confirmAction = async () => {
    if (!pendingAction) return;
    setUpdating(true);
    setError("");
    try {
      const updated = await updateAdminUser(pendingAction.user.id, pendingAction.updates);
      setUsers((current) => current.map((user) => (user.id === updated.id ? updated : user)));
      setPendingAction(null);
      setNotice("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user");
      setPendingAction(null);
    } finally {
      setUpdating(false);
    }
  };

  if (loading) return <LoadingSkeleton rows={7} />;
  if (error && users.length === 0) {
    return <ErrorState title="Users unavailable" description={error} retry={loadUsers} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h2 className="font-medium">Users</h2>
          <p className="text-sm text-muted-foreground">
            {total.toLocaleString()} registered accounts
          </p>
        </div>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-[minmax(14rem,1fr)_auto_auto_auto]">
          <div className="relative min-w-0">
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
            {(
              [
                { value: "all", label: "All roles" },
                { value: "user", label: "Users" },
                { value: "admin", label: "Admins" },
              ] as const
            ).map(({ value, label }) => (
              <Button
                key={value}
                type="button"
                variant={role === value ? "default" : "outline"}
                className="h-9 flex-1 capitalize"
                aria-pressed={role === value}
                onClick={() => setRole(value)}
              >
                {label}
              </Button>
            ))}
          </fieldset>
          <fieldset className="flex gap-1">
            <legend className="sr-only">Filter users by status</legend>
            {(
              [
                { value: "all", label: "All status" },
                { value: "active", label: "Active" },
                { value: "banned", label: "Banned" },
              ] as const
            ).map(({ value, label }) => (
              <Button
                key={value}
                type="button"
                variant={status === value ? "secondary" : "outline"}
                className="h-9 flex-1 capitalize"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
              >
                {label}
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

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          icon={Users}
          title={query || role !== "all" || status !== "all" ? "No matching users" : "No users"}
          description={
            query || role !== "all" || status !== "all" ? "Adjust the current filters." : undefined
          }
        />
      ) : (
        <>
          <div className="hidden overflow-hidden border lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Keys</TableHead>
                  <TableHead className="text-right">Tasks</TableHead>
                  <TableHead>Last task</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="w-20" />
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
                    <TableCell>
                      <StatusBadge banned={user.banned} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{user.active_keys}</TableCell>
                    <TableCell className="text-right tabular-nums">{user.task_count}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(user.last_task_at)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDate(user.created_at)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Link
                          to={taskUrl(user)}
                          aria-label={`View tasks for ${user.email}`}
                          className={cn(
                            buttonVariants({ variant: "ghost", size: "icon" }),
                            "size-8",
                          )}
                        >
                          <ExternalLink />
                        </Link>
                        {user.id !== currentUser?.id && (
                          <UserActions
                            user={user}
                            onAction={setPendingAction}
                            onResetPassword={setPasswordTarget}
                          />
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="divide-y border lg:hidden">
            {filtered.map((user) => (
              <article key={user.id} className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <UserIdentity user={user} />
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <RoleBadge role={user.role} />
                    <StatusBadge banned={user.banned} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 border-y py-3 text-sm">
                  <div className="flex items-center gap-2">
                    <KeyRound className="size-3.5 text-muted-foreground" />
                    <span>{user.active_keys} active keys</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Tasks </span>
                    <span className="tabular-nums">{user.task_count}</span>
                  </div>
                  <div className="col-span-2 text-xs text-muted-foreground">
                    Last task {formatDate(user.last_task_at).toLowerCase()}
                  </div>
                </div>
                <div className="flex items-center justify-end gap-2">
                  <Link
                    to={taskUrl(user)}
                    className={buttonVariants({ variant: "outline", size: "sm" })}
                  >
                    View tasks
                  </Link>
                  {user.id !== currentUser?.id && (
                    <UserActions
                      user={user}
                      onAction={setPendingAction}
                      onResetPassword={setPasswordTarget}
                    />
                  )}
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => !open && setPendingAction(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pendingAction?.title}</DialogTitle>
            <DialogDescription>{pendingAction?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingAction(null)} disabled={updating}>
              Cancel
            </Button>
            <Button
              variant={pendingAction?.destructive ? "destructive" : "default"}
              onClick={() => void confirmAction()}
              loading={updating}
            >
              {pendingAction?.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PasswordResetDialog
        user={passwordTarget}
        onClose={() => setPasswordTarget(null)}
        onSuccess={(user) => {
          setError("");
          setNotice(`Password reset for ${user.email}`);
        }}
      />
    </div>
  );
}
