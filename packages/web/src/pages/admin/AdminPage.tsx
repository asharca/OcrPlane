import { Activity, KeyRound, Settings2, Users } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminKeysPanel } from "./AdminKeysPanel";
import { OverviewPanel } from "./OverviewPanel";
import { SettingsPanel } from "./SettingsPanel";
import { UsersPanel } from "./UsersPanel";

const ADMIN_TABS = ["overview", "users", "keys", "settings"] as const;
type AdminTab = (typeof ADMIN_TABS)[number];

function isAdminTab(value: string | null): value is AdminTab {
  return ADMIN_TABS.includes(value as AdminTab);
}

export default function AdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const activeTab: AdminTab = isAdminTab(requestedTab) ? requestedTab : "overview";

  const changeTab = (value: string) => {
    if (!isAdminTab(value)) return;
    const next = new URLSearchParams(searchParams);
    if (value === "overview") next.delete("tab");
    else next.set("tab", value);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6">
      <header className="border-b pb-5">
        <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">Control plane</p>
        <h1 className="text-2xl font-semibold">Operations</h1>
      </header>

      <Tabs value={activeTab} onValueChange={changeTab}>
        <div className="overflow-x-auto overflow-y-hidden border-b">
          <TabsList variant="line" className="h-10 min-w-max gap-4 sm:gap-5">
            <TabsTrigger value="overview" className="h-9 px-0">
              <Activity />
              Overview
            </TabsTrigger>
            <TabsTrigger value="users" className="h-9 px-0">
              <Users />
              Users
            </TabsTrigger>
            <TabsTrigger value="keys" className="h-9 px-0" aria-label="API keys">
              <KeyRound />
              <span className="sm:hidden">Keys</span>
              <span className="hidden sm:inline">API keys</span>
            </TabsTrigger>
            <TabsTrigger value="settings" className="h-9 px-0" aria-label="System configuration">
              <Settings2 />
              <span className="sm:hidden">Config</span>
              <span className="hidden sm:inline">Configuration</span>
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="overview" className="pt-4">
          <OverviewPanel />
        </TabsContent>
        <TabsContent value="users" className="pt-4">
          <UsersPanel />
        </TabsContent>
        <TabsContent value="keys" className="pt-4">
          <AdminKeysPanel />
        </TabsContent>
        <TabsContent value="settings" className="pt-4">
          <SettingsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
