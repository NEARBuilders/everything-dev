// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Logo } from "./logo";

const app = vi.hoisted(() => ({
  getAppName: vi.fn(),
}));

vi.mock("@/app", () => ({
  getAppName: app.getAppName,
}));

beforeEach(() => {
  app.getAppName.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("Logo", () => {
  it("renders the runtime-config name when no prop is given", () => {
    app.getAppName.mockReturnValue("Child App");
    render(<Logo />);
    expect(screen.getByText("Child App")).toBeDefined();
  });

  it("an explicit prop wins over the runtime config", () => {
    app.getAppName.mockReturnValue("Child App");
    render(<Logo appName="Named App" />);
    expect(screen.getByText("Named App")).toBeDefined();
    expect(screen.queryByText("Child App")).toBeNull();
  });

  it("falls back to the static default when the config yields nothing", () => {
    app.getAppName.mockReturnValue(undefined);
    render(<Logo />);
    expect(screen.getByText("everything.dev")).toBeDefined();
  });
});
