import { createFileRoute } from "@tanstack/react-router";
import { OrgApiKeysPage } from "@/components/org/api-keys-page";
import { LoginI18nProvider } from "@/i18n/runtime";

export const Route = createFileRoute("/_authenticated/orgs/$slug/api-keys")({
  component: () => (
    <LoginI18nProvider>
      <OrgApiKeysPage />
    </LoginI18nProvider>
  ),
});
