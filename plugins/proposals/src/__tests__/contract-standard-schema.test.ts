import { OpenAPIGenerator } from "@orpc/openapi";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { contract, getProposalCountInput } from "../contract";

const legacyZodInput = z.object({ pluginId: z.string(), entityId: z.string() });

type Verdict = { accepted: boolean; value?: unknown };

async function verdict(
  schema: { "~standard": { validate: (v: unknown) => Promise<any> } },
  input: unknown,
): Promise<Verdict> {
  const result = await schema["~standard"].validate(input);
  return result.issues ? { accepted: false } : { accepted: true, value: result.value };
}

describe("getProposalCount input (Standard Schema pilot, ADR 0060)", () => {
  const battery: Array<{ name: string; input: unknown }> = [
    { name: "valid", input: { pluginId: "nearcatalog", entityId: "abc" } },
    { name: "missing entityId", input: { pluginId: "nearcatalog" } },
    { name: "missing pluginId", input: { entityId: "abc" } },
    { name: "wrong type", input: { pluginId: 42, entityId: "abc" } },
    { name: "empty pluginId", input: { pluginId: "", entityId: "abc" } },
    { name: "extra keys", input: { pluginId: "a", entityId: "b", junk: 1 } },
    { name: "empty object", input: {} },
  ];

  it.each(battery)("$name: accepts and rejects identically to the Zod original", async ({
    input,
  }) => {
    const zodResult = await verdict(legacyZodInput as any, input);
    const effectResult = await verdict(getProposalCountInput as any, input);
    expect(effectResult.accepted).toBe(zodResult.accepted);
    if (zodResult.accepted) expect(effectResult.value).toEqual(zodResult.value);
  });

  it("emits real JSON Schema shapes through the default OpenAPI chain (no {} degradation)", async () => {
    const spec = await new OpenAPIGenerator().generate(contract as any, { version: "3.1.1" });
    const parameters: any[] = (spec as any).paths["/v1/proposals/{pluginId}/{entityId}/count"].get
      .parameters;
    const byName = Object.fromEntries(parameters.map((p) => [p.name, p]));
    expect(byName.pluginId).toMatchObject({ required: true, schema: { type: "string" } });
    expect(byName.entityId).toMatchObject({ required: true, schema: { type: "string" } });
  });
});
