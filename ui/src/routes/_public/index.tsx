import { ArrowRightIcon, ArrowUpRightIcon } from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { getSocialImageMeta } from "everything-dev/ui/metadata";
import { getAppName, getRepository } from "@/app";
import { Button } from "@/components";
import { SectionHeader } from "@/components/app-components";
import { PageContainer } from "@/components/layout/page-container";

const HEADLINE = "The open runtime for composable apps";

const DESCRIPTION =
  "Compose apps from micro-service plugins with their own UI and API. Extend the platform without forking, and publish signed, verifiable runtime config.";

const QUICKSTART = `bos init your-app.everything.dev \\
  --extends dev.everything.near/everything.dev \\
  --account your-account.near`;

const FEATURES = [
  {
    title: "Micro-services, not monoliths",
    body: "Each plugin deploys on its own, with its own UI and API. The host composes them at runtime through Module Federation — replace one service without redeploying the app.",
  },
  {
    title: "Upgrade without forking",
    body: "extends inherits the base platform; your config overrides only what changes. Releases pin the composition you named, so parent deploys never move your app.",
  },
  {
    title: "What you publish is what runs",
    body: "The runtime config is signed and published to FastKV on NEAR. The host resolves that artifact, and bos verify checks the served bytes against it.",
  },
  {
    title: "Multi-tenant by default",
    body: "One host serves many runtimes: each tenant resolves its own composition and domain. Tenancy is request-scoped config resolution, not a per-app rebuild.",
  },
];

const STEPS = [
  {
    title: "Compose",
    body: "Assemble your app from published plugins — auth, registry, proposals, votes, and more load through the shared runtime.",
  },
  {
    title: "Inherit",
    body: "Extend the base platform instead of forking. Your config overrides only what changes and inherits everything else.",
  },
  {
    title: "Publish",
    body: "Your composition is published on-chain under your account, signed and verifiable. Deploy your own instance — the same universal host image serves every runtime.",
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
  const title = getAppName(runtimeConfig);
  const repository = getRepository(runtimeConfig);

  return (
    <PageContainer variant="wide" className="gap-20 sm:gap-24">
      <section className="flex max-w-3xl flex-col gap-6 pt-4 sm:pt-10">
        <p className="text-sm font-medium uppercase tracking-widest text-muted-foreground">
          {title}
        </p>
        <h1 className="text-5xl font-semibold text-balance text-foreground sm:text-6xl">
          {HEADLINE}
        </h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          Every plugin is a micro-service you deploy on its own — its own UI, its own API. Compose
          them into an app over Module Federation, and swap any piece without rebuilding the rest.
          Extend the platform without forking, and publish config that's signed and verifiable.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            size="lg"
            nativeButton={false}
            render={<Link to="/about" data-testid="landing-about" />}
          >
            About the platform
            <ArrowRightIcon />
          </Button>
          <Button
            size="lg"
            variant="outline"
            nativeButton={false}
            render={<Link to="/dashboard" data-testid="landing-open" />}
          >
            Open the app
          </Button>
        </div>
        <pre
          className="max-w-xl overflow-x-auto rounded-lg border border-border bg-card p-4 font-mono text-sm text-foreground"
          data-testid="landing-quickstart"
        >
          {QUICKSTART}
        </pre>
      </section>

      <section className="flex flex-col gap-6" data-testid="landing-features">
        <SectionHeader title="Why composable" />
        <div className="grid gap-8 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <div key={feature.title} className="flex flex-col gap-2">
              <h3 className="text-lg font-medium text-foreground">{feature.title}</h3>
              <p className="text-sm text-muted-foreground">{feature.body}</p>
            </div>
          ))}
        </div>
        <p className="max-w-xl text-sm text-muted-foreground">
          What it's not: a hosted site builder. You write TypeScript, own your config, and run your
          own instance — the platform handles composition, not your code.
        </p>
      </section>

      <section className="flex flex-col gap-6" data-testid="landing-steps">
        <SectionHeader title="How it works" />
        <ol className="grid gap-8 sm:grid-cols-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex flex-col gap-3">
              <h3 className="text-lg font-medium text-foreground">
                <span className="text-muted-foreground">{index + 1}. </span>
                {step.title}
              </h3>
              <p className="text-sm text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      {repository && (
        <section className="flex flex-col gap-6 border-t border-border pt-12 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-xl font-semibold text-foreground">Open source</h2>
            <p className="text-sm text-muted-foreground">{repository}</p>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              variant="ghost"
              nativeButton={false}
              render={(props) => (
                <a {...props} href={repository} target="_blank" rel="noopener noreferrer" />
              )}
            >
              View the repository
              <ArrowUpRightIcon />
            </Button>
          </div>
        </section>
      )}
    </PageContainer>
  );
}
