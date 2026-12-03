import { type CompositionLockfile, lockfilePointerDigest } from "../lockfile/schema";

export interface VersionSnapshot {
  deploymentDigest?: string;
  bootId?: string;
  pointerDigest?: string;
  remotes?: Record<string, string>;
  restartRequired?: string[];
  pendingRestart?: string[];
}

export type SlotState = "parity" | "differ" | "pointerless" | "unlocked";

export interface ComposeSlot {
  key: string;
  state: SlotState;
  serving: string | null;
  frozen: string | null;
}

/** Pair the frozen composition against the served reality, per slot. A slot
 * matches when the serving digest equals any digest flavor the lockfile froze
 * (manifest digest, integrity, or direct integrity — they are different
 * flavors of the same pin). */
export function pairSlots(
  lock: CompositionLockfile | null,
  version: VersionSnapshot | null,
): ComposeSlot[] {
  const serving = version?.remotes ?? {};
  const keys = [...new Set([...Object.keys(lock?.remotes ?? {}), ...Object.keys(serving)])].sort();
  return keys.map((key) => {
    const servingDigest = serving[key] ?? null;
    const entry = lock?.remotes?.[key];
    if (!entry) return { key, state: "unlocked", serving: servingDigest, frozen: null };
    const frozen = lockFrozenDigest(entry);
    if (!servingDigest) return { key, state: "pointerless", serving: null, frozen };
    const matched =
      servingDigest === frozen ||
      (entry.kind === "descriptor" &&
        (servingDigest === entry.digest?.manifest || servingDigest === entry.integrity));
    return { key, state: matched ? "parity" : "differ", serving: servingDigest, frozen };
  });
}

export function lockFrozenDigest(entry: CompositionLockfile["remotes"][string]): string | null {
  if (entry.kind === "pluginRef") return entry.ref;
  return entry.digest?.manifest ?? entry.integrity ?? null;
}

/** The config diff summary between two published payloads: which top-level
 * sections moved and how many remote pins changed. */
export function summarizeConfigChange(previous: unknown, current: unknown): string {
  if (previous === null || previous === undefined) return "first recorded publish";
  const prev = previous as Record<string, unknown>;
  const curr = current as Record<string, unknown>;
  const sections: string[] = [];
  for (const key of new Set([...Object.keys(prev ?? {}), ...Object.keys(curr ?? {})])) {
    if (!deepEqual(prev?.[key], curr?.[key])) sections.push(key);
  }
  if (sections.length === 0) return "no top-level change";
  const moved = countPinMoves(prev, curr);
  const movedNote = moved > 0 ? ` · ${moved} pin${moved === 1 ? "" : "s"} moved` : "";
  return `${sections.slice(0, 4).join(", ")} changed${sections.length > 4 ? ` +${sections.length - 4} more` : ""}${movedNote}`;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  const aKeys = Object.keys(a as Record<string, unknown>);
  const bKeys = Object.keys(b as Record<string, unknown>);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every(
    (key) =>
      Object.hasOwn(a, key) &&
      deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  );
}

function countPinMoves(previous: unknown, current: unknown): number {
  const prev = (previous ?? {}) as Record<string, unknown>;
  const curr = (current ?? {}) as Record<string, unknown>;
  const flat = (value: unknown): Map<string, string> => {
    const out = new Map<string, string>();
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      for (const [key, entry] of Object.entries(node as Record<string, unknown>)) {
        if (entry && typeof entry === "object") {
          const production = (entry as Record<string, unknown>).production;
          if (typeof production === "string") out.set(key, production);
          walk(entry);
        }
      }
    };
    walk(value);
    return out;
  };
  const before = flat(prev);
  const after = flat(curr);
  let moved = 0;
  for (const [key, url] of after) {
    if (before.get(key) !== undefined && before.get(key) !== url) moved += 1;
  }
  return moved;
}

export interface ExplainSubject {
  kind: "remote" | "route";
  lines: string[];
}

