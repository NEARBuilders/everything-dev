// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { lazy } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProfileSection } from "@/lib/profile-config";
import { ProfilePage, type PublicProfile } from "./-profile-page";

vi.mock("everything-dev/ui/remote", () => ({
  remoteComponent: <T,>(_remote: string, _expose: string, namedExport: string) => {
    if (namedExport === "BrokenSection") {
      return lazy(async () => {
        throw new Error("chunk failed to load");
      });
    }
    return lazy(async () => {
      const Component = ({ accountId }: { accountId: string }) => (
        <p data-testid={`section-${namedExport}`}>{`section for ${accountId}`}</p>
      );
      void (null as unknown as T);
      return { default: Component };
    });
  },
}));

const profile: PublicProfile = {
  accountId: "profile.near",
  name: "Public Profile",
  image: "https://images.test/avatar.png",
  description: "A builder",
};

const sections: ProfileSection[] = [
  { id: "posts", title: "Posts", remote: "ui", expose: "./components", namedExport: "PostSection" },
  { id: "broken", remote: "ui", expose: "./components", namedExport: "BrokenSection" },
];

afterEach(() => {
  cleanup();
});

describe("profile page", () => {
  it("renders the identity block — name, account id, avatar image, description", () => {
    render(<ProfilePage profile={profile} sections={[]} />);

    expect(screen.getByTestId("profile.heading")).not.toBeNull();
    expect(screen.getByText("Public Profile")).not.toBeNull();
    expect(screen.getByText("profile.near")).not.toBeNull();
    expect(screen.getByText("A builder")).not.toBeNull();
    expect(screen.getByText("PR")).not.toBeNull();
  });

  it("falls back to the account id as the display name", () => {
    const { container } = render(
      <ProfilePage profile={{ ...profile, name: null }} sections={[]} />,
    );

    const heading = container.querySelector("h1");
    expect(heading?.textContent).toBe("profile.near");
  });

  it("renders each declared section with the account id", async () => {
    render(<ProfilePage profile={profile} sections={sections} />);

    const posts = await screen.findByTestId("section-PostSection");
    expect(posts.textContent).toBe("section for profile.near");
    expect(screen.getByText("Posts")).not.toBeNull();
  });

  it("isolates a failing section — the rest of the page keeps working", async () => {
    render(<ProfilePage profile={profile} sections={sections} />);

    await screen.findByTestId("section-PostSection");
    await waitFor(() =>
      expect(screen.getByTestId("profile-section-broken-error").textContent).toBe(
        "This section could not be loaded.",
      ),
    );
    expect(screen.getByTestId("profile.heading")).not.toBeNull();
    expect(screen.getByTestId("section-PostSection")).not.toBeNull();
  });

  it("shows the not-found state for an unlinked account", () => {
    render(<ProfilePage profile={null} sections={sections} />);

    expect(screen.getByTestId("profile.not-found")).not.toBeNull();
    expect(screen.queryByTestId("profile.heading")).toBeNull();
  });
});
