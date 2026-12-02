import {
  GiftIcon,
  KeyIcon,
  ShieldCheckIcon,
  UserCircleIcon,
  UserIcon,
} from "@phosphor-icons/react";
import { createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";
import { sessionQueryOptions } from "everything-dev/ui/auth";
import { useEffect, useRef } from "react";
import { PageContainer, PageHeader } from "@/components";
import { LoginI18nProvider, useLoginTranslation } from "@/i18n/runtime";
import { Button } from "@/ui";
import "../../styles.css";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Settings" },
      { name: "description", content: "Manage your profile, sign-in methods and API keys." },
    ],
  }),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(sessionQueryOptions(context.authClient));
  },
  component: SettingsLayout,
});

const tabs = [
  { value: "profile", to: "/settings/profile", labelKey: "settings.tab.profile", icon: UserIcon },
  {
    value: "auth-methods",
    to: "/settings/auth-methods",
    labelKey: "settings.tab.authMethods",
    icon: UserCircleIcon,
  },
  { value: "api-keys", to: "/settings/api-keys", labelKey: "settings.tab.apiKeys", icon: KeyIcon },
  {
    value: "referrals",
    to: "/settings/referrals",
    labelKey: "settings.tab.referrals",
    icon: GiftIcon,
  },
  {
    value: "security",
    to: "/settings/security",
    labelKey: "settings.tab.security",
    icon: ShieldCheckIcon,
  },
] as const;

function SettingsLayout() {
  return (
    <LoginI18nProvider>
      <SettingsContent />
    </LoginI18nProvider>
  );
}

function SettingsContent() {
  const t = useLoginTranslation();
  const matchRoute = useMatchRoute();
  const activeTab = tabs.find((tab) => matchRoute({ to: tab.to, fuzzy: true }))?.value;
  const activeRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab]);

  return (
    <PageContainer>
      <PageHeader title={t("settings.title")} headerTestId="settings.heading" />
      <div className="flex flex-col gap-8 md:flex-row md:gap-12">
        <nav
          aria-label={t("settings.title")}
          className="-mx-4 flex gap-1 overflow-x-auto px-4 sm:-mx-8 sm:px-8 md:mx-0 md:w-56 md:shrink-0 md:flex-col md:overflow-visible md:px-0"
        >
          {tabs.map((tab) => {
            const active = tab.value === activeTab;
            const Icon = tab.icon;
            return (
              <Button
                key={tab.value}
                variant={active ? "secondary" : "ghost"}
                nativeButton={false}
                render={
                  <Link
                    to={tab.to}
                    activeProps={{ "aria-current": "page" }}
                    ref={active ? activeRef : undefined}
                  />
                }
                data-testid={`settings-tab-${tab.value}`}
                className="shrink-0 md:w-full md:justify-start"
              >
                <Icon data-icon="inline-start" />
                <span className="flex-1 text-start">{t(tab.labelKey)}</span>
              </Button>
            );
          })}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-12">
          <Outlet />
        </div>
      </div>
    </PageContainer>
  );
}
