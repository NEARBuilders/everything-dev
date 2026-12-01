import type { Rule, SgNode } from "@ast-grep/napi";

export const WITH_ZEPHYR_CALL: Rule = {
  kind: "call_expression",
  has: { field: "function", regex: "^withZephyr$" },
};

export const WITH_ZEPHYR_CALL_NESTED: Rule = {
  kind: "call_expression",
  has: { stopBy: "end", field: "function", regex: "^withZephyr$" },
};

export const bySpanStart = (a: SgNode, b: SgNode): number =>
  a.range().start.index - b.range().start.index;
