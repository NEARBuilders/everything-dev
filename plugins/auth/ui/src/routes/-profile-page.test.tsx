// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProfilePage, type PublicProfile } from "./-profile-page";

const profile: PublicProfile = {
  accountId: "profile.near",
  name: "Public Profile",
  image: "https://images.test/avatar.png",
  description: "A builder",
};

afterEach(() => {
  cleanup();
});

describe("ProfilePage", () => {
  it("renders the public identity", () => {
    render(<ProfilePage profile={profile} />);
    expect(screen.getByTestId("profile.heading")).toBeDefined();
    expect(screen.getByText("Public Profile")).toBeDefined();
    expect(screen.getByText("profile.near")).toBeDefined();
    expect(screen.getByText("A builder")).toBeDefined();
  });

  it("renders the not-found state", () => {
    render(<ProfilePage profile={null} />);
    expect(screen.getByTestId("profile.not-found")).toBeDefined();
  });
});
