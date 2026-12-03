import { describe, expect, it } from "vitest";
import { contract } from "../contract";

describe("runtime-map contract", () => {
  it("exposes exactly the health surface — the console polls the host directly", () => {
    expect(Object.keys(contract)).toEqual(["ping"]);
  });
});
