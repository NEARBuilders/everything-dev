import {
  ArrowUpRightIcon,
  GithubLogoIcon,
  LinkedinLogoIcon,
  XLogoIcon,
} from "@phosphor-icons/react";
import { createFileRoute } from "@tanstack/react-router";
import type { ComponentType } from "react";
import { getAppName } from "@/app";
import { PageContainer } from "@/components/layout/page-container";

const AVATAR_URL = "https://avatars.githubusercontent.com/u/16282460?s=256&v=4";

const LINKS = [
  {
    label: "GitHub",
    handle: "@elliotBraem",
    href: "https://github.com/elliotBraem",
    icon: GithubLogoIcon,
    testId: "links.github",
  },
  {
    label: "X",
    handle: "@elliot_braem",
    href: "https://x.com/elliot_braem",
    icon: XLogoIcon,
    testId: "links.x",
  },
  {
    label: "LinkedIn",
    handle: "in/elliot-braem",
    href: "https://www.linkedin.com/in/elliot-braem/",
    icon: LinkedinLogoIcon,
    testId: "links.linkedin",
  },
] as const;

interface LinkItem {
  label: string;
  handle: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  testId: string;
}

export const Route = createFileRoute("/_public/")({
  loader: async ({ context }) => {
    return { runtimeConfig: context.runtimeConfig };
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: getAppName(loaderData?.runtimeConfig) },
      {
        name: "description",
        content: "Elliot Braem — working on everything. Links to GitHub, X, and LinkedIn.",
      },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  return (
    <PageContainer variant="narrow" className="justify-center py-16 sm:py-24">
      <section className="flex flex-col items-center gap-5 text-center">
        <img
          src={AVATAR_URL}
          alt="Elliot Braem"
          width={96}
          height={96}
          className="size-24 rounded-full border border-border object-cover"
          data-testid="profile-avatar"
        />
        <div className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold text-foreground sm:text-4xl" data-testid="profile.name">
            Elliot Braem
          </h1>
          <p className="text-muted-foreground" data-testid="profile.tagline">
            working on <span className="text-foreground">everything</span>
          </p>
        </div>
      </section>

      <nav aria-label="Links" className="flex flex-col gap-3" data-testid="profile-links">
        {LINKS.map((link) => (
          <LinkCard key={link.href} link={link} />
        ))}
      </nav>

      <footer className="flex justify-center">
        <a
          href="https://github.com/NEARBuilders/everything-dev"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          data-testid="profile.built-on"
        >
          built on everything.dev
        </a>
      </footer>
    </PageContainer>
  );
}

function LinkCard({ link }: { link: LinkItem }) {
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      className="group flex items-center gap-4 rounded-xl border border-border bg-card px-5 py-4 transition-colors hover:bg-accent"
      data-testid={link.testId}
    >
      <link.icon className="size-5 shrink-0 text-foreground" />
      <span className="flex min-w-0 flex-col text-left">
        <span className="font-medium text-foreground">{link.label}</span>
        <span className="truncate text-sm text-muted-foreground">{link.handle}</span>
      </span>
      <ArrowUpRightIcon className="ml-auto size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground" />
    </a>
  );
}
