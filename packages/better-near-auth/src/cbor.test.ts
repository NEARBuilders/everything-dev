import { describe, expect, it } from "vitest";
import { decodeCborItem } from "./cbor";

describe("decodeCborItem bounds (#1147)", () => {
  it("throws on an empty payload instead of decoding it as major-0/value-0", () => {
    expect(() => decodeCborItem(new Uint8Array(0))).toThrow(/truncated/i);
  });

  it("throws when the offset runs past the end", () => {
    const bytes = new Uint8Array([0x05]);
    expect(() => decodeCborItem(bytes, 1)).toThrow(/truncated/i);
    expect(decodeCborItem(bytes, 0)).toEqual([5, 1]);
  });
});
