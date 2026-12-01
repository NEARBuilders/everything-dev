import { CaretDownIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { dedupeLeadingTitle } from "@/components/docs/doc-links";
import { extractToc, MarkdownRenderer } from "@/components/docs/markdown-renderer";
import { NavTree } from "@/components/docs/nav-tree";
import { StatusBadge } from "@/components/docs/status-badge";
import { Badge } from "@/components/ui/badge";
import { isNotFound, repositoryOf, resolveDocsClient } from "@/lib/api";
import { useDocLinks } from "@/lib/doc-links";
import { docsNavQueryOptions } from "@/lib/queries";
import type { DocOutput, NavNodeShape } from "../../../../src/contract";
import { prettifySegment } from "../../../../src/lib/labels";

interface DocLoaderData {
  doc: DocOutput | null;
  notFound: boolean;
  slug: string;
}

interface Breadcrumb {
  label: string;
  slug: string | null;
}

interface FlatEntry {
  slug: string;
  title: string;
}

export const Route = createFileRoute("/_public/docs/$")({
  loader: async ({ context, params }) => {
    const client = resolveDocsClient(context);
    await context.queryClient.prefetchQuery(docsNavQueryOptions(client));
    const slug = params._splat ?? "";
    try {
      const { doc } = await client.getBySlug({ slug });
      return { doc, notFound: false, slug };
    } catch (error) {
      if (!isNotFound(error)) throw error;
      return { doc: null, notFound: true, slug };
    }
  },
  head: ({ loaderData }) => {
    const doc = loaderData?.doc;
    if (!doc) return { meta: [{ title: "Docs" }] };
    return doc.description
      ? {
          meta: [
            { title: `${doc.title} — Docs` },
            { name: "description", content: doc.description },
          ],
        }
      : { meta: [{ title: `${doc.title} — Docs` }] };
  },
  pendingComponent: () => (
    <div className="py-16 text-sm text-muted-foreground" data-testid="docs.reader-loading">
      Loading…
    </div>
  ),
  component: DocPage,
});

function DocPage() {
  const data = Route.useLoaderData() as DocLoaderData | undefined;
  const doc = data?.doc ?? null;
  const notFound = data?.notFound ?? true;
  const slug = data?.slug ?? "";
  const routerContext = useRouter().options.context;
  const { data: nav } = useQuery(docsNavQueryOptions(resolveDocsClient(routerContext)));
  const links = useDocLinks(nav, repositoryOf(routerContext));

  const flat = useMemo(() => {
    const out: FlatEntry[] = [];
    const walk = (nodes: readonly NavNodeShape[]): void => {
      for (const node of nodes) {
        if (node.slug) out.push({ slug: node.slug, title: node.title ?? node.label });
        walk(node.children);
      }
    };
    walk(nav ?? []);
    return out;
  }, [nav]);

  const toc = useMemo(() => (doc ? extractToc(doc.raw) : []), [doc]);

  if (notFound || !doc) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16" data-testid="docs.not-found">
        <h1 className="text-2xl font-semibold">Doc not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          No doc is published at <code className="rounded bg-muted px-1 py-0.5">/docs/{slug}</code>.
        </p>
      </div>
    );
  }

  const index = flat.findIndex((entry) => entry.slug === doc.slug);
  const prev = index > 0 ? flat[index - 1] : undefined;
  const next = index >= 0 && index < flat.length - 1 ? flat[index + 1] : undefined;

  const segments = doc.slug.split("/");
  const crumbs: Breadcrumb[] = [];
  for (let i = 0; i < segments.length - 1; i += 1) {
    const prefix = segments.slice(0, i + 1).join("/");
    const page = flat.find((entry) => entry.slug === prefix);
    crumbs.push({ label: prettifySegment(segments[i] ?? ""), slug: page?.slug ?? null });
  }

  return (
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_14rem]">
      <div className="mx-auto w-full max-w-[42rem] min-w-0">
        {nav && (
          <details
            className="group mb-5 rounded-xl border border-border bg-card/50 lg:hidden"
            data-testid="docs.mobile-tree"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-medium text-foreground select-none [&::-webkit-details-marker]:hidden">
              Browse docs
              <CaretDownIcon className="size-4 text-muted-foreground transition-transform duration-200 ease-out group-open:rotate-180" />
            </summary>
            <div className="border-t border-border px-3 py-2">
              <NavTree nodes={nav} currentSlug={doc.slug} />
            </div>
          </details>
        )}
        {crumbs.length > 0 && (
          <nav
            aria-label="Breadcrumb"
            className="mb-5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground"
            data-testid="docs.breadcrumbs"
          >
            {crumbs.map((crumb, i) => (
              <span key={`${crumb.label}-${i}`} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden>/</span>}
                {crumb.slug ? (
                  <Link
                    to="/docs/$"
                    params={{ _splat: crumb.slug }}
                    className="hover:text-foreground"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span>{crumb.label}</span>
                )}
              </span>
            ))}
            <span aria-hidden>/</span>
            <span className="text-foreground">{doc.title}</span>
          </nav>
        )}
        <article data-testid="docs.reader">
          <header className="mb-8 border-b border-border/60 pb-6">
            <h1
              className="text-[1.75rem] font-semibold tracking-tight text-foreground sm:text-[2rem]"
              data-testid="docs.reader-title"
            >
              {doc.title}
            </h1>
            {(doc.tags.length > 0 || doc.status) && (
              <div
                className="mt-3 flex flex-wrap items-center gap-1.5"
                data-testid="docs.reader-tags"
              >
                <StatusBadge status={doc.status} statusNote={doc.statusNote} />
                {doc.tags.map((tag) => (
                  <Badge key={tag} variant="secondary">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </header>
          {toc.length > 0 && (
            <details
              className="group mb-8 rounded-xl border border-border bg-card/50 xl:hidden"
              data-testid="docs.mobile-toc"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-medium text-foreground select-none [&::-webkit-details-marker]:hidden">
                On this page
                <CaretDownIcon className="size-4 text-muted-foreground transition-transform duration-200 ease-out group-open:rotate-180" />
              </summary>
              <ul className="flex flex-col gap-1 border-t border-border px-4 py-3 text-sm">
                {toc.map((entry) => (
                  <li key={entry.id}>
                    <a
                      href={`#${entry.id}`}
                      className={`block py-1 transition-colors hover:text-foreground ${
                        entry.depth === 2 ? "text-muted-foreground" : "pl-4 text-xs"
                      }`}
                    >
                      {entry.text}
                    </a>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <MarkdownRenderer
            content={dedupeLeadingTitle(doc.raw, doc.title)}
            file={doc.file}
            links={links}
          />
          {(prev || next) && (
            <nav
              className="mt-12 grid grid-cols-1 gap-2 border-t border-border pt-6 sm:grid-cols-2 sm:gap-3"
              data-testid="docs.reader-nav"
            >
              {prev ? (
                <Link
                  to="/docs/$"
                  params={{ _splat: prev.slug }}
                  className="rounded-xl border border-border px-4 py-3 transition-colors hover:bg-accent/50 active:bg-accent/70"
                  data-testid="docs.prev"
                >
                  <span className="block text-xs font-medium tracking-wider text-muted-foreground uppercase">
                    Previous
                  </span>
                  <span className="mt-1 block truncate text-sm font-medium text-foreground">
                    {prev.title}
                  </span>
                </Link>
              ) : (
                <span className="max-sm:hidden sm:block" />
              )}
              {next && (
                <Link
                  to="/docs/$"
                  params={{ _splat: next.slug }}
                  className="rounded-xl border border-border text-right transition-colors hover:bg-accent/50 active:bg-accent/70"
                  data-testid="docs.next"
                >
                  <span className="block text-xs font-medium tracking-wider text-muted-foreground uppercase">
                    Next
                  </span>
                  <span className="mt-1 block truncate text-sm font-medium text-foreground">
                    {next.title}
                  </span>
                </Link>
              )}
            </nav>
          )}
        </article>
      </div>
      {toc.length > 0 && (
        <nav
          aria-label="On this page"
          className="sticky top-6 max-h-[calc(100dvh-3rem)] self-start overflow-y-auto text-[13px] max-xl:hidden xl:block"
          data-testid="docs.toc"
        >
          <h2 className="mb-2 text-xs font-bold tracking-wider text-muted-foreground uppercase">
            On this page
          </h2>
          <ul className="flex flex-col gap-1 border-l border-border">
            {toc.map((entry) => (
              <li key={entry.id}>
                <a
                  href={`#${entry.id}`}
                  className={`block truncate py-0.5 pl-3 transition-colors ${
                    entry.depth === 2
                      ? "text-muted-foreground hover:text-foreground"
                      : "pl-6 text-xs text-muted-foreground/80 hover:text-foreground"
                  }`}
                >
                  {entry.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
