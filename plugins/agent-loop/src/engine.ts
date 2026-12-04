import { LanguageModel, McpClient, McpProtocol, Tool, Toolkit } from "effect/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Closeable, close as closeScope, make as makeScope } from "effect/Scope";
import type { WorkspaceHandle } from "./workspace";

export interface SessionItem {
  readonly seq: number;
  readonly type: "user" | "assistant";
  readonly text: string;
}

interface Session {
  readonly id: string;
  readonly userId: string;
  readonly prompt: string;
  readonly createdAt: Date;
  items: Array<SessionItem>;
  seq: number;
  queue: Array<string>;
  working: boolean;
  readonly scope: Closeable;
  readonly mcp: Effect.Effect<McpClient.McpClient>;
  readonly workspace?: WorkspaceHandle;
}

export interface CreateSessionInput {
  readonly id: string;
  readonly userId: string;
  readonly prompt: string;
  readonly hostOrigin: string;
  readonly apiKey: string;
  readonly workspace?: WorkspaceHandle;
}

export class SessionNotFound extends Error {}

const MAX_ROUNDS = 12;

const mcpClientLayer = (hostOrigin: string, apiKey: string) =>
  McpClient.layerHttp({
    name: "agent-loop",
    version: "0.1.0",
    protocol: McpProtocol.v2025_11_25,
    url: `${hostOrigin}/api/mcp`,
    headers: { "x-api-key": apiKey },
  }).pipe(Layer.provide(FetchHttpClient.layer));

/**
 * The in-process harness engine for agent-loop sessions (plan 091). Each
 * session drives `effect/ai`'s model loop over the runtime's MCP surface
 * (`platform_mcp_list` / `platform_mcp_call`) reached with the session's
 * scoped key — authority stays at the platform boundary, the model never
 * sees a credential. With a workspace (plan 092) the session also gets
 * `workspace_exec` / `workspace_read` / `workspace_write` in a lease-scoped
 * sandbox.
 *
 * Turns run detached: `send` queues and starts a background fiber, so the
 * HTTP request that delivered the message returns at once. `steer` adds to
 * the queue the working turn reads before its next model round.
 */
