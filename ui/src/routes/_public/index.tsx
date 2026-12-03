import { ArrowRightIcon, ArrowUpRightIcon, CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { getSocialImageMeta } from "everything-dev/ui/metadata";
import { useState } from "react";
import { toast } from "sonner";
import { getAppName, pluginPath } from "@/app";
import { Button } from "@/components";
import { PageContainer } from "@/components/layout/page-container";
import { agentConnectorPrompt } from "@/lib/agent-handoff";
import { shareOrCopy } from "@/lib/share";
import { useRuntimeOrigin } from "@/lib/use-runtime-origin";

const HEADLINE = "The open runtime for composable apps";

const DESCRIPTION =
  "Compose apps from micro-service plugins with their own UI and API. Extend the platform without forking, and publish signed, verifiable runtime config.";

const QUICKSTART = `bos init your-app.everything.dev \\
  --extends dev.everything.near/everything.dev \\
  --account your-account.near`;

const CONCEPTS = [
  {
    title: "Compose",
    body: "Each plugin deploys on its own, with its own UI and API. The host composes them at runtime — replace one service without redeploying the app.",
    href: "/docs/book/04-composition",
  },
  {
    title: "Extend",
    body: "extends inherits the base platform; your config overrides only what changes. Releases pin the composition you named, so parent deploys never move your app.",
    href: "/docs/book/03-configuration",
  },
  {
    title: "Customize",
    body: "One host serves many runtimes, and each tenant resolves its own composition — replace interfaces, routes, or capabilities; vary them by tenant.",
    href: "/customize",
  },
  {
    title: "Publish",
    body: "The runtime config is signed and published to FastKV on NEAR. The host resolves that artifact, and bos verify checks the served bytes against it.",
    href: "/docs/book/09-publishing",
  },
];

export const Route = createFileRoute("/_public/")({
  loader: async ({ context }) => {
    return { runtimeConfig: context.runtimeConfig };
  },
  head: ({ loaderData }) => {
    const runtimeConfig = loaderData?.runtimeConfig;
    const title = getAppName(runtimeConfig);
    const fullTitle = `${title} — ${HEADLINE}`;
    const siteUrl = runtimeConfig?.hostUrl ?? "";
    return {
      meta: [
        { title: fullTitle },
        { name: "description", content: DESCRIPTION },
        ...getSocialImageMeta({
          imageUrl: siteUrl ? `${siteUrl}/metadata.png` : "/metadata.png",
          title: fullTitle,
          description: DESCRIPTION,
          siteName: title,
          siteUrl,
          alt: DESCRIPTION,
        }),
      ],
    };
  },
  component: LandingPage,
});

function LandingPage() {
  const { runtimeConfig } = Route.useLoaderData();
  const repository = runtimeConfig?.repository;
  const origin = useRuntimeOrigin(runtimeConfig);
  const prompt = agentConnectorPrompt(origin);
  const [copied, setCopied] = useState(false);

  const copyPrompt = async () => {
    try {
      const result = await shareOrCopy(prompt);
      if (result === "cancelled") return;
      setCopied(true);
      if (result === "copied") toast.success("Copied — paste it into your agent");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  };

  return (
    <PageContainer variant="wide" className="gap-16 sm:gap-20">
      <section className="flex max-w-3xl flex-col gap-6 pt-4 sm:pt-10">
        <h1 className="text-5xl font-semibold text-balance text-foreground sm:text-6xl">
          {HEADLINE}
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Every plugin is a micro-service you deploy on its own — its own UI, its own API. Compose
          them into an app over{" "}
          <a
            href="https://module-federation.io"
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-2 hover:no-underline"
          >
            Module Federation
          </a>
          , and swap any piece without rebuilding the rest. Extend the platform without forking, and
          publish signed, verifiable config on{" "}
          <a
            href="https://near.org"
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-2 hover:no-underline"
          >
            NEAR Protocol
          </a>
          .
        </p>
        <pre
          className="max-w-xl overflow-x-auto rounded-lg border border-border bg-card p-4 font-mono text-sm whitespace-pre-wrap text-foreground"
          data-testid="landing-agent-prompt"
        >
          {prompt}
        </pre>
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Button data-testid="landing-copy-agent" onClick={() => void copyPrompt()}>
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied — paste it into your agent" : "Copy for your agent"}
          </Button>
          <Link
            to="/connect"
            preload="intent"
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            data-testid="landing-connect"
          >
            Connect MCP manually
          </Link>
        </div>
        <details className="max-w-xl text-sm">
          <summary className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground">
            Start from the terminal
          </summary>
          <pre
            className="mt-3 overflow-x-auto rounded-lg border border-border bg-card p-4 font-mono text-sm text-foreground"
            data-testid="landing-quickstart"
          >
            {QUICKSTART}
          </pre>
        </details>
      </section>

      <section className="flex flex-col gap-8" data-testid="landing-features">
        <div className="grid gap-x-8 gap-y-10 sm:grid-cols-2">
          {CONCEPTS.map((concept) => {
            const href = concept.href.startsWith("/docs") ? pluginPath(concept.href) : concept.href;
            return (
              <Link
                key={concept.title}
                to={href}
                preload="intent"
                className="group flex flex-col gap-2"
              >
                <span className="text-3xl font-semibold text-foreground transition-colors group-hover:text-foreground/80 sm:text-4xl">
                  {concept.title}
                </span>
                <span className="text-sm leading-6 text-muted-foreground">{concept.body}</span>
              </Link>
            );
          })}
        </div>
        <p className="max-w-xl text-sm text-muted-foreground">
          What it's not: a hosted site builder. You write TypeScript, own your config, and run your
          own instance — the platform handles composition, not your code.
        </p>
      </section>

      <section
        className="flex max-w-2xl flex-col gap-6 border-t border-border pt-16 sm:gap-8 sm:pt-24"
        data-testid="landing-steps"
      >
        <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
          Everything is a starting point.
        </h2>
        <p className="text-lg text-muted-foreground">
          Use everything as it is. Or keep the runtime and change the rest: a different interface, a
          different plugin, a different everything for every tenant.
        </p>
        <p className="text-xl font-medium text-foreground">
          Make it yours. Then make it someone else's starting point.
        </p>
        <Link
          to="/customize"
          preload="intent"
          className="inline-flex items-center gap-2 text-base font-medium text-foreground transition-colors hover:text-foreground/80"
          data-testid="landing-customize"
        >
          See what you can change
          <ArrowRightIcon className="size-4" />
        </Link>
      </section>

      {repository && (
        <section className="flex flex-col gap-3 border-t border-border pt-8 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            Open source —{" "}
            <a
              href={repository}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-2 hover:no-underline"
            >
              view the repository
              <ArrowUpRightIcon className="size-3.5" />
            </a>
          </p>
        </section>
      )}
    </PageContainer>
  );
}
