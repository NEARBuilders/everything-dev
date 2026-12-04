// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VersionRefreshBanner } from "./version-refresh-banner";

const auth = vi.hoisted(() => ({
  useSession: vi.fn(),
}));

const versionCheck = vi.hoisted(() => ({
  startVersionWatch: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  useSession: auth.useSession,
}));
vi.mock("everything-dev/ui/version-check", () => ({
  startVersionWatch: versionCheck.startVersionWatch,
}));

beforeEach(() => {
  auth.useSession.mockReset();
  versionCheck.startVersionWatch.mockReset();
});

afterEach(() => {
  cleanup();
});

const runtimeConfig = { deploymentDigest: "v1" } as never;

describe("VersionRefreshBanner", () => {
  it("renders nothing before a new version is reported", async () => {
    auth.useSession.mockReturnValue({ data: { user: {} } });
    versionCheck.startVersionWatch.mockImplementation(() => ({ stop: () => {} }));
    render(<VersionRefreshBanner runtimeConfig={runtimeConfig} />);
    await waitFor(() => expect(versionCheck.startVersionWatch).toHaveBeenCalled());
    expect(screen.queryByTestId("version-refresh-banner")).toBeNull();
  });

  it("shows the banner for a signed-in session when a new version lands", async () => {
    auth.useSession.mockReturnValue({ data: { user: {} } });
    versionCheck.startVersionWatch.mockImplementation((input: { onNewVersion: () => void }) => {
      input.onNewVersion();
      return { stop: () => {} };
    });
    render(<VersionRefreshBanner runtimeConfig={runtimeConfig} />);
    await waitFor(() => expect(screen.getByTestId("version-refresh-banner")).toBeDefined());
  });

  it("does not arm the poller for anonymous sessions", async () => {
    auth.useSession.mockReturnValue({ data: null });
    render(<VersionRefreshBanner runtimeConfig={runtimeConfig} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(versionCheck.startVersionWatch).not.toHaveBeenCalled();
  });

  it("does not arm the poller without a serving digest", async () => {
    auth.useSession.mockReturnValue({ data: { user: {} } });
    render(<VersionRefreshBanner runtimeConfig={{}} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(versionCheck.startVersionWatch).not.toHaveBeenCalled();
  });
});
