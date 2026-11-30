import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Outlet, useRouter, useRouterState } from "@tanstack/react-router";
import { NavTree } from "@/components/docs/nav-tree";
import { resolveDocsClient } from "@/lib/api";
import { docsNavQueryOptions } from "@/lib/queries";
import "../../styles.css";

const DOCS_ROUTE_PREFIX = "/docs/";

export const Route = createFileRoute("/_public/docs")({
  staticData: {
    nav: {
      label: "Docs",
      icon: "book",
      order: 40,
    },
  },
  loader: async ({ context }) => {
    await context.queryClient.prefetchQuery(docsNavQueryOptions(resolveDocsClient(context)));
  },
  head: () => ({
    meta: [{ title: "Docs" }],
  }),
  component: DocsLayout,
});

function DocsLayout() {
  const routerContext = useRouter().options.context;
  const { data: nav } = useQuery(docsNavQueryOptions(resolveDocsClient(routerContext)));
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const currentSlug = pathname.startsWith(DOCS_ROUTE_PREFIX)
    ? pathname.slice(DOCS_ROUTE_PREFIX.length)
    : undefined;

  return (
    <div className="mx-auto flex w-full max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:gap-12">
      <aside
        className="sticky top-6 max-h-[calc(100dvh-3rem)] w-64 shrink-0 self-start overflow-y-auto max-lg:hidden lg:block"
        data-testid="docs.sidebar"
      >
        {nav && <NavTree nodes={nav} currentSlug={currentSlug} />}
      </aside>
      <div className="min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}
