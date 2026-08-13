import { Ban, Loader2, LogOut } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { type AuthUser, useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/contexts/I18nContext";

export function homePathFor(user: Pick<AuthUser, "role">): "/admin" | "/upload" {
  return user.role === "admin" ? "/admin" : "/upload";
}

function RouteLoading() {
  const { t } = useI18n();
  return (
    <div
      className="flex min-h-[50vh] items-center justify-center gap-2 text-sm text-muted-foreground"
      role="status"
    >
      <Loader2 className="size-4 animate-spin" />
      {t("auth.loadingSession")}
    </div>
  );
}

function AccountBlocked() {
  const { logout } = useAuth();
  const { t } = useI18n();
  return (
    <main className="flex min-h-[calc(100vh-3.5rem)] items-center justify-center p-6">
      <div className="w-full max-w-sm border p-6 text-center">
        <Ban className="mx-auto size-7 text-destructive" />
        <h1 className="mt-4 text-lg font-semibold">{t("auth.accountUnavailable")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("auth.accountDisabled")}</p>
        <Button variant="outline" className="mt-5" onClick={() => void logout()}>
          <LogOut />
          {t("account.signOut")}
        </Button>
      </div>
    </main>
  );
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return <RouteLoading />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.banned) return <AccountBlocked />;
  return children;
}

export function AdminRoute({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return <RouteLoading />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  if (user.banned) return <AccountBlocked />;
  if (user.role !== "admin") return <Navigate to={homePathFor(user)} replace />;
  return children;
}

export function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  if (isLoading) return <RouteLoading />;
  if (user?.banned) return <AccountBlocked />;
  if (user) return <Navigate to={homePathFor(user)} replace />;
  return children;
}

export function RoleHome() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={homePathFor(user)} replace />;
}
