import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/layout/app-shell";
import { requireTeamArea } from "@/lib/team-workspace";

export const Route = createFileRoute("/_authenticated/_dashboard")({
  beforeLoad: requireTeamArea,
  component: DashboardLayout,
});

function DashboardLayout() {
  const { runtimeConfig, session, pluginNav } = Route.useRouteContext();
  const isAdmin = session?.user?.role === "admin";
  return (
    <AppShell
      runtimeConfig={runtimeConfig}
      session={session}
      isAdmin={isAdmin}
      pluginNav={pluginNav}
    />
  );
}