export class LoopEngine {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly languageModel: LanguageModel.LanguageModel) {}

  create(input: CreateSessionInput): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      const scope = yield* makeScope();
      const session: Session = {
        id: input.id,
        userId: input.userId,
        prompt: input.prompt,
        createdAt: new Date(),
        items: [],
        seq: 0,
        queue: [],
        working: false,
        scope,
        mcp: Effect.catch(
          Layer.buildWithScope(mcpClientLayer(input.hostOrigin, input.apiKey), scope).pipe(
            Effect.map((context) => Context.getUnsafe(context, McpClient.McpClient)),
          ),
          () => Effect.die("the session's MCP client failed to build"),
        ),
        workspace: input.workspace,
      };
      self.sessions.set(input.id, session);
    });
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (session === undefined) throw new SessionNotFound(id);
    return session;
  }

  list(userId: string): Array<Session> {
    return [...this.sessions.values()].filter((session) => session.userId === userId);
  }

  remove(id: string, userId: string): boolean {
    const session = this.sessions.get(id);
    if (session === undefined || session.userId !== userId) return false;
    this.sessions.delete(id);
    if (session.workspace !== undefined) {
      void Effect.runPromise(Effect.catch(session.workspace.dispose(), () => Effect.void));
    }
    void Effect.runPromise(
      Effect.catch(closeScope(session.scope, Exit.succeed(void 0 as never)), () => Effect.void),
    );
    return true;
  }

  send(session: Session, text: string): void {
    session.queue.push(text);
    if (session.working) return;
    session.working = true;
    void Effect.runPromise(this.pump(session));
  }

  steer(session: Session, text: string): void {
    session.queue.push(text);
  }

  status(session: Session): { status: "idle" | "working"; queued: number } {
    return { status: session.working ? "working" : "idle", queued: session.queue.length };
  }

  history(session: Session, after = 0, take = 100): Array<SessionItem> {
    return session.items.filter((item) => item.seq > after).slice(0, take);
  }

  private sessionToolset(session: Session) {
    const listTool = Tool.make("platform_mcp_list", {
      description:
        "List the runtime's MCP tools: returns [{name, description}]. Call them through platform_mcp_call.",
      parameters: Tool.EmptyParams,
      success: Schema.String,
      failureMode: "return",
    });
    const callTool = Tool.make("platform_mcp_call", {
      description:
        "Call one of the runtime's MCP tools by name. `arguments` is a JSON string of the tool's input object. The result comes back as JSON.",
      parameters: Schema.Struct({
        name: Schema.String,
        arguments: Schema.String,
      }),
      success: Schema.String,
      failureMode: "return",
    });
    if (session.workspace === undefined) {
      return Toolkit.make(listTool, callTool);
    }
    const execTool = Tool.make("workspace_exec", {
      description:
        "Run a shell command inside the session's sandbox workspace (node, git, pnpm available). Returns exit code, stdout (capped) and stderr.",
      parameters: Schema.Struct({ command: Schema.String }),
      success: Schema.String,
      failureMode: "return",
    });
    const readTool = Tool.make("workspace_read", {
      description: "Read a file from the workspace by relative path. Returns its text content.",
      parameters: Schema.Struct({ path: Schema.String }),
      success: Schema.String,
      failureMode: "return",
    });
    const writeTool = Tool.make("workspace_write", {
      description: "Write text content to a file in the workspace by relative path.",
      parameters: Schema.Struct({ path: Schema.String, content: Schema.String }),
      success: Schema.String,
      failureMode: "return",
    });
    return Toolkit.make(listTool, callTool, execTool, readTool, writeTool);
  }

  private pushItem(session: Session, type: SessionItem["type"], text: string): void {
    session.seq += 1;
    session.items.push({ seq: session.seq, type, text });
  }

  private pump(session: Session): Effect.Effect<void> {
    const self = this;
    return Effect.gen(function* () {
      try {
        while (session.queue.length > 0) {
          const text = session.queue.shift()!;
          yield* self.turn(session, text);
        }
      } finally {
        session.working = false;
      }
    });
  }

  private turn(session: Session, text: string): Effect.Effect<void> {
    const self = this;
    const fail = (message: string) =>
      Effect.sync(() => self.pushItem(session, "assistant", `The turn failed: ${message}`));

    const handled = Effect.gen(function* () {
      self.pushItem(session, "user", text);

      let rounds = 0;
      let lastText = "(the model returned no text)";

      const messages = () => [
        {
          role: "system" as const,
          content:
            session.prompt +
            (session.workspace === undefined
              ? ""
              : "\n\nYou have a sandbox workspace: `workspace_exec` runs shell commands in it (node, git, pnpm are available), `workspace_read`/`workspace_write` move files. Author and verify inside the workspace; act on the platform only through the platform_mcp_* tools."),
        },
        ...session.items.map((item) => ({
          role: item.type === "user" ? ("user" as const) : ("assistant" as const),
          content: item.text,
        })),
      ];

      while (rounds < MAX_ROUNDS) {
        rounds += 1;
        const toolkit = self.sessionToolset(session) as unknown as Toolkit.Toolkit<
          Record<string, Tool.Any>
        >;
        const mcpClient = yield* session.mcp;
        const workspace = session.workspace;
        const handlers = toolkit.toLayer({
          platform_mcp_list: () =>
            Effect.catch(
              mcpClient
                .listTools()
                .pipe(
                  Effect.map((tools) =>
                    JSON.stringify(
                      tools.map((tool) => ({ name: tool.name, description: tool.description })),
                    ),
                  ),
                ),
              (error: unknown) =>
                Effect.succeed(JSON.stringify({ error: String(error).slice(0, 300) })),
            ),
          platform_mcp_call: ({
            name,
            arguments: argsJson,
          }: {
            name: string;
            arguments: string;
          }) => {
            let args: unknown = {};
            try {
              args = JSON.parse(argsJson) as unknown;
            } catch {
              return Effect.succeed(JSON.stringify({ error: "arguments was not valid JSON" }));
            }
            return Effect.catch(
              mcpClient
                .callTool({
                  tool: { name } as never,
                  arguments: args as Record<string, unknown>,
                })
                .pipe(Effect.map((result) => JSON.stringify(result).slice(0, 8000))),
              (error: unknown) =>
                Effect.succeed(JSON.stringify({ error: String(error).slice(0, 300) })),
            );
          },
          ...(workspace === undefined
            ? {}
            : {
                workspace_exec: ({ command }: { command: string }) =>
                  Effect.catch(
                    workspace.exec(command).pipe(
                      Effect.map((result) =>
                        JSON.stringify({
                          exitCode: result.exitCode,
                          stdout: result.stdout,
                          stderr: result.stderr,
                          timedOut: result.timedOut,
                        }).slice(0, 8000),
                      ),
                    ),
                    (error: unknown) =>
                      Effect.succeed(JSON.stringify({ error: String(error).slice(0, 300) })),
                  ),
                workspace_read: ({ path }: { path: string }) =>
                  Effect.catch(
                    workspace.read(path).pipe(Effect.map((content) => content.slice(0, 8000))),
                    (error: unknown) =>
                      Effect.succeed(JSON.stringify({ error: String(error).slice(0, 300) })),
                  ),
                workspace_write: ({ path, content }: { path: string; content: string }) =>
                  Effect.catch(
                    workspace
                      .write(path, content)
                      .pipe(Effect.map(() => JSON.stringify({ written: true, path }))),
                    (error: unknown) =>
                      Effect.succeed(JSON.stringify({ error: String(error).slice(0, 300) })),
                  ),
              }),
        } as never) as Layer.Layer<unknown, never, never>;

        const response = yield* LanguageModel.generateText({ prompt: messages(), toolkit }).pipe(
          Effect.provide(handlers as never),
          Effect.provideService(LanguageModel.LanguageModel, self.languageModel),
          Effect.timeoutOption("120 seconds"),
        );

        if (Option.isNone(response)) {
          lastText = "The turn timed out.";
          break;
        }
        lastText = response.value.text;
        if (session.queue.length > 0) break;
        if (response.value.toolCalls.length === 0) break;
      }

      self.pushItem(session, "assistant", lastText);
    });

    return Effect.catchDefect(
      Effect.catch(handled, (error: unknown) =>
        fail(error instanceof Error ? error.message : String(error)),
      ),
      (defect: unknown) => fail(String(defect).slice(0, 300)),
    ) as Effect.Effect<void>;
  }
}
