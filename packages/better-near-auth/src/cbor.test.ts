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

  it("throws on a truncated multi-byte length instead of decoding it as value 0", () => {
    expect(() => decodeCborItem(new Uint8Array([0x19]), 0)).toThrow(/truncated/i);
    expect(() => decodeCborItem(new Uint8Array([0x19, 0x01]), 0)).toThrow(/truncated/i);
    expect(() => decodeCborItem(new Uint8Array([0x1a, 0x00, 0x00]), 0)).toThrow(/truncated/i);
  });

  it("throws when a byte string claims more bytes than remain", () => {
    expect(() => decodeCborItem(new Uint8Array([0x58, 0x04, 0x01]), 0)).toThrow(/truncated/i);
    expect(decodeCborItem(new Uint8Array([0x58, 0x01, 0x01]), 0)).toEqual([
      new Uint8Array([0x01]),
      3,
    ]);
  });
});
