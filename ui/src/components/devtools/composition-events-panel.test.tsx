// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

process.env.NODE_ENV = "development";
const { CompositionEventsPanel } = await import("./composition-events-panel");
const { compositionEvents } = await import("everything-dev/ui/composition-events");

describe("CompositionEventsPanel", () => {
  afterEach(cleanup);

  it("starts empty and says how to produce events", () => {
    render(<CompositionEventsPanel />);
    expect(screen.getByTestId("composition-events-empty")).toBeDefined();
  });

  it("lists generation joins, drops, and retirements as they are emitted", () => {
    render(<CompositionEventsPanel />);
    act(() => {
      compositionEvents.emit("generation-joined", {
        remotes: ["everything-dev_docs-plugin"],
        digest: "digest-abc",
        timestamp: Date.now(),
      });
    });
    expect(screen.getAllByTestId("composition-events-row")).toHaveLength(1);
    expect(screen.getAllByTestId("composition-events-row")[0]?.textContent).toContain(
      "generation-joined",
    );
    expect(screen.getAllByTestId("composition-events-row")[0]?.textContent).toContain(
      "everything-dev_docs-plugin",
    );

    act(() => {
      compositionEvents.emit("remote-dropped", {
        remote: "docs",
        reason: "loadRemote returned no route config",
        timestamp: Date.now(),
      });
      compositionEvents.emit("generation-retired", {
        reason: "digest parity failure — core-only fallback",
        timestamp: Date.now(),
      });
    });
    expect(screen.getAllByTestId("composition-events-row")).toHaveLength(3);
  });

  it("caps the visible log at 50 events", () => {
    render(<CompositionEventsPanel />);
    act(() => {
      for (let i = 0; i < 60; i += 1) {
        compositionEvents.emit("generation-joined", {
          remotes: [`remote-${i}`],
          digest: `digest-${i}`,
          timestamp: Date.now(),
        });
      }
    });
    expect(screen.getAllByTestId("composition-events-row")).toHaveLength(50);
  });
});
