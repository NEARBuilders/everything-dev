/**
 * The soft-refresh poller: a browser-side loop fetching
 * the host's `WELL_KNOWN_VERSION_PATH` endpoint and reporting when the served serving-
 * generation digest differs from the one this document was rendered from. No live
 * container swap — the banner decides whether to reload (old bytes are
 * retained, so a reload is always safe). Polling pauses while the document
 * is hidden and reports at most once.
 */

import { WELL_KNOWN_VERSION_PATH } from "../contract-strings";

const DEFAULT_POLL_INTERVAL_MS = 60_000;
const VERSION_WATCH_HEADER = "x-everything-version-watch";

export interface VersionWatchHandle {
  stop: () => void;
}

export function startVersionWatch(input: {
  currentDeploymentDigest: string;
  onNewVersion: () => void;
  intervalMs?: number;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  documentRef?: Document;
}): VersionWatchHandle {
  const intervalMs = input.intervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const doc = input.documentRef ?? document;
  const endpoint = input.endpoint ?? WELL_KNOWN_VERSION_PATH;

  let reported = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const poll = async () => {
    if (reported) return;
    try {
      const response = await fetchImpl(endpoint, {
        headers: { accept: "application/json", [VERSION_WATCH_HEADER]: "1" },
      });
      if (!response.ok) return;
      const body = (await response.json()) as { deploymentDigest?: string };
      if (body.deploymentDigest && body.deploymentDigest !== input.currentDeploymentDigest) {
        reported = true;
        input.onNewVersion();
      }
    } catch {
      // unreachable origin — the next tick retries
    }
  };

  const tick = () => {
    if (doc.visibilityState !== "visible") return;
    void poll();
  };

  timer = setInterval(tick, intervalMs);
  const onVisibility = () => tick();
  doc.addEventListener("visibilitychange", onVisibility);

  return {
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
      doc.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
