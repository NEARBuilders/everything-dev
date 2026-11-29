import { CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import GithubSlugger from "github-slugger";
import { type ReactNode, useEffect, useState } from "react";
import Markdown from "react-markdown";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import {
  DOCS_ROUTE_PREFIX,
  type DocLinkContext,
  EXTERNAL_SCHEME,
  resolveDocHref,
} from "./doc-links";

const LANGS = [
  "tsx",
  "typescript",
  "json",
  "bash",
  "sql",
  "yaml",
  "css",
  "html",
  "markdown",
] as const;

type Highlighter = Awaited<ReturnType<typeof createHighlighter>>;

let highlighterPromise: Promise<Highlighter> | undefined;

function createHighlighter() {
  return Promise.all([
    import("shiki/core"),
    import("shiki/themes").then(({ bundledThemes }) => bundledThemes["github-dark"]!()),
    import("shiki/langs").then(({ bundledLanguages }) =>
      Promise.all(LANGS.map((lang) => bundledLanguages[lang]!())),
    ),
    import("shiki/engine/javascript"),
  ]).then(async ([{ createHighlighterCore }, theme, langs, { createJavaScriptRegexEngine }]) =>
    createHighlighterCore({
      themes: [theme.default],
      langs,
      engine: createJavaScriptRegexEngine(),
    }),
  );
}

function getHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter();
  return highlighterPromise;
}

const LANG_ALIASES: Record<string, string> = {
  ts: "typescript",
  js: "typescript",
  shell: "bash",
  sh: "bash",
  yml: "yaml",
  md: "markdown",
  mdx: "markdown",
};

export interface TocEntry {
  id: string;
  text: string;
  depth: 2 | 3;
}

export function extractToc(content: string): TocEntry[] {
  const slugger = new GithubSlugger();
  const entries: TocEntry[] = [];
  for (const line of content.replace(/```[\s\S]*?```/g, "").split("\n")) {
    const match = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(line.trim());
    if (!match) continue;
    const text = match[2]?.replace(/[*_`]/g, "").trim() ?? "";
    if (!text) continue;
    entries.push({ id: slugger.slug(text), text, depth: match[1]?.length === 2 ? 2 : 3 });
  }
  return entries;
}

function CodeBlock({ className, children }: { className?: string; children?: React.ReactNode }) {
  const match = /language-(\w+)/.exec(className ?? "");
  const lang = LANG_ALIASES[match?.[1] ?? ""] ?? match?.[1];
  const source = String(children ?? "").replace(/\n$/, "");
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!lang) return;
    let alive = true;
    getHighlighter()
      .then((highlighter) => highlighter.codeToHtml(source, { lang, theme: "github-dark" }))
      .then((rendered) => {
        if (alive) setHtml(rendered);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [lang, source]);

  const copy = () => {
    void navigator.clipboard.writeText(source).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  if (!lang) {
    return (
      <pre className="overflow-x-auto rounded-lg bg-muted p-4 text-[13px] leading-6 sm:text-sm">
        {children}
      </pre>
    );
  }
  return (
    <div className="relative my-4" data-testid="docs.code-block">
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? "Copied" : "Copy code"}
        className="absolute top-2 right-2 z-10 rounded-md border border-border bg-card p-1.5 text-muted-foreground opacity-75 transition-colors hover:text-foreground hover:opacity-100"
        data-testid="docs.copy-code"
      >
        {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
      </button>
      {html ? (
        <div
          className="overflow-x-auto rounded-lg border [&_pre]:bg-transparent [&_pre]:p-4"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <pre className="overflow-x-auto rounded-lg border bg-muted p-4 text-sm">{source}</pre>
      )}
    </div>
  );
}

const headingLevels = ["h1", "h2", "h3", "h4"] as const;

function Heading({
  level,
  children,
  id,
}: {
  level: string;
  children?: React.ReactNode;
  id?: string;
}) {
  const Tag = level as (typeof headingLevels)[number];
  return (
    <Tag id={id} className="group relative scroll-mt-24">
      {children}
      {id && (
        <a
          href={`#${id}`}
          aria-label="Link to this section"
          className="absolute top-1/2 -left-5 -translate-y-1/2 text-sm text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          data-testid="docs.heading-anchor"
        >
          #
        </a>
      )}
    </Tag>
  );
}

