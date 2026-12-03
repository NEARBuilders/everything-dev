import { cn } from "cn";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

export type MarkdownVariant = "default" | "compact";

interface MarkdownProps {
  content: string;
  className?: string;
  variant?: MarkdownVariant;
  /** Repository base — relative markdown links resolve to repo blob URLs. */
  repositoryUrl?: string;
}

const RELATIVE_HREF = /^(?!https?:|mailto:|#|\/)([^#]*)(#.*)?$/;

function resolveLinkHref(
  href: string | undefined,
  repositoryUrl: string | undefined,
): { href: string; external: boolean } {
  const hrefValue = href ?? "#";
  if (!repositoryUrl || RELATIVE_HREF.test(hrefValue) === false) {
    const external = /^https?:/i.test(hrefValue);
    return { href: hrefValue, external };
  }
  const match = RELATIVE_HREF.exec(hrefValue);
  const pathPart = (match?.[1] ?? "").replace(/^\.?\//, "");
  const hashPart = match?.[2] ?? "";
  // docs/ *.md links render in-app at /docs/<slug> (ADR 0064).
  const docsPage = /^docs\/(.+)\.md$/.exec(pathPart);
  if (docsPage) {
    const slug = docsPage[1];
    return { href: slug === "README" ? "/docs" : `/docs/${slug}`, external: false };
  }
  const base = repositoryUrl.replace(/\/$/, "");
  return { href: `${base}/blob/HEAD/${pathPart}${hashPart}`, external: true };
}

const proseVariants = {
  default: cn(
    "max-w-none",
    /* headings */
    "[&_h1]:mt-10 [&_h1]:mb-4 [&_h1]:text-3xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-foreground first:[&>h1]:mt-0",
    "[&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:text-2xl [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground [&_h2]:pb-2 [&_h2]:border-b [&_h2]:border-border",
    "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-foreground",
    "[&_h4]:mt-5 [&_h4]:mb-2 [&_h4]:text-base [&_h4]:font-semibold [&_h4]:text-foreground",
    "[&_h5]:mt-4 [&_h5]:mb-1 [&_h5]:text-sm [&_h5]:font-semibold [&_h5]:text-foreground",
    "[&_h6]:mt-4 [&_h6]:mb-1 [&_h6]:text-sm [&_h6]:font-semibold [&_h6]:text-muted-foreground",
    /* body */
    "[&_p]:mb-4 [&_p]:text-base [&_p]:leading-7 [&_p]:text-foreground",
    /* links */
    "[&_a]:text-brand-accent [&_a]:font-medium [&_a]:underline-offset-4 hover:[&_a]:underline",
    /* lists */
    "[&_ul]:mb-4 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:text-foreground",
    "[&_ol]:mb-4 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:text-foreground",
    "[&_li]:mb-1.5 [&_li]:leading-7",
    "[&_li>ul]:mt-1.5 [&_li>ol]:mt-1.5 [&_li>ul]:mb-0 [&_li>ol]:mb-0",
    /* task lists */
    "[&_input[type=checkbox]]:mr-2 [&_input[type=checkbox]]:accent-brand-accent",
    /* blockquote */
    "[&_blockquote]:mb-4 [&_blockquote]:border-l-4 [&_blockquote]:border-brand-accent [&_blockquote]:pl-4 [&_blockquote]:py-1 [&_blockquote]:bg-muted [&_blockquote]:rounded-r-md [&_blockquote]:text-muted-foreground [&_blockquote]:not-italic",
    /* hr */
    "[&_hr]:my-8 [&_hr]:border-border",
    /* images */
    "[&_img]:max-w-full [&_img]:rounded-xl [&_img]:my-4",
    /* strong / em */
    "[&_strong]:font-semibold [&_strong]:text-foreground",
    "[&_em]:italic",
    /* strikethrough */
    "[&_del]:line-through [&_del]:text-muted-foreground",
    /* footnotes */
    "[&_.footnotes]:mt-8 [&_.footnotes]:pt-4 [&_.footnotes]:border-t [&_.footnotes]:border-border [&_.footnotes]:text-sm [&_.footnotes]:text-muted-foreground",
  ),
  compact: cn(
    "max-w-none",
    /* headings */
    "[&_h1]:mt-4 [&_h1]:mb-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:tracking-tight [&_h1]:text-foreground first:[&>h1]:mt-0",
    "[&_h2]:mt-3 [&_h2]:mb-1.5 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:tracking-tight [&_h2]:text-foreground",
    "[&_h3]:mt-3 [&_h3]:mb-1 [&_h3]:text-sm [&_h3]:font-semibold [&_h3]:text-foreground",
    "[&_h4]:mt-2 [&_h4]:mb-1 [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:text-foreground",
    "[&_h5]:mt-2 [&_h5]:mb-1 [&_h5]:text-xs [&_h5]:font-semibold [&_h5]:text-foreground",
    "[&_h6]:mt-2 [&_h6]:mb-1 [&_h6]:text-xs [&_h6]:font-semibold [&_h6]:text-muted-foreground",
    /* body */
    "[&_p]:mb-2 [&_p]:text-sm [&_p]:leading-6 [&_p]:text-foreground last:[&_p]:mb-0",
    "[&_a]:text-brand-accent [&_a]:font-medium [&_a]:underline-offset-4 hover:[&_a]:underline",
    /* lists */
    "[&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-foreground",
    "[&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:text-foreground",
    "[&_li]:mb-1 [&_li]:text-sm [&_li]:leading-6",
    "[&_li>ul]:mt-1 [&_li>ol]:mt-1 [&_li>ul]:mb-0 [&_li>ol]:mb-0",
    /* task lists */
    "[&_input[type=checkbox]]:mr-2 [&_input[type=checkbox]]:accent-brand-accent",
    /* blockquote */
    "[&_blockquote]:mb-2 [&_blockquote]:border-l-4 [&_blockquote]:border-brand-accent [&_blockquote]:pl-3 [&_blockquote]:py-0.5 [&_blockquote]:bg-muted [&_blockquote]:rounded-r-md [&_blockquote]:text-sm [&_blockquote]:text-muted-foreground [&_blockquote]:not-italic",
    /* hr */
    "[&_hr]:my-4 [&_hr]:border-border",
    /* images */
    "[&_img]:max-w-full [&_img]:rounded-lg [&_img]:my-2",
    /* strong / em */
    "[&_strong]:font-semibold [&_strong]:text-foreground",
    "[&_em]:italic",
    /* strikethrough */
    "[&_del]:line-through [&_del]:text-muted-foreground",
  ),
} as const;

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "a",
    "strong",
    "em",
    "del",
    "br",
    "hr",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "code",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "img",
    "input",
    "span",
  ],
  attributes: {
    ...defaultSchema.attributes,
    a: ["href"],
    img: ["src", "alt"],
    code: ["className"],
    input: ["type", "checked", "disabled"],
    span: ["className", "id"],
    pre: ["className"],
    td: ["align"],
    th: ["align"],
    "*": ["id"],
  },
};

