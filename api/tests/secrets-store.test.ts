import { Context, Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { DatabaseTag } from "@/db/layer";
import {
  buildSecretsStore,
  isReservedSecretName,
  isValidSecretName,
  SecretsStoreError,
} from "@/lib/secrets-store";
import { devAuthSecret } from "../bos.dev";
import { authedContext, getPluginClient, getTestEffectContext } from "./setup";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const OWN = { account: "vault-test.near", gateway: "vault-test.dev" };

describe("secrets routes", () => {
  it("refuses unauthenticated calls", async () => {
    const client = await getPluginClient();
    await expect(
      client.secrets.set({
        account: "anon.near",
        gateway: "anon.dev",
        name: "AI_API_KEY",
        value: "v",
      }),
    ).rejects.toThrow();
  });

  it("stores a secret, never echoes values, reconciles against declared names", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const account = OWN.account;
    const gateway = OWN.gateway;

    const stored = await client.secrets.set({
      account,
      gateway,
      name: "AI_API_KEY",
      value: "sk-super-secret-value",
    });
    expect(stored).toEqual({ name: "AI_API_KEY" });

    const { secrets, missing } = await client.secrets.list({
      account,
      gateway,
      declared: ["AI_API_KEY", "GITHUB_CLIENT_SECRET"],
    });
    expect(secrets).toEqual(
      expect.arrayContaining([
        { name: "AI_API_KEY", state: "set" },
        { name: "GITHUB_CLIENT_SECRET", state: "missing" },
      ]),
    );
    expect(missing).toEqual(["GITHUB_CLIENT_SECRET"]);
    expect(JSON.stringify(secrets)).not.toContain("sk-super-secret-value");
  });

  it("marks rows the runtime no longer declares as undeclared", async () => {
    const client = await getPluginClient(authedContext());
    const account = OWN.account;
    const gateway = OWN.gateway;

    await client.secrets.set({ account, gateway, name: "OLD_KEY", value: "v" });
    const { secrets, missing } = await client.secrets.list({
      account,
      gateway,
      declared: ["NEW_KEY"],
    });
    expect(secrets.find((entry) => entry.name === "NEW_KEY")).toEqual({
      name: "NEW_KEY",
      state: "missing",
    });
    expect(secrets.find((entry) => entry.name === "OLD_KEY")).toEqual({
      name: "OLD_KEY",
      state: "undeclared",
    });
    expect(missing).toEqual(["NEW_KEY"]);
  });

  it("refuses reserved and malformed names", async () => {
    const client = await getPluginClient(authedContext());
    const base = OWN;

    await expect(client.secrets.set({ ...base, name: "BOS_ACCOUNT", value: "x" })).rejects.toThrow(
      /reserved/i,
    );
    await expect(client.secrets.set({ ...base, name: "PORT", value: "x" })).rejects.toThrow(
      /reserved/i,
    );
  });

  it("rotates a value and removes it", async () => {
    const client = await getPluginClient(authedContext());
    const account = OWN.account;
    const gateway = OWN.gateway;

    await client.secrets.set({ account, gateway, name: "DB_PASS", value: "first" });
    await client.secrets.set({ account, gateway, name: "DB_PASS", value: "second" });
    const removed = await client.secrets.remove({ account, gateway, name: "DB_PASS" });
    expect(removed).toEqual({ removed: true });

    const { secrets } = await client.secrets.list({ account, gateway });
    expect(secrets.find((entry) => entry.name === "DB_PASS")).toBeUndefined();

    const again = await client.secrets.remove({ account, gateway, name: "DB_PASS" });
    expect(again).toEqual({ removed: false });
  });
});

describe("secrets store service", () => {
  it("resolve unseals values; a rotated root secret fails loudly", async () => {
    const client = await getPluginClient(authedContext());
    const account = OWN.account;
    const gateway = OWN.gateway;

    await client.secrets.set({
      account,
      gateway,
      name: "STRIPE_KEY",
      value: "rk-live-1234",
    });

    const context = getTestEffectContext();
    expect(context).toBeTruthy();
    const db = Context.get(context as never, DatabaseTag);

    const sameRoot = buildSecretsStore(db, devAuthSecret);
    const unsealed = await Effect.runPromise(sameRoot.resolve({ account, gateway }));
    expect(unsealed.STRIPE_KEY).toBe("rk-live-1234");

    const rotated = buildSecretsStore(db, "a-rotated-root-secret");
    const failure = await Effect.runPromise(rotated.resolve({ account, gateway })).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(SecretsStoreError);
    expect((failure as SecretsStoreError).message).toContain("Re-set it");
  });
});

describe("vault rotation (ADR 0061)", () => {
  it("re-seals rows from the previous root secret to the current one; idempotent on re-run", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const account = OWN.account;
    const gateway = OWN.gateway;

    const context = getTestEffectContext();
    expect(context).toBeTruthy();
    const db = Context.get(context as never, DatabaseTag);

    const oldRoot = buildSecretsStore(db, "the-previous-root-secret");
    await Effect.runPromise(
      oldRoot.set({ account, gateway, name: "ROTATE_ME", value: "old-sealed-value" }),
    );

    const rotated = await client.secrets.rotate({ previousSecret: "the-previous-root-secret" });
    expect(rotated.rotated).toBeGreaterThanOrEqual(1);

    const currentRoot = buildSecretsStore(db, devAuthSecret);
    const unsealed = await Effect.runPromise(currentRoot.resolve({ account, gateway }));
    expect(unsealed.ROTATE_ME).toBe("old-sealed-value");

    const again = await client.secrets.rotate({ previousSecret: "the-previous-root-secret" });
    expect(again.rotated).toBeGreaterThanOrEqual(1);
    expect(again.failed).toBe(0);

    const stillReadable = await Effect.runPromise(currentRoot.resolve({ account, gateway }));
    expect(stillReadable.ROTATE_ME).toBe("old-sealed-value");
  });

  it("a wrong previous secret rotates nothing readable", async () => {
    const client = await getPluginClient(authedContext("operator-1"));
    const account = OWN.account;
    const gateway = OWN.gateway;

    await client.secrets.set({ account, gateway, name: "ROTATE_ME", value: "current-value" });

    const db = dbFromContext();
    const drifted = buildSecretsStore(db, "another-old-secret");
    await Effect.runPromise(drifted.set({ account, gateway, name: "DRIFTED_KEY", value: "drift" }));

    await expect(client.secrets.rotate({ previousSecret: "a-wrong-secret" })).rejects.toThrow(
      /could not be opened under the previous secret/i,
    );

    const stillDrifted = await Effect.runPromise(
      drifted.resolve({ account, gateway, names: ["DRIFTED_KEY"] }),
    );
    expect(stillDrifted.DRIFTED_KEY).toBe("drift");
  });
});

function dbFromContext() {
  const context = getTestEffectContext();
  return Context.get(context as never, DatabaseTag);
}

describe("secret name rules", () => {
  it("reserves BOS_* and PORT, requires UPPER_SNAKE_CASE", () => {
    expect(isReservedSecretName("BOS_ACCOUNT")).toBe(true);
    expect(isReservedSecretName("BOS_GATEWAY")).toBe(true);
    expect(isReservedSecretName("PORT")).toBe(true);
    expect(isReservedSecretName("AI_API_KEY")).toBe(false);
    expect(isValidSecretName("AI_API_KEY")).toBe(true);
    expect(isValidSecretName("lowercase")).toBe(false);
    expect(isValidSecretName("BOS_THING")).toBe(false);
  });
});
