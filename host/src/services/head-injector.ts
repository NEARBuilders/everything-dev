const HEAD_OPEN = /<head[^>]*>/i;
const GIVE_UP_BYTES = 8192;

export function createHeadScriptInjector(markup: string): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";
  let done = false;

  const injectOrHold = (controller: TransformStreamDefaultController<Uint8Array>): void => {
    const match = pending.match(HEAD_OPEN);
    if (match) {
      const end = (match.index ?? 0) + match[0].length;
      done = true;
      controller.enqueue(encoder.encode(pending.slice(0, end) + markup + pending.slice(end)));
      pending = "";
      return;
    }
    if (pending.length > GIVE_UP_BYTES) {
      done = true;
      controller.enqueue(encoder.encode(pending));
      pending = "";
    }
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      if (done) {
        controller.enqueue(chunk);
        return;
      }
      pending += decoder.decode(chunk, { stream: true });
      injectOrHold(controller);
    },
    flush(controller) {
      const rest = decoder.decode() + pending;
      pending = "";
      if (rest.length > 0) controller.enqueue(encoder.encode(rest));
    },
  });
}
