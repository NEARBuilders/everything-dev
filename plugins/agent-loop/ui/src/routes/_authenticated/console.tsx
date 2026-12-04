import { ArrowUpIcon, PlusIcon, SparkleIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import type { ClientRuntimeConfig } from "everything-dev/types";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { createAgentLoopApiClient } from "@/lib/api";
import "../../styles.css";

function resolveClientConfig(runtimeConfig?: Partial<ClientRuntimeConfig>): {
  hostUrl: string;
  rpcBase: "/api/rpc";
} {
  return {
    hostUrl:
      runtimeConfig?.hostUrl ?? (typeof window !== "undefined" ? window.location.origin : ""),
    rpcBase: (runtimeConfig?.rpcBase ?? "/api/rpc") as "/api/rpc",
  };
}

export const Route = createFileRoute("/_authenticated/console")({
  head: () => ({
    meta: [{ title: "Agent Loop" }],
  }),
  staticData: {
    nav: {
      label: "Agent Loop",
      icon: "sparkles",
      order: 90,
    },
  },
  component: AgentLoopConsole,
});

interface SessionSummary {
  sessionId: string;
  prompt: string;
  status: "idle" | "working";
  createdAt: string;
}

interface TranscriptItem {
  seq: number;
  type: "user" | "assistant";
  text: string;
}

function AgentLoopConsole() {
  const { runtimeConfig } = useRouter().options.context;
  const client = useMemo(
    () => createAgentLoopApiClient(resolveClientConfig(runtimeConfig)),
    [runtimeConfig?.hostUrl, runtimeConfig?.rpcBase],
  );
  const queryClient = useQueryClient();

  const [prompt, setPrompt] = useState("");
  const [withWorkspace, setWithWorkspace] = useState(false);
  const [activeId, setActiveId] = useState<string | undefined>(undefined);

  const sessions = useQuery({
    queryKey: ["agent-loop", "sessions"],
    queryFn: async () => (await client.sessionList({})).sessions,
  });

  const active: SessionSummary | undefined = sessions.data?.find(
    (session) => session.sessionId === activeId,
  );

  const history = useQuery({
    queryKey: ["agent-loop", "history", activeId],
    enabled: activeId !== undefined,
    refetchInterval: (query) =>
      query.state.data?.items ? (active?.status === "working" ? 1500 : 8000) : false,
    queryFn: async () => client.sessionHistory({ sessionId: activeId!, take: 200 }),
  });

  const createSession = useMutation({
    mutationFn: async () => {
      const trimmed = prompt.trim();
      if (!trimmed) return;
      const created = await client.sessionCreate({ prompt: trimmed, workspace: withWorkspace });
      setPrompt("");
      setActiveId(created.sessionId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-loop", "sessions"] });
      toast.success("Session created");
    },
    onError: (error) => toast.error(String(error).slice(0, 200)),
  });

  const deleteSession = useMutation({
    mutationFn: async (sessionId: string) => {
      await client.sessionDelete({ sessionId });
      if (activeId === sessionId) setActiveId(undefined);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-loop", "sessions"] });
      toast.success("Session deleted — its workspace is released");
    },
    onError: (error) => toast.error(String(error).slice(0, 200)),
  });

  const send = useMutation({
    mutationFn: async (text: string) => {
      if (!activeId) return;
      await (active?.status === "working"
        ? client.sessionSteer({ sessionId: activeId, text })
        : client.sessionSend({ sessionId: activeId, text }));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent-loop", "history", activeId] });
    },
    onError: (error) => toast.error(String(error).slice(0, 200)),
  });

  const items: TranscriptItem[] = history.data?.items ?? [];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-6 sm:px-8">
      <header
        className="flex items-center gap-2 text-sm font-medium text-muted-foreground"
        data-testid="agent-loop.heading"
      >
        <SparkleIcon className="size-4" />
        Agent Loop
      </header>

      <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
        <p className="text-xs text-muted-foreground">
          One prompt, a hosted session. Its tools are this runtime's own MCP surface, reached with a
          key scoped to your namespace — the model never sees it.
        </p>
        <Textarea
          data-testid="agent-loop.prompt"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="The one-prompt: compose → verify → publish for this namespace…"
          rows={3}
        />
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              data-testid="agent-loop.workspace-toggle"
              checked={withWorkspace}
              onChange={(event) => setWithWorkspace(event.target.checked)}
            />
            sandbox workspace (a lease-scoped container: init, compose, verify inside)
          </label>
          <Button
            data-testid="agent-loop.create"
            disabled={createSession.isPending || prompt.trim().length === 0}
            onClick={() => createSession.mutate()}
          >
            <PlusIcon className="size-4" />
            {createSession.isPending ? "Creating…" : "Create session"}
          </Button>
        </div>
      </section>

      {sessions.data !== undefined && sessions.data.length > 0 && (
        <section className="flex flex-col gap-2" data-testid="agent-loop.sessions">
          <p className="text-xs font-medium text-muted-foreground">Sessions</p>
          <div className="flex flex-col gap-1">
            {sessions.data.map((session) => (
              <div
                key={session.sessionId}
                className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm ${
                  session.sessionId === activeId ? "border-primary" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveId(session.sessionId)}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 hover:bg-accent"
                >
                  <span className="truncate">{session.prompt}</span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                    {session.status === "working" && <Spinner className="size-3" />}
                    <span
                      className={
                        session.status === "working" ? "text-foreground" : "text-muted-foreground"
                      }
                    >
                      {session.status}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="agent-loop.delete"
                  aria-label="Delete session"
                  className="shrink-0 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-destructive hover:text-destructive-foreground"
                  onClick={() => deleteSession.mutate(session.sessionId)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {activeId !== undefined && (
        <section
          className="flex flex-col gap-4 rounded-lg border bg-card p-4"
          data-testid="agent-loop.transcript"
        >
          <div className="flex flex-col gap-3">
            {items.length === 0 && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {active?.status === "working"
                  ? "The turn is running…"
                  : "No messages yet — send the session its next instruction."}
              </p>
            )}
            {items.map((item) => (
              <div
                key={item.seq}
                data-testid={`agent-loop.item-${item.type}`}
                className={`flex flex-col gap-1 rounded-md px-3 py-2 text-sm ${
                  item.type === "user"
                    ? "ml-auto max-w-[85%] bg-primary text-primary-foreground"
                    : "mr-auto max-w-[85%] bg-muted"
                }`}
              >
                <span className="whitespace-pre-wrap break-words">{item.text}</span>
              </div>
            ))}
            {active?.status === "working" && (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Spinner className="size-3" /> working…
              </div>
            )}
          </div>

          <Composer
            disabled={send.isPending}
            working={active?.status === "working"}
            onSubmit={(text) => send.mutate(text)}
          />
        </section>
      )}
    </div>
  );
}

function Composer({
  disabled,
  working,
  onSubmit,
}: {
  disabled: boolean;
  working: boolean | undefined;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const submit = () => {
    const trimmed = text.trim();
    if (!trimmed || disabled) return;
    onSubmit(trimmed);
    setText("");
  };
  return (
    <div className="flex items-end gap-2">
      <Textarea
        data-testid="agent-loop.composer"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder={working ? "Steer the working turn…" : "Send the next instruction…"}
        rows={2}
      />
      <Button data-testid="agent-loop.send" size="icon" disabled={disabled} onClick={submit}>
        <ArrowUpIcon className="size-4" />
      </Button>
    </div>
  );
}
