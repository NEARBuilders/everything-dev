export const DEV_GENERATION_FILENAME = "dev-generation.json";

// KEEP: the fingerprint is consumed diagnostically — consumers gate readiness
// on `status` and warn when a post-load fingerprint differs (a raced rebuild).
// Enforcement (purge + reload on drift) stays future work: dev adopt re-loads
// on the builder's done-signal anyway.
export type DevGenerationStatus = "ready" | "building";

export interface DevGeneration {
  status: DevGenerationStatus;
  fingerprint: string | null;
  builtAt: string | null;
}

export const buildingDevGeneration = (ready: DevGeneration | null): DevGeneration => ({
  status: "building",
  fingerprint: ready?.fingerprint ?? null,
  builtAt: ready?.builtAt ?? null,
});

export const parseDevGeneration = (value: unknown): DevGeneration | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const status = record.status;
  if (status !== "ready" && status !== "building") return null;
  return {
    status,
    fingerprint: typeof record.fingerprint === "string" ? record.fingerprint : null,
    builtAt: typeof record.builtAt === "string" ? record.builtAt : null,
  };
};
