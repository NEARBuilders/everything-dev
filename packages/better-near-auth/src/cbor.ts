export type CborValue = number | Uint8Array | Map<number, CborValue>;

export function decodeCborItem(bytes: Uint8Array, offset = 0): [CborValue, number] {
  if (offset >= bytes.length) throw new Error("CBOR: truncated payload");
  const initial = bytes[offset]!;
  const major = initial >> 5;
  const info = initial & 0x1f;
  offset += 1;
  const need = (count: number) => {
    if (offset + count > bytes.length) throw new Error("CBOR: truncated payload");
  };
  const readLength = (): [number, number] => {
    if (info < 24) return [info, offset];
    if (info === 24) {
      need(1);
      return [bytes[offset]!, offset + 1];
    }
    if (info === 25) {
      need(2);
      return [(bytes[offset]! << 8) | bytes[offset + 1]!, offset + 2];
    }
    if (info === 26) {
      need(4);
      return [
        bytes[offset]! * 0x1000000 +
          ((bytes[offset + 1]! << 16) | (bytes[offset + 2]! << 8) | bytes[offset + 3]!),
        offset + 4,
      ];
    }
    throw new Error("CBOR: unsupported length");
  };

  if (major === 0) {
    const [value, next] = readLength();
    return [value, next];
  }
  if (major === 1) {
    const [value, next] = readLength();
    return [-1 - value, next];
  }
  if (major === 2) {
    const [length, next] = readLength();
    need(length);
    return [bytes.slice(next, next + length), next + length];
  }
  if (major === 5) {
    const [count, next] = readLength();
    const map: Map<number, CborValue> = new Map();
    let cursor = next;
    for (let i = 0; i < count; i++) {
      const [key, afterKey] = decodeCborItem(bytes, cursor);
      const [value, afterValue] = decodeCborItem(bytes, afterKey);
      if (typeof key !== "number") throw new Error("CBOR: non-integer map key");
      map.set(key, value);
      cursor = afterValue;
    }
    return [map, cursor];
  }
  if (major === 7 && info < 20) return [info, offset];
  throw new Error(`CBOR: unsupported major type ${major}`);
}
