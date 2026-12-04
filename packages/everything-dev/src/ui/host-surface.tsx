import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RuntimeMapData, RuntimeWindowConfig, VersionPayload, WindowStatus } from "./inspect";
import { deriveWindowStatus, Inspector, matchRouteOwner, useHostEndpoint } from "./inspect";
import { pluginPath } from "./plugin-path";

export type { RuntimeMapData, RuntimeWindowConfig, WindowStatus };

export const HOST_SURFACE_INSPECT_EVENT = "everything-dev:host-surface:inspect";

const INTRO_STORAGE_KEY = "everything-dev:host-surface:intro";

const STATUS_TEXT: Record<WindowStatus, string> = {
  ok: "Serving matches the pinned composition",
  pending: "A published generation is pending restart",
  restart: "A restart is required to serve the adopted generation",
  unknown: "Runtime status is unavailable",
};

const MENU_ITEM_CLASS =
  "flex w-full flex-col items-start rounded-sm px-2 py-1.5 text-left transition-colors hover:bg-muted";

function pageHandoffPrompt(origin: string, pathname: string): string {
  return [
    `Read ${origin}/llms.txt and connect to ${origin}/api/mcp.`,
    `The current page is ${origin}${pathname}. Help me understand and customize it.`,
    "Use bos login when needed; ask before publishing or spending.",
  ].join("\n");
}

