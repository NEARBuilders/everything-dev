import { afterEach, describe, expect, it, vi } from "vitest";
import { renderClientShellHtml } from "../../src/routes/html";
import type { ClientRuntimeConfig, RuntimeConfig } from "../../src/services/config";

afterEach(() => {
  vi.unstubAllEnvs();
});

const runtimeSourceConfig = {
  env: "development",
  account: "test.near",
  title: "test app",
  host: { name: "host", url: "http://localhost:3000", entry: "", source: "local" },
  ui: { name: "ui", url: "http://localhost:3003", entry: "", source: "local" },
  api: { name: "api", url: "http://localhost:3001", entry: "", source: "local" },
} as unknown as RuntimeConfig;

const runtimeConfig = {
  assetsUrl: "http://localhost:3003",
  ui: { compose: undefined },
  plugins: {},
} as unknown as ClientRuntimeConfig;

describe("the dev-error reporter injection into the CSR shell", () => {
  it("the dev flag injects the reporter before the app scripts", () => {
    vi.stubEnv("BOS_DEV_ERROR_INGEST", "1");
    const html = renderClientShellHtml(undefined, runtimeSourceConfig, runtimeConfig);
    const reporterAt = html.indexOf("__BOS_DEV_ERROR_REPORT__");
    const coreEntryAt = html.indexOf("<script src=");
    expect(reporterAt).toBeGreaterThan(-1);
    expect(coreEntryAt).toBeGreaterThan(reporterAt);
    expect(html).toContain('fetch("/__bos/dev-errors"');
  });

  it("without the flag the shell carries no reporter", () => {
    vi.stubEnv("BOS_DEV_ERROR_INGEST", "0");
    const html = renderClientShellHtml(undefined, runtimeSourceConfig, runtimeConfig);
    expect(html).not.toContain("__BOS_DEV_ERROR_REPORT__");
    expect(html).not.toContain("/__bos/dev-errors");
  });
});
