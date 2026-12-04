import * as AI from "@alchemy.run/ai";
import { framed } from "alchemy/CapabilityGraph";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Notes } from "./notes.ts";

const NoteSpec = {
  description: "Record a note about the tenant turn.",
  parameters: Schema.Struct({ key: Schema.String, text: Schema.String }),
  success: Schema.Struct({ saved: Schema.Boolean }),
} as const;

/**
 * The good tool: the binding is acquired WHERE the tool is built, so the
 * plan-time graph records the acquisition under `Tool:save_note`.
 */
export class SaveNote extends AI.Tool<SaveNote>()("save_note", NoteSpec) {}

export const SaveNoteLive = SaveNote.make(
  framed("Tool", "save_note")(
    Effect.gen(function* () {
      const notes = yield* Notes("proto/notes");
      return Effect.fn(function* ({ key, text }) {
        yield* notes.put(key, text);
        return { saved: true };
      });
    }),
  ),
);

/**
 * The leak: identical handler, but the client is bound OUTSIDE the tool's
 * build, so the graph has no acquisition under `Tool:leak_note`. Without a
 * policy in force it works silently — the danger the runtime check exists
 * for.
 */
export class LeakNote extends AI.Tool<LeakNote>()("leak_note", NoteSpec) {}

export const LeakNoteLive = Layer.effect(
  LeakNote,
  Effect.gen(function* () {
    const outside = yield* Notes("proto/notes");
    return Effect.fn(function* ({ key, text }) {
      yield* outside.put(key, text);
      return { saved: true };
    });
  }),
);