function originOf(runtimeConfig?: RuntimeWindowConfig): string {
  const hostUrl = runtimeConfig?.hostUrl;
  if (hostUrl) return hostUrl.replace(/\/+$/, "");
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

let introSeenInMemory = false;

function markIntroSeen(): void {
  introSeenInMemory = true;
  try {
    window.localStorage.setItem(INTRO_STORAGE_KEY, "1");
  } catch {}
}

function introSeen(): boolean {
  try {
    return window.localStorage.getItem(INTRO_STORAGE_KEY) !== null;
  } catch {
    return introSeenInMemory;
  }
}

interface HostSurfaceProps {
  children: ReactNode;
  runtimeConfig?: RuntimeWindowConfig;
  runtimeMap?: RuntimeMapData;
}

export function HostSurface({ children, runtimeConfig, runtimeMap }: HostSurfaceProps) {
  const [inspecting, setInspecting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);
  const [copiedHandoff, setCopiedHandoff] = useState(false);
  const sphereRef = useRef<HTMLButtonElement>(null);
  const version = useHostEndpoint<VersionPayload>("/.well-known/version", 30_000);
  const status = deriveWindowStatus(version);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const ownership = matchRouteOwner(pathname, runtimeMap?.routes ?? []);

  const openInspector = useCallback(() => {
    setIntroOpen(false);
    setMenuOpen(false);
    setInspecting(true);
  }, []);

  const closeInspector = useCallback(() => {
    setInspecting(false);
    sphereRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!inspecting) setMenuOpen(false);
  }, [inspecting]);

  useEffect(() => {
    const onInspect = () => openInspector();
    window.addEventListener(HOST_SURFACE_INSPECT_EVENT, onInspect);
    return () => window.removeEventListener(HOST_SURFACE_INSPECT_EVENT, onInspect);
  }, [openInspector]);

  useEffect(() => {
    if (pathname !== "/" || introSeen()) return;
    markIntroSeen();
    setIntroOpen(true);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen && !introOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      setIntroOpen(false);
      sphereRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, introOpen]);

  const copyHandoff = useCallback(async () => {
    const text = pageHandoffPrompt(originOf(runtimeConfig), pathname);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedHandoff(true);
      window.setTimeout(() => setCopiedHandoff(false), 2000);
    } catch {
      setCopiedHandoff(false);
    }
  }, [runtimeConfig, pathname]);

  return (
    <div
      className="host-window relative flex min-h-svh w-full flex-col bg-background text-foreground"
      data-host-surface=""
    >
      <div
        aria-hidden
        className="host-frame pointer-events-none fixed inset-0 z-40"
        data-testid="host-surface.frame"
      />
      <header
        className="host-toolbar sticky top-0 z-30 flex h-7 shrink-0 items-center justify-end border-b border-border/60 pr-2 pt-[env(safe-area-inset-top,0px)] backdrop-blur-sm"
        data-testid="host-surface.toolbar"
      >
        <div className="relative z-50">
          <button
            ref={sphereRef}
            type="button"
            aria-label="Inspect runtime"
            aria-expanded={menuOpen}
            data-testid="host-surface.sphere"
            data-status={status}
            onClick={() => {
              setIntroOpen(false);
              setMenuOpen((open) => !open);
            }}
            className="host-sphere relative z-50 flex size-7 items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span
              aria-hidden
              className="host-sphere-ring flex size-4 items-center justify-center rounded-full"
            >
              <span className="host-sphere-orb size-3.5 rounded-full" />
            </span>
          </button>
          {(menuOpen || introOpen) && (
            <div
              aria-hidden
              className="fixed inset-0 z-40 cursor-default"
              onClick={() => {
                setMenuOpen(false);
                setIntroOpen(false);
              }}
            />
          )}
          {menuOpen && (
            <div
              className="host-panel absolute top-full right-0 z-50 mt-1 w-72 rounded-md border border-border bg-popover p-1 text-popover-foreground"
              role="menu"
              data-testid="host-surface.menu"
            >
              <div className="flex flex-col gap-1 px-2 pt-1.5 pb-2">
                <span
                  className="text-xs font-medium text-foreground"
                  data-testid="host-surface.status"
                >
                  {STATUS_TEXT[status]}
                </span>
                {runtimeConfig?.account && (
                  <span
                    className="truncate font-mono text-xs text-muted-foreground"
                    data-testid="host-surface.published"
                  >
                    Published under {runtimeConfig.account}
                  </span>
                )}
                {ownership && (
                  <span
                    className="truncate text-xs text-muted-foreground"
                    data-testid="host-surface.owner"
                  >
                    This page · {ownership.owner}
                  </span>
                )}
              </div>
              <div aria-hidden className="my-1 h-px bg-border" />
              <button
                type="button"
                role="menuitem"
                data-testid="host-surface.inspect-item"
                onClick={openInspector}
                className={MENU_ITEM_CLASS}
              >
                <span className="text-sm font-medium text-foreground">Inspect this page</span>
                <span className="text-xs text-muted-foreground">
                  Composition, ownership, and publishing
                </span>
              </button>
              <Link
                to={pluginPath("/customize")}
                role="menuitem"
                data-testid="host-surface.customize-item"
                onClick={() => setMenuOpen(false)}
                className={MENU_ITEM_CLASS}
              >
                <span className="text-sm font-medium text-foreground">Customize this runtime</span>
                <span className="text-xs text-muted-foreground">Start with one change</span>
              </Link>
              <button
                type="button"
                role="menuitem"
                data-testid="host-surface.handoff-item"
                onClick={() => void copyHandoff()}
                className={MENU_ITEM_CLASS}
              >
                <span className="text-sm font-medium text-foreground">
                  Give this page to my agent
                </span>
                <span className="text-xs text-muted-foreground">
                  {copiedHandoff ? "Copied" : "Copy a prompt with this page's context"}
                </span>
              </button>
            </div>
          )}
          {introOpen && !menuOpen && !inspecting && (
            <div
              className="host-panel absolute top-full right-0 z-50 mt-1 w-72 rounded-md border border-border bg-popover p-3 text-popover-foreground"
              role="dialog"
              aria-label="Introducing the runtime window"
              data-testid="host-surface.intro"
            >
              <button
                type="button"
                aria-label="Dismiss"
                data-testid="host-surface.intro-close"
                onClick={() => setIntroOpen(false)}
                className="absolute top-2 right-2 rounded-sm p-1 text-sm leading-none text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                ×
              </button>
              <p className="pr-6 text-sm font-medium text-foreground">
                This page can be taken apart.
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Inspect its composition and publishing, or start customizing the runtime.
              </p>
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  onClick={openInspector}
                  data-testid="host-surface.intro-inspect"
                  className="rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  Inspect this page
                </button>
                <Link
                  to={pluginPath("/customize")}
                  data-testid="host-surface.intro-customize"
                  onClick={() => setIntroOpen(false)}
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                >
                  Make it yours →
                </Link>
              </div>
            </div>
          )}
        </div>
      </header>
      {children}
      {inspecting && (
        <Inspector
          runtimeConfig={runtimeConfig}
          runtimeMap={runtimeMap}
          status={status}
          version={version}
          composed={runtimeConfig?.ui?.compose?.remotes}
          onClose={closeInspector}
        />
      )}
    </div>
  );
}
