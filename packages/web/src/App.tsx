import {
  BookOpen,
  ChevronDown,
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
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import LoginPage from "./pages/Login";
import RegisterPage from "./pages/Register";

const AdminPage = lazy(() => import("./pages/admin/AdminPage"));
const HistoryPage = lazy(() => import("./pages/History"));
const KeysPage = lazy(() => import("./pages/Keys"));
const TaskDetail = lazy(() => import("./pages/TaskDetail"));
const UploadPage = lazy(() => import("./pages/Upload"));

interface NavigationItem {
  to: string;
  label: string;
  icon: typeof Upload;
  end?: boolean;
}

const USER_NAV: NavigationItem[] = [
  { to: "/upload", label: "Upload", icon: Upload },
  { to: "/history", label: "History", icon: History },
  { to: "/keys", label: "API keys", icon: KeyRound },
];
const ADMIN_NAV: NavigationItem[] = [
  { to: "/admin", label: "Operations", icon: LayoutDashboard },
  { to: "/upload", label: "Upload", icon: Upload },
  { to: "/history", label: "Tasks", icon: History },
  { to: "/keys", label: "API keys", icon: KeyRound },
];

function Navigation({ items, mobile = false }: { items: NavigationItem[]; mobile?: boolean }) {
  return (
    <nav
      aria-label="Primary"
      className={cn("items-center gap-1", mobile ? "grid w-full" : "hidden md:flex")}
      style={
        mobile ? { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` } : undefined
      }
    >
      {items.map(({ to, label, icon: Icon, end }) => (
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
            {mobile && label === "API keys" ? "Keys" : label}
          </span>
        </NavLink>
      ))}
    </nav>
  );
}

function UserMenu() {
  const { user, logout } = useAuth();
  if (!user) return null;
  const initial = (user.name || user.email).charAt(0).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Open account menu"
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
            {user.role === "admin" ? "Administrator" : "User"}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => window.open("/docs", "_blank", "noopener,noreferrer")}>
          <BookOpen />
          API reference
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void logout()}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AppHeader() {
  const { user } = useAuth();
  if (!user) return null;
  const items = user.role === "admin" ? ADMIN_NAV : USER_NAV;

  return (
    <header className="sticky top-0 z-50 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/85">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-5 px-4 sm:px-6">
        <Link
          to={homePathFor(user)}
          className="flex shrink-0 items-center gap-2.5"
          aria-label="OcrPlane home"
        >
          <span className="flex size-8 items-center justify-center bg-foreground text-background">
            <ScanText className="size-4" />
          </span>
          <span className="text-sm font-semibold">OcrPlane</span>
        </Link>
        <Navigation items={items} />
        <div className="ml-auto flex items-center gap-2">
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
  return (
    <div
      className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground"
      role="status"
    >
      Loading workspace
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
