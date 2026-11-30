import { createFileRoute } from "@tanstack/react-router";
import { remoteComponent } from "everything-dev/ui/remote";
import { type ComponentType, type ReactNode, Suspense, useEffect, useMemo, useState } from "react";
import "../../styles.css";

export const Route = createFileRoute("/_public/docs/components-preview")({
  head: () => ({
    meta: [{ title: "Components preview" }],
  }),
  component: ComponentsPreview,
});

type ButtonProps = { children?: ReactNode; variant?: string };
type InputProps = { placeholder?: string };
type PartProps = { children?: ReactNode; value?: string; render?: ReactNode; className?: string };
type TabsRootProps = { children?: ReactNode; defaultValue?: string };

function runtimeComponents(providerName: string) {
  const part = (namedExport: string): ComponentType<PartProps> =>
    remoteComponent<PartProps>(providerName, "./components", namedExport);
  return {
    Button: remoteComponent<ButtonProps>(providerName, "./components", "Button"),
    Input: remoteComponent<InputProps>(providerName, "./components", "Input"),
    Card: {
      Root: remoteComponent<{ children?: ReactNode }>(providerName, "./components", "Card"),
      Content: part("CardContent"),
    },
    Tabs: {
      Root: remoteComponent<TabsRootProps>(providerName, "./components", "Tabs"),
      List: part("TabsList"),
      Trigger: part("TabsTrigger"),
      Content: part("TabsContent"),
    },
    Popover: {
      Root: remoteComponent<{ children?: ReactNode }>(providerName, "./components", "Popover"),
      Trigger: part("PopoverTrigger"),
      Content: part("PopoverContent"),
    },
  };
}

function ComponentsPreview() {
  const context = Route.useRouteContext();
  const providerName = context.runtimeConfig?.ui?.name ?? "ui";
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const components = useMemo(() => runtimeComponents(providerName), [providerName]);
  const { Button, Input, Card, Tabs, Popover } = components;

  const pending = (
    <p className="text-muted-foreground" data-testid="components-preview-pending">
      Loading runtime components…
    </p>
  );

  if (!mounted) {
    return (
      <div className="mx-auto w-full max-w-[42rem] px-4 py-8" data-testid="components-preview">
        {pending}
      </div>
    );
  }

  return (
    <div
      className="mx-auto flex w-full max-w-[42rem] flex-col gap-6 px-4 py-8"
      data-testid="components-preview"
    >
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">Components preview</h1>
        <p className="text-muted-foreground">
          Consuming the active provider <span className="font-mono">{providerName}</span> through
          the root <span className="font-mono">./components</span> export.
        </p>
      </header>

      <Suspense fallback={pending}>
        <Card.Root>
          <Card.Content className="flex flex-col gap-4">
            <p>Card, button, and input come from the runtime export.</p>
            <Button data-testid="components-preview-button">Runtime button</Button>
            <Input placeholder="Runtime input" data-testid="components-preview-input" />
          </Card.Content>
        </Card.Root>

        <Tabs.Root defaultValue="one">
          <Tabs.List>
            <Tabs.Trigger value="one">One</Tabs.Trigger>
            <Tabs.Trigger value="two">Two</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="one">First panel from the runtime export.</Tabs.Content>
          <Tabs.Content value="two">Second panel from the runtime export.</Tabs.Content>
        </Tabs.Root>

        <Popover.Root>
          <Popover.Trigger
            render={
              <Button variant="outline" data-testid="components-preview-popover-trigger">
                Open runtime popover
              </Button>
            }
          />
          <Popover.Content data-testid="components-preview-popover-content">
            <p>Portal content inherits the runtime theme variables.</p>
          </Popover.Content>
        </Popover.Root>
      </Suspense>
    </div>
  );
}
