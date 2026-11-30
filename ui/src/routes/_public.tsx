import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { PublicShell, PublicShellFooter } from "@/components/layout/public-shell";

export const Route = createFileRoute("/_public")({
  component: PublicLayout,
});

function PublicLayout() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <PublicShell showSignIn={!pathname.startsWith("/login")} footer={<PublicShellFooter />}>
      <Outlet />
    </PublicShell>
  );
}