/** The decision trace for one subject, sourced only from durable state: the
 * lockfile (which pin names it), the served version (parity), the generated
 * runtime map (route ownership + declined claims), and the host's own guard
 * surfacing (health failures/warnings, verbatim). */
export function explainSubject(input: {
  subject: string;
  lock: CompositionLockfile | null;
  lockPointerDigest: string | null;
  version: VersionSnapshot | null;
  runtimeMap: {
    routes: Array<{ path: string | null; owner: string; mount: string }>;
    declined: Array<{ owner: string; id: string; cause: string; detail: string }>;
  } | null;
  health: { failures?: string[]; warnings?: string[] } | null;
}): ExplainSubject {
  const lines: string[] = [];
  const isRoute = input.subject.startsWith("/");

  if (input.lock) {
    lines.push(`frozen pointer: ${short(input.lockPointerDigest)}`);
  } else {
    lines.push("no lockfile (bos lock) — the composition is not frozen");
  }

  if (isRoute) {
    const route = input.runtimeMap?.routes.find((entry) => entry.path === input.subject);
    if (route) {
      lines.push(`route owner: ${route.owner} (mount ${route.mount})`);
    } else {
      lines.push(
        "route owner: not in the generated runtime map (core ui or stale map — run bos types gen)",
      );
    }
    const declined = (input.runtimeMap?.declined ?? []).filter(
      (claim) => claim.id === input.subject || `${claim.owner}/${claim.id}` === input.subject,
    );
    for (const claim of declined) {
      lines.push(`declined claim: ${claim.owner}/${claim.id} — ${claim.cause} — ${claim.detail}`);
    }
  } else {
    const entry = input.lock?.remotes?.[input.subject];
    if (entry) {
      lines.push(
        entry.kind === "pluginRef"
          ? `frozen as plugin ref: ${entry.ref}`
          : `frozen pin: ${short(lockFrozenDigest(entry))}${entry.kind === "descriptor" && entry.digest?.integrity ? ` (integrity ${short(entry.digest.integrity)})` : ""}`,
      );
    } else {
      lines.push("not frozen in the lockfile — served from local/development resolution");
    }
    const slot = pairSlots(input.lock, input.version).find((slot) => slot.key === input.subject);
    if (slot) {
      lines.push(`serving: ${slot.serving ? short(slot.serving) : "—"} · ${slot.state}`);
    }
  }

  if (input.version?.pendingRestart?.length) {
    lines.push(`pendingRestart: ${input.version.pendingRestart.join(", ")}`);
  }
  if (input.version?.restartRequired?.length) {
    lines.push(`restartRequired: ${input.version.restartRequired.join(", ")}`);
  }
  const guardLines = [
    ...(input.health?.failures ?? []).map((line) => `guard failure: ${line}`),
    ...(input.health?.warnings ?? []).map((line) => `guard warning: ${line}`),
  ].filter((line) => line.toLowerCase().includes(input.subject.replace(/^\//, "").toLowerCase()));
  lines.push(...guardLines);
  if (guardLines.length === 0) {
    lines.push("no guard verdict names this subject in /health");
  }

  return { kind: isRoute ? "route" : "remote", lines };
}

export function composeStatusVerdict(
  slots: ComposeSlot[],
  version: VersionSnapshot | null,
  lock: CompositionLockfile | null,
): "ok" | "drift" {
  if (!lock) return "drift";
  if (version?.restartRequired?.length || version?.pendingRestart?.length) return "drift";
  return slots.every((slot) => slot.state === "parity" || slot.state === "pointerless")
    ? "ok"
    : "drift";
}

export function lockSummary(lock: CompositionLockfile | null): string | null {
  if (!lock) return null;
  return short(lockfilePointerDigest(lock));
}

const short = (digest: string | null | undefined): string =>
  digest ? (digest.length > 12 ? `${digest.slice(0, 12)}…` : digest) : "—";
