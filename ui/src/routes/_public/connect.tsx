import {
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  KeyIcon,
  PlugsConnectedIcon,
  SparkleIcon,
  TerminalIcon,
} from "@phosphor-icons/react";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { useSession } from "@/app";
import { Button } from "@/components";
import { PageContainer, PageHeader } from "@/components/app-components";
import { agentConnectorPrompt } from "@/lib/agent-handoff";
import { pageTitle } from "@/lib/page-title";
import { shareOrCopy } from "@/lib/share";
import { useRuntimeOrigin } from "@/lib/use-runtime-origin";

type ClientFormat = "claude" | "json";

const CLIENT_FORMATS: { id: ClientFormat; label: string }[] = [
  { id: "claude", label: "Claude Code" },
  { id: "json", label: "Generic MCP JSON" },
];

function claudeSnippet(origin: string): string {
  return `claude mcp add --transport http everything-dev ${origin}/api/mcp --header "x-api-key: api_..."`;
}

function jsonSnippet(origin: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "everything-dev": {
          type: "http",
          url: `${origin}/api/mcp`,
          headers: { "x-api-key": "api_..." },
        },
      },
    },
    null,
    2,
  );
}

export const Route = createFileRoute("/_public/connect")({
  validateSearch: (search: Record<string, unknown>): { key?: "created" } =>
    search.key === "created" ? { key: "created" } : {},
  loader: async ({ context }) => {
    return { runtimeConfig: context.runtimeConfig };
  },
  head: ({ match }) => ({
    meta: [
      { title: pageTitle("Connect your agent", match.context.runtimeConfig) },
      {
        name: "description",
        content:
          "Point an MCP client at this runtime's API and authenticate it with an API key or bos login.",
      },
    ],
  }),
  component: ConnectPage,
});

function ConnectPage() {
  const { runtimeConfig } = Route.useLoaderData();
  const { key } = Route.useSearch();
  const { data: session } = useSession();
  const signedIn = !!session?.user;

  const origin = useRuntimeOrigin(runtimeConfig);
  const [format, setFormat] = useState<ClientFormat>("claude");
  const [copied, setCopied] = useState<string | null>(null);

  const apiKeyReturn = "/connect?key=created";
  const apiKeysHref = `/settings/api-keys?create=1&redirect=${encodeURIComponent(apiKeyReturn)}`;
  const loginHref = `/login?redirect=${encodeURIComponent(apiKeysHref)}`;

  const snippet = format === "claude" ? claudeSnippet(origin) : jsonSnippet(origin);

  const copy = async (id: string, text: string) => {
    try {
      const result = await shareOrCopy(text);
      if (result === "cancelled") return;
      setCopied(id);
      if (result === "copied") toast.success("Copied");
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error("Couldn't copy. Select the text and copy it instead.");
    }
  };

  return (
    <PageContainer variant="default">
      <PageHeader
        headerTestId="connect.heading"
        icon={PlugsConnectedIcon}
        title="Connect your agent"
        description="Point an MCP client at this runtime, then authenticate it with an API key."
        actions={
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/skill" preload="intent" />}
          >
            <SparkleIcon />
            Pick a task for your agent
          </Button>
        }
      />

      {key === "created" && (
        <p
          className="flex items-center gap-2 text-sm text-success-muted-foreground"
          data-testid="connect.key-created"
        >
          <CheckIcon />
          API key created — paste it into your agent's config.
        </p>
      )}

      <section className="flex flex-col gap-3" data-testid="connect.endpoint-section">
        <h2 className="text-lg font-medium text-foreground">MCP endpoint</h2>
        <div className="flex items-center gap-3 rounded-2xl bg-muted py-2 pr-2 pl-4">
          <PlugsConnectedIcon className="size-5 shrink-0 text-muted-foreground" />
          <code
            className="min-w-0 flex-1 truncate font-mono text-sm text-foreground"
            data-testid="connect.endpoint"
          >
            {origin}/api/mcp
          </code>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Copy endpoint"
            onClick={() => void copy("endpoint", `${origin}/api/mcp`)}
          >
            {copied === "endpoint" ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Streamable HTTP, stateless. Tools are generated from the API's OpenAPI spec —{" "}
          <a
            href="/.well-known/mcp.json"
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-2 hover:no-underline"
          >
            discovery descriptor
          </a>
          .
        </p>
      </section>

      <section className="flex flex-col gap-3" data-testid="connect.config-section">
        <h2 className="text-lg font-medium text-foreground">Client config</h2>
        <div className="flex gap-1" role="tablist" aria-label="Client format">
          {CLIENT_FORMATS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={format === entry.id}
              data-testid={`connect.format-${entry.id}`}
              onClick={() => setFormat(entry.id)}
              className={`rounded-full px-3 py-1.5 text-sm transition-colors ${
                format === entry.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <pre
          className="overflow-x-auto rounded-2xl border border-border bg-card p-4 font-mono text-sm text-foreground"
          data-testid="connect.config"
        >
          {snippet}
        </pre>
        <div>
          <Button
            variant="outline"
            data-testid="connect.copy-config"
            onClick={() => void copy("config", snippet)}
          >
            {copied === "config" ? <CheckIcon /> : <CopyIcon />}
            {copied === "config" ? "Copied" : "Copy config"}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Replace <code className="font-mono text-xs">api_...</code> with your key after creating
          it. The website never sees or stores your agent's key.
        </p>
      </section>

      <section className="flex flex-col gap-3" data-testid="connect.auth-section">
        <h2 className="text-lg font-medium text-foreground">Authenticate</h2>
        <p className="text-sm text-muted-foreground">
          Every API surface — REST, RPC, and MCP — requires a session or an API key.
        </p>
        <ClientOnly fallback={<div className="h-11" />}>
          <div>
            <Button
              nativeButton={false}
              render={(props) => (
                <a
                  {...props}
                  href={signedIn ? apiKeysHref : loginHref}
                  data-testid="connect.auth-api-key"
                />
              )}
            >
              <KeyIcon />
              {signedIn ? "Create an agent API key" : "Sign in to create an API key"}
            </Button>
          </div>
        </ClientOnly>
        <div
          className="flex items-center gap-3 rounded-2xl bg-muted py-2 pr-2 pl-4"
          data-testid="connect.bos-login"
        >
          <TerminalIcon className="size-5 shrink-0 text-muted-foreground" />
          <code className="min-w-0 flex-1 truncate font-mono text-sm text-foreground">
            bos login
          </code>
        </div>
        <p className="text-sm text-muted-foreground">
          From a machine with a browser, your agent can run{" "}
          <code className="font-mono text-xs">bos login</code> once and use the session it creates —
          no key pasting required.
        </p>
      </section>

      <section className="flex flex-col gap-2 border-t border-border pt-8">
        <h2 className="text-lg font-medium text-foreground">Learn more</h2>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <a
            href="/llms.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-foreground underline underline-offset-2 hover:no-underline"
          >
            llms.txt
            <ArrowUpRightIcon className="size-3.5" />
          </a>
          <a
            href="/skill.md"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-foreground underline underline-offset-2 hover:no-underline"
          >
            skill.md
            <ArrowUpRightIcon className="size-3.5" />
          </a>
        </div>
        <p className="text-xs text-muted-foreground">{agentConnectorPrompt(origin)}</p>
      </section>
    </PageContainer>
  );
}
