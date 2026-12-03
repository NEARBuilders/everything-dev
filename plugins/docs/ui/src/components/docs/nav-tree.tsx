import { CaretDownIcon } from "@phosphor-icons/react";
import { Link } from "@tanstack/react-router";
import type { NavNodeShape } from "../../../../src/contract";

export interface NavTreeProps {
  nodes: readonly NavNodeShape[];
  currentSlug?: string;
  depth?: number;
}

const isAncestor = (dirPath: string, currentSlug?: string): boolean =>
  Boolean(
    dirPath && currentSlug && (currentSlug === dirPath || currentSlug.startsWith(`${dirPath}/`)),
  );

export function NavTree({ nodes, currentSlug, depth = 0 }: NavTreeProps) {
  const leadSection = depth === 0 ? nodes.find((node) => !node.slug)?.path : undefined;
  return (
    <ul
      className={`flex flex-col gap-0.5 ${depth > 0 ? "border-l border-border pl-3" : ""}`}
      data-testid={depth === 0 ? "docs.tree" : undefined}
    >
      {nodes.map((node) =>
        node.slug ? (
          <li key={node.slug}>
            <Link
              to="/docs/$"
              params={{ _splat: node.slug }}
              className={`block truncate rounded-lg px-2.5 py-1.5 text-[13px] transition-colors sm:text-sm ${
                currentSlug === node.slug
                  ? "bg-accent/60 font-medium text-foreground"
                  : "text-muted-foreground hover:bg-accent/40 hover:text-foreground"
              }`}
              data-testid="docs.item"
            >
              {node.label}
            </Link>
          </li>
        ) : (
          <li key={node.path || `${node.label}-${node.children.length}`}>
            <details
              open={node.path === leadSection || isAncestor(node.path, currentSlug)}
              data-testid="docs.tree-dir"
            >
              <summary className="group/branch flex cursor-pointer list-none items-center justify-between gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
                {node.label}
                <CaretDownIcon className="size-3.5 shrink-0 transition-transform duration-200 ease-out group-open/branch:rotate-180" />
              </summary>
              <div className="mt-0.5 mb-1">
                <NavTree nodes={node.children} currentSlug={currentSlug} depth={depth + 1} />
              </div>
            </details>
          </li>
        ),
      )}
    </ul>
  );
}
