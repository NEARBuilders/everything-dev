import type { ReactNode } from "react";
import type { ClientRuntimeConfig } from "@/app";
import { RuntimeControl } from "./runtime-control";

interface HostSurfaceProps {
  children: ReactNode;
  runtimeConfig?: Partial<ClientRuntimeConfig>;
}

export function HostSurface({ children, runtimeConfig }: HostSurfaceProps) {
  return (
    <div
      className="safe-area-inset flex min-h-svh w-full flex-col bg-background text-foreground"
      data-host-surface=""
    >
      {children}
      <RuntimeControl runtimeConfig={runtimeConfig} />
    </div>
  );
}
