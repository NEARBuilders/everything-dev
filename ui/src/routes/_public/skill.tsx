import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  SparkleIcon,
  TerminalIcon,
} from "@phosphor-icons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { getAppName } from "@/app";
import { Button } from "@/components";
import { PageContainer, PageHeader } from "@/components/app-components";
import { agentConnectorPrompt } from "@/lib/agent-handoff";
import { pageTitle } from "@/lib/page-title";
import { shareOrCopy } from "@/lib/share";
import { useRuntimeOrigin } from "@/lib/use-runtime-origin";

const INTENT_REGISTRY_URL = "https://tanstack.com/intent/registry/everything-dev";

const TASKS = [
  {
    id: "explore",
    title: "Explore this app",
    description: "Read and write through MCP, REST, or RPC — no clone required.",
    pkg: "everything-dev",
    skill: "talk-to-the-app",
  },
  {
    id: "change",
    title: "Change this app",
    description: "File-based routing, the API client, auth client, SSR, and the sidebar.",
    pkg: "everything-dev",
    skill: "ui-integration",
    note: "Adding an API? Use everything-dev#add-a-route instead.",
  },
  {
    id: "create",
    title: "Create my own runtime",
    description: "bos init, sync from upstream, upgrade framework packages.",
    pkg: "everything-dev",
    skill: "init-upgrade",
  },
  {
    id: "publish",
    title: "Publish and deploy",
    description: "Publish the resolved config to FastKV, deploy, and verify.",
    pkg: "everything-dev",
    skill: "publish-sync",
  },
];

const SKILL_FAMILY = [
  {
    pkg: "everything-dev",
    skills: [
      "talk-to-the-app",
      "add-a-route",
      "ui-integration",
      "plugin-development",
      "api-and-auth",
      "dev-workflow",
      "extends-config",
      "init-upgrade",
      "publish-sync",
      "registry",
      "super-app",
      "code-style",
      "cli-reference",
    ],
  },
  {
    pkg: "every-plugin",
    skills: ["plugin-development", "plugin-client", "plugin-testing"],
  },
  {
    pkg: "better-near-auth",
    skills: ["auth-plugin", "client", "siwn", "relay", "subaccount", "tanstack"],
  },
];

export const Route = createFileRoute("/_public/skill")({
  loader: async ({ context }) => {
    return { runtimeConfig: context.runtimeConfig };
  },
  head: ({ match }) => ({
    meta: [
      { title: pageTitle("For agents", match.context.runtimeConfig) },
      {
        name: "description",
        content: "Choose one task, copy a prompt, or load the matching skill.",
      },
    ],
  }),
  component: SkillPage,
});

function SkillPage() {
  const { runtimeConfig } = Route.useLoaderData();
  const appName = getAppName(runtimeConfig);
  const origin = useRuntimeOrigin(runtimeConfig);
  const [copied, setCopied] = useState<string | null>(null);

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
      <Button
        variant="ghost"
        size="sm"
        className="-mb-6 self-start"
        nativeButton={false}
        render={<Link to="/about" data-testid="skill.back" />}
      >
        <ArrowLeftIcon />
        About
      </Button>
      <PageHeader
        headerTestId="skill.heading"
        icon={SparkleIcon}
        title="For agents"
        description={`Choose one task. Copy a prompt or load the matching skill to run, change, and publish ${appName}.`}
        actions={
          <>
            <Button
              data-testid="skill.copy"
              onClick={() => void copy("prompt", agentConnectorPrompt(origin))}
            >
              {copied === "prompt" ? <CheckIcon /> : <CopyIcon />}
              {copied === "prompt" ? "Copied" : "Copy prompt"}
            </Button>
            <Button
              variant="outline"
              nativeButton={false}
              render={(props) => (
                <a
                  {...props}
                  href="/skill.md"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="skill.raw-link"
                />
              )}
            >
              <FileTextIcon />
              skill.md
            </Button>
          </>
        }
      />

      <p className="text-sm text-muted-foreground">
        Load ONE skill for the task in front of you — each covers its common case and points to
        references for the rest.
      </p>

      <section className="flex flex-col gap-4" data-testid="skill.tasks">
        {TASKS.map((task) => {
          const rawUrl = `/skills/${task.pkg}/${task.skill}/SKILL.md`;
          const command = `npx @tanstack/intent@latest load ${task.pkg}#${task.skill}`;
          return (
            <div
              key={task.id}
              className="flex flex-col gap-2 border-b border-border pb-4 last:border-b-0"
              data-testid={`skill.task-${task.id}`}
            >
              <h2 className="text-lg font-medium text-foreground">{task.title}</h2>
              <p className="text-sm text-muted-foreground">{task.description}</p>
              {task.note && <p className="text-sm text-muted-foreground">{task.note}</p>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Button
                  variant="outline"
                  size="sm"
                  data-testid={`skill.copy-${task.id}`}
                  onClick={() => void copy(task.id, command)}
                >
                  <TerminalIcon />
                  {copied === task.id ? <CheckIcon /> : <CopyIcon />}
                  {copied === task.id ? "Copied" : `Copy ${task.pkg}#${task.skill}`}
                </Button>
                <a
                  href={rawUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  raw SKILL.md
                  <ArrowUpRightIcon className="size-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </section>

      <section
        className="flex flex-col gap-4 border-t border-border pt-8"
        data-testid="skill.family"
      >
        <details>
          <summary className="cursor-pointer text-sm font-medium text-foreground">
            Browse all skills
          </summary>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {SKILL_FAMILY.map((group) => (
              <div
                key={group.pkg}
                className="flex flex-col gap-2 rounded-2xl border border-border p-4"
                data-testid={`skill.family-${group.pkg}`}
              >
                <h3 className="font-mono text-sm font-medium text-foreground">{group.pkg}</h3>
                <ul className="flex flex-col gap-1">
                  {group.skills.map((skill) => (
                    <li key={skill}>
                      <a
                        href={`/skills/${group.pkg}/${skill}/SKILL.md`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                        data-testid={`skill.family-${group.pkg}-${skill}`}
                      >
                        {skill}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
        <Button
          variant="link"
          className="self-start"
          nativeButton={false}
          render={(props) => (
            <a {...props} href={INTENT_REGISTRY_URL} target="_blank" rel="noopener noreferrer" />
          )}
        >
          Browse the Intent registry
          <ArrowUpRightIcon />
        </Button>
      </section>
    </PageContainer>
  );
}
