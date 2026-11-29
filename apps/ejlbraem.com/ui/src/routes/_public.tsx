import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/_public")({
  component: PublicLayout,
});

function PublicLayout() {
  return (
    <div className="h-dvh overflow-y-auto" data-testid="public-shell">
      <Outlet />
    </div>
  );
}
