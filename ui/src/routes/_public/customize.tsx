import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  PaintBrushIcon,
} from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { pluginPath } from "@/app";
import { Button } from "@/components";
import { PageContainer, PageHeader } from "@/components/app-components";
import { type CustomizeTask, customizeTaskPrompt } from "@/lib/agent-handoff";
import { pageTitle } from "@/lib/page-title";
import { shareOrCopy } from "@/lib/share";
import { useRuntimeOrigin } from "@/lib/use-runtime-origin";

interface CustomizeRow {
  task: CustomizeTask;
  testId: string;
  title: string;
  description: string;
  docPath: string;
  docLabel: string;
}

const ROWS: CustomizeRow[] = [
  {
    task: "change-page",
    testId: "customize.change-page",
    title: "Change a page",
    description: "Replace this interface with your own.",
    docPath: "/docs/book/03-configuration",
    docLabel: "Configuration",
  },
  {
    task: "swap-capability",
    testId: "customize.swap-capability",
    title: "Swap a capability",
    description: "Keep the app; replace one of the plugins or UI sources inside it.",
    docPath: "/docs/book/04-composition",
    docLabel: "Composition",
  },
  {
    task: "tenant-variant",
    testId: "customize.tenant-variant",
    title: "Create a tenant variant",
    description: "Same runtime, different interface or composition — not just a different theme.",
    docPath: "/docs/book/12-tenancy-and-direction",
    docLabel: "Tenancy",
  },
];

export const Route = createFileRoute("/_public/customize")({
  loader: async ({ context }) => {
    return { runtimeConfig: context.runtimeConfig };
  },
  head: ({ match }) => ({
    meta: [
      { title: pageTitle("Make it yours", match.context.runtimeConfig) },
      {
        name: "description",
        content:
          "Change a page, swap a capability, or create a tenant variant — with your agent doing the work.",
      },
    ],
  }),
  component: CustomizePage,
});

function CustomizePage() {
  const { runtimeConfig } = Route.useLoaderData();
  const origin = useRuntimeOrigin(runtimeConfig);
  const [copied, setCopied] = useState<CustomizeTask | null>(null);

  const copy = async (task: CustomizeTask) => {
    try {
      const result = await shareOrCopy(customizeTaskPrompt(task, origin));
      if (result === "cancelled") return;
      setCopied(task);
      if (result === "copied") toast.success("Copied — paste it into your agent");
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  };

  return (
    <PageContainer variant="default">
      <PageHeader
        headerTestId="customize.heading"
        icon={PaintBrushIcon}
        title="Make it yours"
        description="Start with one change. Your agent can take it from there."
      />

      <div className="flex flex-col divide-y divide-border border-y border-border">
        {ROWS.map((row) => (
          <section
            key={row.task}
            className="flex flex-col gap-4 py-10 first:pt-6 last:pb-6"
            data-testid={row.testId}
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-xl font-semibold text-foreground">{row.title}</h2>
              <p className="text-sm text-muted-foreground">{row.description}</p>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <Button
                variant="outline"
                data-testid={`${row.testId}.copy`}
                onClick={() => void copy(row.task)}
              >
                {copied === row.task ? <CheckIcon /> : <CopyIcon />}
                {copied === row.task ? "Copied" : "Copy this task for your agent"}
              </Button>
              <Link
                to={pluginPath(row.docPath)}
                preload="intent"
                className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                Read about {row.docLabel.toLowerCase()}
                <ArrowUpRightIcon className="size-3.5" />
              </Link>
            </div>
          </section>
        ))}
      </div>

      <p className="flex items-center gap-2 pt-10 text-sm text-muted-foreground">
        <ArrowRightIcon className="size-4" />
        Prefer to look first? The sphere in the top-right inspects what this page is made of.
      </p>
    </PageContainer>
  );
}