function DocLink({
  href,
  file,
  links,
  children,
}: {
  href?: string;
  file: string;
  links?: DocLinkContext;
  children?: ReactNode;
}) {
  if (!href) return <>{children}</>;
  const target = resolveDocHref(href, file, links);
  if (target.startsWith(DOCS_ROUTE_PREFIX)) {
    const hashIndex = target.indexOf("#");
    const splat = target.slice(DOCS_ROUTE_PREFIX.length, hashIndex === -1 ? undefined : hashIndex);
    const hash = hashIndex === -1 ? undefined : target.slice(hashIndex + 1);
    return (
      <Link to="/docs/$" params={{ _splat: splat }} hash={hash}>
        {children}
      </Link>
    );
  }
  if (EXTERNAL_SCHEME.test(target)) {
    return (
      <a href={target} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  }
  return <a href={target}>{children}</a>;
}

export function MarkdownRenderer({
  content,
  file = "",
  links,
}: {
  content: string;
  file?: string;
  links?: DocLinkContext;
}) {
  return (
    <div
      className="max-w-none text-base leading-7 text-foreground sm:text-[17px] sm:leading-[1.8] [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:rounded-r-lg [&_blockquote]:border-l-[3px] [&_blockquote]:border-muted-foreground/40 [&_blockquote]:bg-muted/60 [&_blockquote]:px-4 [&_blockquote]:py-3 [&_blockquote]:text-[0.95em] [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[0.875em] [&_h1]:mb-4 [&_h1]:text-[1.375rem] [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:mt-10 [&_h2]:mb-4 [&_h2]:text-[1.375rem] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h3]:mt-8 [&_h3]:mb-3 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:mt-6 [&_h4]:mb-2 [&_h4]:text-base [&_h4]:font-semibold [&_h5]:mt-5 [&_h5]:mb-2 [&_h5]:text-[15px] [&_h5]:font-semibold [&_h6]:mt-5 [&_h6]:mb-2 [&_h6]:text-sm [&_h6]:font-semibold [&_h6]:text-muted-foreground [&_hr]:my-10 [&_hr]:border-border [&_li]:my-1.5 [&_li]:marker:text-muted-foreground [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-4 [&_pre]:not-italic [&_pre]:border-0 [&_pre]:bg-transparent [&_pre]:p-0 [&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[13px] [&_pre_code]:leading-6 [&_strong]:font-semibold [&_table]:w-full [&_table]:text-sm [&_td]:border [&_td]:border-border [&_td]:p-2.5 [&_th]:border [&_th]:border-border [&_th]:bg-muted/60 [&_th]:p-2.5 [&_ul]:list-disc [&_ul]:pl-6 sm:[&_pre_code]:text-sm"
      data-testid="docs.markdown"
    >
      <Markdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSlug]}
        components={{
          a: ({ href, children }) => (
            <DocLink href={href} file={file} links={links}>
              {children}
            </DocLink>
          ),
          table: ({ node: _node, children, ...props }) => (
            <div className="overflow-x-auto">
              <table {...props}>{children}</table>
            </div>
          ),
          h1: ({ children, id }) => (
            <Heading level="h1" id={id}>
              {children}
            </Heading>
          ),
          h2: ({ children, id }) => (
            <Heading level="h2" id={id}>
              {children}
            </Heading>
          ),
          h3: ({ children, id }) => (
            <Heading level="h3" id={id}>
              {children}
            </Heading>
          ),
          h4: ({ children, id }) => (
            <Heading level="h4" id={id}>
              {children}
            </Heading>
          ),
          pre: ({ children }) => <>{children}</>,
          code: (props) => {
            const { className, children } = props as {
              className?: string;
              children?: React.ReactNode;
            };
            if (className?.includes("language-")) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return <code>{children}</code>;
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
