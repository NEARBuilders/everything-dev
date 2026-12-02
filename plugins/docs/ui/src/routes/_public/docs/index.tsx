import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { Suspense, useEffect, useMemo, useState } from "react";
import { dedupeLeadingTitle } from "@/components/docs/doc-links";
import { MarkdownRenderer } from "@/components/docs/markdown-renderer";
import { NavTree } from "@/components/docs/nav-tree";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { isNotFound, repositoryOf, resolveDocsClient } from "@/lib/api";
import { useDocLinks } from "@/lib/doc-links";
import { Input } from "@/ui";

function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

import { docsNavQueryOptions } from "@/lib/queries";
import type { DocOutput } from "../../../../../src/contract";

const DOCUMENTATION_MAP_SLUG = "README";

interface DocsIndexLoaderData {
  map: DocOutput | null;
}

export const Route = createFileRoute("/_public/docs/")({
  head: () => ({
    meta: [{ title: "Docs" }],
  }),
  loader: async ({ context }) => {
    const client = resolveDocsClient(context);
    await context.queryClient.prefetchQuery(docsNavQueryOptions(client));
    try {
      const { doc } = await client.getBySlug({ slug: DOCUMENTATION_MAP_SLUG });
      return { map: doc } satisfies DocsIndexLoaderData;
    } catch (error) {
      if (!isNotFound(error)) throw error;
      return { map: null } satisfies DocsIndexLoaderData;
    }
  },
  component: DocsIndexPage,
});

interface DocSummary {
  slug: string;
  title: string;
  description?: string;
  tags: string[];
}

function DocsIndexPage() {
  const data = Route.useLoaderData() as DocsIndexLoaderData | undefined;
  const map = data?.map ?? null;
  const routerContext = useRouter().options.context;
  const client = resolveDocsClient(routerContext);
  const { data: nav } = useQuery(docsNavQueryOptions(client));
  const links = useDocLinks(nav, repositoryOf(routerContext));

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<DocSummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const debounced = useDebounced(query);

  const total = useMemo(() => {
    let count = 0;
    const walk = (nodes: readonly { slug: string | null; children: readonly unknown[] }[]) => {
      for (const node of nodes) {
        if (node.slug) count += 1;
        walk(node.children as typeof nodes);
      }
    };
    walk(nav ?? []);
    return count;
  }, [nav]);

  useEffect(() => {
    const q = debounced.trim();
    if (!q) {
      setResults(null);
      setSearching(false);
      return;
    }
    let alive = true;
    setSearching(true);
    client
      .listPublished({ q, limit: 50 })
      .then(({ data }) => {
        if (alive) {
          setResults(data);
          setSearching(false);
        }
      })
      .catch(() => {
        if (alive) {
          setResults([]);
          setSearching(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [debounced, client]);

  const showingResults = !searching && results !== null;
  const mounted = useMounted();

  return (
    <div className="mx-auto w-full max-w-[42rem] min-w-0">
      <header className="mb-6">
        <h1
          className="text-[1.75rem] font-semibold tracking-tight text-foreground sm:text-[2rem]"
          data-testid="docs.heading"
        >
          {map?.title ?? "Docs"}
        </h1>
        {!map && (
          <p className="mt-2 text-base text-muted-foreground">
            Guides, ADRs, and reference for this runtime — the repository's own markdown, served
            read-only.
          </p>
        )}
      </header>

      <div className="relative mb-8" data-testid="docs.search-row">
        <MagnifyingGlassIcon className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
        {mounted ? (
          <Suspense
            fallback={
              <div
                className="h-10 animate-pulse rounded-md bg-muted"
                data-testid="docs.search-pending"
              />
            }
          >
            <Input
              type="search"
              placeholder="Search docs…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="pl-10"
              data-testid="docs.search"
            />
          </Suspense>
        ) : (
          <div
            className="h-10 animate-pulse rounded-md bg-muted"
            data-testid="docs.search-pending"
          />
        )}
      </div>

      {searching ? (
        <div className="py-16 text-sm text-muted-foreground" data-testid="docs.loading">
          Searching…
        </div>
      ) : showingResults ? (
        <>
          <p className="mb-4 text-sm text-muted-foreground" data-testid="docs.count">
            {results?.length ?? 0} / {total} docs
          </p>
          <SearchResults results={results ?? []} />
        </>
      ) : (
        <>
          {map && (
            <section className="mb-10" data-testid="docs.map">
              <MarkdownRenderer
                content={dedupeLeadingTitle(map.raw, map.title)}
                file={map.file}
                links={links}
              />
            </section>
          )}
          {nav && (
            <div data-testid="docs.list">
              {map && (
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <h2
                    className="text-lg font-semibold tracking-tight text-foreground"
                    data-testid="docs.all-documents"
                  >
                    All documents
                  </h2>
                  <span className="text-sm text-muted-foreground" data-testid="docs.count">
                    {total} docs
                  </span>
                </div>
              )}
              <NavTree nodes={nav} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

function SearchResults({ results }: { results: DocSummary[] }) {
  if (results.length === 0) {
    return (
      <div className="py-16 text-sm text-muted-foreground" data-testid="docs.empty">
        No docs match.
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3" data-testid="docs.list">
      {results.map((doc) => (
        <Link
          key={doc.slug}
          to="/docs/$"
          params={{ _splat: doc.slug }}
          className="rounded-xl focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
          data-testid="docs.item"
        >
          <Card className="px-5 py-4 transition-colors hover:bg-accent/50">
            <div className="min-w-0">
              <div className="text-[15px] font-medium text-card-foreground">{doc.title}</div>
              {doc.description && (
                <div className="mt-1 text-sm leading-6 text-muted-foreground">
                  {doc.description}
                </div>
              )}
              {doc.tags.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {doc.tags.map((t) => (
                    <Badge key={t} variant="secondary">
                      {t}
                    </Badge>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </Link>
      ))}
    </div>
  );
}

function useDebounced(value: string): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), 200);
    return () => window.clearTimeout(timer);
  }, [value]);
  return debounced;
}
