import { Lang, parse } from "@ast-grep/napi";
import { describe, expect, it } from "vitest";
import { WITH_ZEPHYR_CALL_NESTED } from "../../../src/services/scaffold/upgrade-audit/ast";
import { applySpanEdits } from "../../../src/services/scaffold/upgrade-audit/span-edit";

describe("applySpanEdits", () => {
  it("applies disjoint edits in source order", () => {
    const source = "const a = 1;\nconst b = 2;\n";
    const next = applySpanEdits(source, [
      { start: 23, end: 24, text: "42" },
      { start: 6, end: 7, text: "b" },
    ]);
    expect(next).toBe("const b = 1;\nconst b = 42;\n");
  });

  it("fails loud on overlapping spans instead of silently corrupting", () => {
    const source = "export default shouldDeploy ? withZephyr(x) : base;";
    expect(() =>
      applySpanEdits(source, [
        { start: 14, end: 50, text: "replacement" },
        { start: 30, end: 40, text: "nested" },
      ]),
    ).toThrowError(/overlapping spans/);
  });

  it("fails loud on a nested span fully inside a previous edit", () => {
    expect(() =>
      applySpanEdits("abcdefgh", [
        { start: 0, end: 8, text: "x" },
        { start: 2, end: 4, text: "y" },
      ]),
    ).toThrowError(/overlapping spans/);
  });

  it("allows adjacent spans and co-located zero-width insertions", () => {
    expect(
      applySpanEdits("abc", [
        { start: 0, end: 1, text: "A" },
        { start: 1, end: 3, text: "BC" },
      ]),
    ).toBe("ABC");
    expect(
      applySpanEdits("ab", [
        { start: 1, end: 1, text: "one" },
        { start: 1, end: 1, text: "two" },
      ]),
    ).toBe("aonetwob");
  });

  it("ast-grep ranges align with JS string indices on non-ASCII source", () => {
    const source = [
      'const banner = "🎉 deploy!"; // émoji + accents shift every later offset',
      "export default shouldDeploy ? withZephyr(cfg) : baseConfig;",
    ].join("\n");

    const ternary = parse(Lang.TypeScript, source)
      .root()
      .findAll({
        rule: { kind: "ternary_expression", has: { stopBy: "end", ...WITH_ZEPHYR_CALL_NESTED } },
      })
      .sort((a, b) => a.range().start.index - b.range().start.index)[0];
    expect(ternary).toBeDefined();

    const range = ternary!.range();
    expect(source.slice(range.start.index, range.end.index)).toBe(
      "shouldDeploy ? withZephyr(cfg) : baseConfig",
    );

    const next = applySpanEdits(source, [
      { start: range.start.index, end: range.end.index, text: "baseConfig" },
    ]);
    expect(next).toContain("export default baseConfig;");
  });
});
