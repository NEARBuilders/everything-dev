import { ClientOnly, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { pluginPath } from "@/app";
import { useAppTranslation } from "@/i18n/runtime";
import { LanguageSelector } from "./language-selector";
import { NearBranding } from "./near-branding";
import { NetworkToggle } from "./network-toggle";
import { PublicHeader } from "./public-header";

interface PublicShellProps {
  children: ReactNode;
  footer?: ReactNode;
  focused?: boolean;
  showSignIn?: boolean;
}

export function PublicShell({
  children,
  footer,
  focused = false,
  showSignIn = true,
}: PublicShellProps) {
  if (focused) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="public-shell">
        <PublicHeader focused={focused} showSignIn={showSignIn} />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</div>
      </div>
    );
  }

  return (
    <div className="flex w-full flex-1 flex-col" data-testid="public-shell">
      <PublicHeader focused={focused} showSignIn={showSignIn} />
      <div className="flex flex-1 flex-col">{children}</div>
      {footer && <footer className="shrink-0 border-t border-border">{footer}</footer>}
    </div>
  );
}

export function PublicShellFooter() {
  const t = useAppTranslation();
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-8">
      <div className="flex min-w-0 flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {t("footer.ecosystem", { project: "everything project" })}
        </p>
        <nav
          aria-label={t("footer.navigation")}
          data-testid="public-footer"
          className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted-foreground"
        >
          <Link to="/about" className="hover:text-foreground">
            {t("footer.about")}
          </Link>
          <Link to={pluginPath("/docs")} className="hover:text-foreground">
            {t("footer.docs")}
          </Link>
          <Link to="/skill" className="hover:text-foreground">
            {t("footer.skill")}
          </Link>
          <a
            href="https://nearbuilders.org"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground"
          >
            nearbuilders.org
          </a>
          <ClientOnly>
            <LanguageSelector />
          </ClientOnly>
        </nav>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <ClientOnly>
          <NetworkToggle />
        </ClientOnly>
        <div className="ml-3">
          <NearBranding />
        </div>
      </div>
    </div>
  );
}
