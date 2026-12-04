import { describe, expect, it } from "vitest";
import { agentConnectorPrompt, customizeTaskPrompt, runtimeOrigin } from "./agent-handoff";

describe("runtimeOrigin", () => {
  it("prefers the runtime hostUrl and strips trailing slashes", () => {
    expect(runtimeOrigin({ hostUrl: "https://everything.dev/" })).toBe("https://everything.dev");
  });

  it("falls back empty on the server when no hostUrl is configured", () => {
    expect(runtimeOrigin({ hostUrl: null })).toBe("");
    expect(runtimeOrigin(undefined)).toBe("");
  });
});

describe("agentConnectorPrompt", () => {
  it("names the agent entry points and the safety line", () => {
    const prompt = agentConnectorPrompt("https://everything.dev");
    expect(prompt).toBe(
      [
        "Read https://everything.dev/llms.txt and connect to https://everything.dev/api/mcp.",
        "Help me inspect, customize, and build on this runtime.",
        "Use bos login when needed; ask before publishing or spending.",
      ].join("\n"),
    );
  });
});

describe("customizeTaskPrompt", () => {
  it("builds each task prompt from the runtime origin", () => {
    expect(customizeTaskPrompt("change-page", "https://everything.dev")).toContain(
      "https://everything.dev/skills/everything-dev/ui-integration/SKILL.md",
    );
    expect(customizeTaskPrompt("swap-capability", "https://everything.dev")).toContain(
      "https://everything.dev/skills/everything-dev/plugin-development/SKILL.md",
    );
    expect(customizeTaskPrompt("tenant-variant", "https://everything.dev")).toContain(
      "https://everything.dev/api/docs/book/12-tenancy-and-direction",
    );
  });

  it("ends every task prompt with the safety line", () => {
    for (const task of ["change-page", "swap-capability", "tenant-variant"] as const) {
      expect(
        customizeTaskPrompt(task, "https://everything.dev").endsWith(
          "Use bos login when needed; ask before publishing or spending.",
        ),
      ).toBe(true);
    }
  });
});
