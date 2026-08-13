import {
  BookOpen,
  ChevronDown,
  ExternalLink,
  History,
  KeyRound,
  LayoutDashboard,
  LogOut,
  ScanText,
  Upload,
} from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { Link, NavLink, Route, Routes } from "react-router-dom";
import {
  AdminRoute,
  homePathFor,
  ProtectedRoute,
  PublicOnlyRoute,
  RoleHome,
} from "@/components/auth/RouteGuards";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useAuth } from "@/contexts/AuthContext";
import { type MessageKey, useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";
import { APP_REPOSITORY } from "@/settings";
import LoginPage from "./pages/Login";
import RegisterPage from "./pages/Register";

const AdminPage = lazy(() => import("./pages/admin/AdminPage"));
const HistoryPage = lazy(() => import("./pages/History"));
const KeysPage = lazy(() => import("./pages/Keys"));
const TaskDetail = lazy(() => import("./pages/TaskDetail"));
const UploadPage = lazy(() => import("./pages/Upload"));

interface NavigationItem {
  to: string;
  label: MessageKey;
  icon: typeof Upload;
  end?: boolean;
}

const USER_NAV: NavigationItem[] = [
  { to: "/upload", label: "nav.upload", icon: Upload },
  { to: "/history", label: "nav.history", icon: History },
  { to: "/keys", label: "nav.apiKeys", icon: KeyRound },
];
const ADMIN_NAV: NavigationItem[] = [
  { to: "/admin", label: "nav.operations", icon: LayoutDashboard },
  { to: "/upload", label: "nav.upload", icon: Upload },
  { to: "/history", label: "nav.tasks", icon: History },
  { to: "/keys", label: "nav.apiKeys", icon: KeyRound },
];

function Navigation({ items, mobile = false }: { items: NavigationItem[]; mobile?: boolean }) {
  const { t } = useI18n();
  return (
    <nav
      aria-label={t("nav.primary")}
      className={cn("items-center gap-1", mobile ? "grid w-full" : "hidden md:flex")}
      style={
        mobile ? { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` } : undefined
      }
    >
      {items.map(({ to, label, icon: Icon, end }) => {
        const translatedLabel = t(label);
        return (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                buttonVariants({ variant: isActive ? "secondary" : "ghost" }),
                mobile ? "h-11 min-w-0 flex-col gap-0.5 px-1 text-xs" : "h-9 gap-2 px-3",
                !isActive && "text-muted-foreground",
              )
            }
          >
            <Icon className="size-4" />
            <span className="max-w-full truncate">
              {mobile && label === "nav.apiKeys" ? t("common.keys") : translatedLabel}
            </span>
          </NavLink>
        );
      })}
    </nav>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  const initial = (user.name || user.email).charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("account.openMenu")}
        className="flex h-9 items-center gap-2 border bg-background px-2 text-sm transition-colors hover:bg-muted aria-expanded:bg-muted"
      >
        <span className="flex size-6 items-center justify-center bg-foreground text-xs font-semibold text-background">
          {initial}
        </span>
        <span className="hidden max-w-40 truncate lg:block">{user.name || user.email}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>
          <span className="block max-w-64 truncate text-foreground">{user.email}</span>
          <span className="mt-0.5 block uppercase">
            {user.role === "admin" ? t("account.administrator") : t("account.user")}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => window.open("/docs", "_blank", "noopener,noreferrer")}>
          <BookOpen />
          {t("account.apiReference")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => window.open(APP_REPOSITORY.url, "_blank", "noopener,noreferrer")}
        >
          <ExternalLink />
          {APP_REPOSITORY.name}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void logout()}>
          <LogOut />
          {t("account.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AppHeader() {
  const { user } = useAuth();
  const { t } = useI18n();
  if (!user) return null;
  const items = user.role === "admin" ? ADMIN_NAV : USER_NAV;

  return (
    <header className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-5 px-4 sm:px-6">
        <Link
          to={homePathFor(user)}
          className="flex shrink-0 items-center gap-2.5"
          aria-label={t("nav.home")}
        >
          <span className="flex size-8 items-center justify-center bg-foreground text-background">
            <ScanText className="size-4" />
          </span>
          <span className="text-sm font-semibold">OcrPlane</span>
        </Link>
        <Navigation items={items} />
        <div className="ml-auto flex items-center gap-2">
          <a
            href={APP_REPOSITORY.url}
            target="_blank"
            rel="noreferrer"
            aria-label={t("common.projectRepository")}
            title={APP_REPOSITORY.url}
            className={cn(
              buttonVariants({ variant: "ghost" }),
              "hidden h-9 gap-2 px-2 text-muted-foreground md:inline-flex",
            )}
          >
            <ExternalLink className="size-4" />
            <span className="hidden xl:inline">{APP_REPOSITORY.name}</span>
          </a>
          <LanguageToggle />
          <ThemeToggle />
          <UserMenu />
        </div>
      </div>
      <div className="border-t px-2 py-1.5 md:hidden">
        <Navigation items={items} mobile />
      </div>
    </header>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 sm:py-8">
      {children}
    </main>
  );
}

function RouteFallback() {
  const { t } = useI18n();
  return (
    <div
      className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground"
      role="status"
    >
      {t("common.loadingWorkspace")}
    </div>
  );
}

export default function App() {
  const { user } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {user && <AppHeader />}
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route
            path="/login"
            element={
              <PublicOnlyRoute>
                <LoginPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/register"
            element={
              <PublicOnlyRoute>
                <RegisterPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <RoleHome />
              </ProtectedRoute>
            }
          />
          <Route
            path="/keys"
            element={
              <ProtectedRoute>
                <Page>
                  <KeysPage />
                </Page>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <Page>
                  <AdminPage />
                </Page>
              </AdminRoute>
            }
          />
          <Route
            path="/upload"
            element={
              <ProtectedRoute>
                <Page>
                  <UploadPage />
                </Page>
              </ProtectedRoute>
            }
          />
          <Route
            path="/history"
            element={
              <ProtectedRoute>
                <Page>
                  <HistoryPage />
                </Page>
              </ProtectedRoute>
            }
          />
          <Route
            path="/task/:id"
            element={
              <ProtectedRoute>
                <main className="w-full flex-1">
                  <TaskDetail />
                </main>
              </ProtectedRoute>
            }
          />
          <Route
            path="*"
            element={
              <ProtectedRoute>
                <RoleHome />
              </ProtectedRoute>
            }
          />
        </Routes>
      </Suspense>
    </div>
  );
}
