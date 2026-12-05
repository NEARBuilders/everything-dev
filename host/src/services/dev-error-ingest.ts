import { createHeadScriptInjector } from "./head-injector";

export const devErrorIngestEnabled = (): boolean => process.env.BOS_DEV_ERROR_INGEST === "1";

const MESSAGE_LIMIT = 2048;

const CLIENT_SCRIPT = `(function () {
  if (window.__BOS_DEV_ERROR_REPORT__) return;
  window.__BOS_DEV_ERROR_REPORT__ = true;
  var counts = Object.create(null);
  var timers = Object.create(null);
  var LIMIT = ${MESSAGE_LIMIT};
  function truncate(value) {
    if (typeof value !== "string") return undefined;
    return value.length > LIMIT ? value.slice(0, LIMIT) : value;
  }
  function stringify(value) {
    if (typeof value === "string") return value;
    try { return JSON.stringify(value); } catch (e) { return String(value); }
  }
  function report(source, message, stack) {
    if (!message) return;
    var key = source + ":" + message;
    counts[key] = (counts[key] || 0) + 1;
    if (timers[key]) return;
    timers[key] = setTimeout(function () {
      timers[key] = null;
      var count = counts[key];
      counts[key] = 0;
      try {
        fetch("/__bos/dev-errors", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            url: truncate(location.href),
            message: truncate(String(message)),
            stack: truncate(stack),
            source: source,
            count: count > 1 ? count : undefined
          })
        }).catch(function () {});
      } catch (e) {}
    }, 1000);
  }
  window.addEventListener("error", function (event) {
    var error = event.error || null;
    report("error", (error && error.message) || event.message, error && error.stack);
  });
  window.addEventListener("unhandledrejection", function (event) {
    var reason = event.reason;
    report("unhandledrejection", reason && reason.message ? reason.message : stringify(reason), reason && reason.stack);
  });
  var originalConsoleError = console.error.bind(console);
  console.error = function () {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) {
      var argument = arguments[i];
      parts.push(argument instanceof Error ? String(argument.message) : stringify(argument));
    }
    var error = arguments[0] instanceof Error ? arguments[0] : null;
    report("console", parts.join(" "), error && error.stack);
    originalConsoleError.apply(null, arguments);
  };
})();`;

export function devErrorScriptHtml(nonce?: string): string {
  const nonceAttr = nonce ? ` nonce="${nonce}"` : "";
  return `<script${nonceAttr}>${CLIENT_SCRIPT}</script>`;
}

export function devErrorStreamTransform(
  nonce?: string,
): TransformStream<Uint8Array, Uint8Array> {
  if (!devErrorIngestEnabled()) return new TransformStream();
  return createHeadScriptInjector(devErrorScriptHtml(nonce));
}
