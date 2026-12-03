import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RuntimeMapData, RuntimeWindowConfig, VersionPayload, WindowStatus } from "./inspect";
import { deriveWindowStatus, Inspector, useHostEndpoint } from "./inspect";

export type { RuntimeMapData, RuntimeWindowConfig, WindowStatus };

const STATUS_CLASS: Record<WindowStatus, string> = {
  ok: "bg-success",
  pending: "bg-warning",
  restart: "bg-destructive",
  unknown: "bg-muted-foreground/50",
};

interface HostSurfaceProps {
  children: ReactNode;
  runtimeConfig?: RuntimeWindowConfig;
  runtimeMap?: RuntimeMapData;
}

export function HostSurface({ children, runtimeConfig, runtimeMap }: HostSurfaceProps) {
  const [inspecting, setInspecting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const sphereRef = useRef<HTMLButtonElement>(null);
  const version = useHostEndpoint<VersionPayload>("/.well-known/version", 30_000);
  const status = deriveWindowStatus(version);

  const closeInspector = useCallback(() => {
    setInspecting(false);
    sphereRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!inspecting) setMenuOpen(false);
  }, [inspecting]);

  return (
    <div
      className="relative flex min-h-svh w-full flex-col bg-background text-foreground"
      data-host-surface=""
    >
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 z-40 ring-1 ring-inset ring-border/70"
        data-testid="host-surface.frame"
      />
      <header
        className="sticky top-0 z-30 flex h-7 shrink-0 items-center justify-end border-b border-border/60 bg-background/85 pr-2 pt-[env(safe-area-inset-top,0px)] backdrop-blur"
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
            onClick={() => setMenuOpen((open) => !open)}
            className="relative z-50 flex size-7 items-center justify-center rounded-full hover:bg-muted/60"
          >
            <span
              className={`size-3 rounded-full ring-1 ring-inset ring-foreground/25 ${STATUS_CLASS[status]}`}
            />
          </button>
          {menuOpen && (
            <>
              <div
                aria-hidden
                className="fixed inset-0 z-40 cursor-default"
                onClick={() => setMenuOpen(false)}
              />
              <div
                className="absolute top-full right-0 z-50 mt-1 min-w-44 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
                role="menu"
                data-testid="host-surface.menu"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="host-surface.inspect-item"
                  onClick={() => {
                    setMenuOpen(false);
                    setInspecting(true);
                  }}
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted"
                >
                  Inspect
                </button>
              </div>
            </>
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