export function Markdown({
  content,
  className,
  variant = "default",
  repositoryUrl,
}: MarkdownProps) {
  const components = { ...markdownComponents, a: linkComponent(repositoryUrl) };
  return (
    <article className={cn(proseVariants[variant], className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize(sanitizeSchema) as any, rehypeHighlight, rehypeSlug]}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </article>
  );
}

function linkComponent(repositoryUrl: string | undefined): Components["a"] {
  return ({ href, children }) => {
    const { href: resolved, external } = resolveLinkHref(href, repositoryUrl);
    if (resolved.startsWith("#")) {
      return <a href={resolved}>{children}</a>;
    }
    return external ? (
      <a href={resolved} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <a href={resolved}>{children}</a>
    );
  };
}

const markdownComponents: Components = {
  code: ({ className, children, ...props }) => {
    const isBlock = className?.startsWith("language-");

    if (!isBlock) {
      return (
        <code
          className="bg-secondary border border-border rounded px-1.5 py-0.5 text-foreground font-mono text-sm"
          {...props}
        >
          {children}
        </code>
      );
    }

    return (
      <code className={cn(className, "block min-w-full font-mono text-sm")} {...props}>
        {children}
      </code>
    );
  },

  pre: ({ children }) => (
    <pre className="bg-muted border border-border rounded-xl p-5 overflow-x-auto mb-5 leading-relaxed">
      {children}
    </pre>
  ),

  img: ({ src, alt }) => (
    <img src={src} alt={alt ?? ""} className="my-4 block max-w-full rounded-xl" />
  ),

  table: ({ children }) => (
    <div className="mb-5">
      <Table>{children}</Table>
    </div>
  ),

  thead: ({ children }) => <TableHeader>{children}</TableHeader>,

  tbody: ({ children }) => <TableBody>{children}</TableBody>,

  th: ({ children }) => <TableHead>{children}</TableHead>,

  td: ({ children }) => <TableCell className="align-top whitespace-normal">{children}</TableCell>,

  tr: ({ children }) => <TableRow>{children}</TableRow>,

  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-brand-accent pl-4 pt-1 pb-1 mb-4 bg-muted rounded-r-lg text-muted-foreground">
      {children}
    </blockquote>
  ),

  hr: () => <hr className="border-none border-t border-border my-8" />,
};
