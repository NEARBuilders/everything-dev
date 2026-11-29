import { MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useRouterState } from "@tanstack/react-router";
import type { ClientRuntimeConfig } from "@/app";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useMediaQuery } from "@/hooks";

interface RuntimeControlProps {
  runtimeConfig?: Partial<ClientRuntimeConfig>;
}

function RuntimeRow({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate font-mono text-xs" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}

function RuntimeSummary({ runtimeConfig }: RuntimeControlProps) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const sources = (runtimeConfig?.ui?.compose?.manifests ?? []).map((manifest) => manifest.name);

  return (
    <div className="flex flex-col gap-4" data-testid="runtime-control-panel">
      <dl className="flex flex-col gap-2">
        <RuntimeRow
          label="Runtime"
          value={runtimeConfig?.runtime?.title ?? runtimeConfig?.account ?? "Unknown"}
        />
        <RuntimeRow label="Account" value={runtimeConfig?.account ?? "Unknown"} />
        {runtimeConfig?.runtime?.gatewayId && (
          <RuntimeRow label="Gateway" value={runtimeConfig.runtime.gatewayId} />
        )}
        <RuntimeRow label="Path" value={pathname} testId="runtime-control-path" />
      </dl>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
          Composed sources
        </span>
        {sources.length > 0 ? (
          <ul className="flex flex-col gap-1">
            {sources.map((name) => (
              <li
                key={name}
                className="font-mono text-xs text-muted-foreground"
                data-testid="runtime-control-source"
              >
                {name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">None</p>
        )}
      </div>
    </div>
  );
}

export function RuntimeControl({ runtimeConfig }: RuntimeControlProps) {
  const isDesktop = useMediaQuery("(min-width: 640px)");

  const trigger = (
    <Button
      variant="outline"
      size="icon"
      aria-label="Inspect runtime"
      data-testid="runtime-control"
    >
      <MagnifyingGlassIcon />
    </Button>
  );

  if (isDesktop) {
    return (
      <div className="host-control-position fixed z-40">
        <Popover>
          <PopoverTrigger render={trigger} />
          <PopoverContent align="end">
            <PopoverTitle>Runtime</PopoverTitle>
            <PopoverDescription>Public context for the active runtime.</PopoverDescription>
            <RuntimeSummary runtimeConfig={runtimeConfig} />
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return (
    <div className="host-control-position fixed z-40">
      <Sheet>
        <SheetTrigger render={trigger} />
        <SheetContent side="bottom">
          <SheetTitle className="sr-only">Inspect runtime</SheetTitle>
          <SheetDescription className="sr-only">
            Public context for the active runtime.
          </SheetDescription>
          <div className="px-6 pb-6">
            <RuntimeSummary runtimeConfig={runtimeConfig} />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
