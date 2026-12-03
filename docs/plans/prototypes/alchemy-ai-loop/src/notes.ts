import * as Binding from "alchemy/Binding";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * The toy resource binding, in the alchemy `Binding.Service` shape: the same
 * primitive `Cloudflare.KV.ReadWriteNamespace(Notes)` is built on, so the
 * capability graph records acquisitions and `guardClient` holds the client
 * to the policy — without any cloud account.
 */
export interface NotesClient {
  readonly put: (key: string, text: string) => Effect.Effect<void>;
  readonly get: (key: string) => Effect.Effect<string | undefined>;
}

export interface Notes extends Binding.Service<Notes, "Notes", (resource: string) => Effect.Effect<NotesClient>> {}

export const Notes = Binding.Service<Notes>("Notes");

const store = new Map<string, string>();

const client: NotesClient = {
  put: (key, text) =>
    Effect.sync(() => {
      store.set(key, text);
    }),
  get: (key) => Effect.sync(() => store.get(key)),
};

export const NotesLive = Layer.effect(
  Notes,
  Effect.succeed((_resource: string) => Effect.succeed(client)),
);

export const dumpNotes = Effect.sync(() => Object.fromEntries(store));
