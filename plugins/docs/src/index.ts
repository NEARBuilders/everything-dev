import { Context, Effect, Layer } from "effect";
import { createPlugin } from "every-plugin";
import { z } from "zod";
import { docs as compiledDocs } from "../.velite/index.js";
import { contract } from "./contract";
import { ContextSchema } from "./lib/context";
import { ContentSourceError, type DocRecord, DocsService, fileOfSlug } from "./service";

class DocsServiceTag extends Context.Service<DocsServiceTag, DocsService>()("docs/DocsService") {}

export { DocsServiceTag };

const compiledRecordSchema = z.object({
  slug: z.string(),
  file: z.string().optional(),
  source: z.string().optional(),
  path: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  order: z.number().optional(),
  status: z.string().optional(),
  statusNote: z.string().optional(),
  raw: z.string().optional(),
  search: z.string().optional(),
});

type CompiledRecord = z.infer<typeof compiledRecordSchema>;

const toRecord = (doc: CompiledRecord): DocRecord => {
  const { slug, source, path, description, raw, search } = doc;
  const resolvedSource = source ?? "app";
  return {
    slug,
    source: resolvedSource,
    path: path ?? slug,
    file: doc.file ?? fileOfSlug(slug, resolvedSource),
    title: doc.title ?? slug,
    description,
    tags: doc.tags ?? [],
    order: doc.order ?? 100,
    status: doc.status,
    statusNote: doc.statusNote,
    raw: raw ?? "",
    search,
  };
};

interface ContentSource {
  readonly name: string;
  readonly url: string;
}

const SOURCE_FETCH_TIMEOUT_MS = 15_000;

const sourceError = (source: ContentSource, reason: string): ContentSourceError =>
  new ContentSourceError({ source: source.name, url: source.url, reason });

const fetchSourceRecords = (
  source: ContentSource,
): Effect.Effect<DocRecord[], ContentSourceError> =>
  Effect.tryPromise({
    try: async () => {
      let response: Response;
      try {
        response = await fetch(source.url, {
          signal: AbortSignal.timeout(SOURCE_FETCH_TIMEOUT_MS),
        });
      } catch (cause) {
        throw sourceError(
          source,
          `fetch failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        );
      }
      if (!response.ok) {
        throw sourceError(source, `returned ${response.status}`);
      }
      let parsed: unknown;
      try {
        parsed = await response.json();
      } catch (cause) {
        throw sourceError(
          source,
          `invalid JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
        );
      }
      if (!Array.isArray(parsed)) {
        throw sourceError(source, "artifact is not an array of records");
      }
      return parsed.map((record, index) => {
        const result = compiledRecordSchema.safeParse(record);
        if (!result.success) {
          const detail = result.error.issues
            .map((issue) => `${issue.path.join(".") || "(record)"}: ${issue.message}`)
            .join("; ");
          throw sourceError(source, `record ${index} failed validation: ${detail}`);
        }
        return toRecord(result.data);
      });
    },
    catch: (cause) =>
      cause instanceof ContentSourceError
        ? cause
        : sourceError(source, `unexpected failure: ${String(cause)}`),
  });

export default createPlugin({
  variables: z.object({
    sources: z
      .array(
        z.object({
          name: z.string().describe("Content source name — app, or the publishing plugin's id"),
          url: z.string().url().describe("The compiled collection's published artifact URL"),
        }),
      )
      .default([]),
  }),

  secrets: z.object({}),

  context: ContextSchema,

  contract,

  initialize: ({ variables }) =>
    Effect.gen(function* () {
      const records: DocRecord[] =
        variables.sources.length === 0
          ? compiledDocs.map(toRecord)
          : yield* Effect.all(variables.sources.map(fetchSourceRecords), {
              concurrency: "unbounded",
            }).pipe(Effect.map((groups) => groups.flat()));
      return Layer.succeed(DocsServiceTag, new DocsService(records));
    }),

  createRouter: (builder) => {
    return {
      listPublished: builder.listPublished.effect(function* ({ input }) {
        const docs = yield* DocsServiceTag;
        return yield* docs.list(input);
      }),

      getBySlug: builder.getBySlug.effect(function* ({ input, errors }) {
        const docs = yield* DocsServiceTag;
        const doc = yield* docs
          .getBySlug(input.slug)
          .pipe(Effect.mapError((error) => errors.NOT_FOUND({ message: error.message })));
        return { doc };
      }),

      getNav: builder.getNav.effect(function* () {
        const docs = yield* DocsServiceTag;
        return { nav: yield* docs.getNav() };
      }),
    };
  },
});
