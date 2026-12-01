import {
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  DesktopIcon,
  TicketIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { refreshSessionCache, sessionQueryOptions, useAuthClient } from "everything-dev/ui/auth";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AuthPanel } from "@/components/auth-panel";
import { StepProgress } from "@/components/step-progress";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import type { LoginMessageId } from "@/i18n/catalogs";
import { LoginI18nProvider, useLoginTranslation } from "@/i18n/runtime";
import { getGatewayOrigin } from "@/lib/gateway-origin";
import {
  fetchOnboardCommunity,
  type OnboardLink,
  readOnboardConfig,
  resolveOnboardLinks,
} from "@/lib/onboard-config";
import { verifyOrganizationMembership } from "@/lib/onboard-membership";
import { cn } from "@/lib/utils";
import { MEMBERSHIP_ENDED_ACTION } from "../../../../src/onboard-config";
import { DisplayNameStep } from "./-display-name-step";
import { OnboardSignUp } from "./-onboard-sign-up";
import "../../styles.css";

type SearchParams = {
  code?: string;
};

const REDEEM_REASON_BY_CODE: Record<string, LoginMessageId> = {
  CODE_NOT_FOUND: "auth.onboard.error.codeNotFound",
  CODE_REVOKED: "auth.onboard.error.codeRevoked",
  CODE_EXPIRED: "auth.onboard.error.codeExpired",
  CODE_EXHAUSTED: "auth.onboard.error.codeExhausted",
  ORG_NOT_FOUND: "auth.onboard.error.communityMissing",
  ORG_FULL: "auth.onboard.error.communityFull",
  RATE_LIMITED: "auth.onboard.error.rateLimited",
};

function sanitizeCode(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return /^[A-Za-z0-9_-]{10,64}$/.test(trimmed) ? trimmed : undefined;
}

export const Route = createFileRoute("/_public/onboard")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): SearchParams => ({
    code: sanitizeCode(search.code),
  }),
  component: OnboardRoute,
});

type Redeemed = { organizationId: string; organizationName: string; eventName: string };
type RedeemResult = Redeemed & { alreadyRedeemed: boolean };
type RedeemFailure = { message?: string; code?: string; data?: { action?: string } };
type Membership = "verifying" | "left" | "verifyFailed";

function isMembershipEnded(error: RedeemFailure | undefined): boolean {
  return error?.code === "FORBIDDEN" && error.data?.action === MEMBERSHIP_ENDED_ACTION;
}

const PASSKEY_DEFAULT_NAME = "Passkey user";

function hasChosenName(accountCreated: boolean, name: string | undefined | null): boolean {
  return !accountCreated && !!name && name !== PASSKEY_DEFAULT_NAME;
}

function OnboardRoute() {
  return (
    <LoginI18nProvider>
      <OnboardPage />
    </LoginI18nProvider>
  );
}

function OnboardPage() {
  const t = useLoginTranslation();
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  const router = useRouter();
  const code = sanitizeCode(Route.useSearch().code);
  const { apiClient, runtimeConfig } = Route.useRouteContext();
  const onboardConfig = useMemo(() => readOnboardConfig(runtimeConfig), [runtimeConfig]);
  const { data: session } = useQuery(sessionQueryOptions(auth));
  const { data: info } = useQuery({
    queryKey: ["onboarding-info", code],
    queryFn: async () => {
      return apiClient.auth.getOnboardingCodeInfo({ code: code! });
    },
    enabled: !!code,
  });

  const joinSteps = [
    t("auth.onboard.steps.account"),
    t("auth.onboard.steps.join"),
    t("auth.onboard.steps.name"),
  ];

  const [accountCreated, setAccountCreated] = useState(false);
  const [redeemed, setRedeemed] = useState<Redeemed | null>(null);
  const [nameDone, setNameDone] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [redeemError, setRedeemError] = useState<string | null>(null);
  const [membership, setMembership] = useState<Membership | null>(null);
  const rescanRef = useRef<Redeemed | null>(null);
  const redeemingRef = useRef(false);

  const copyPairLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      toast.success(t("auth.onboard.linkCopiedToast"));
      setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      toast.error(t("auth.onboard.copyFailedToast"));
    }
  };

  const join = (result: Redeemed, refreshSession: boolean) => {
    setMembership(null);
    setRedeemed({
      organizationId: result.organizationId,
      organizationName: result.organizationName,
      eventName: result.eventName,
    });
    toast.success(t("auth.onboard.joinedToast", { organization: result.organizationName }));
    if (refreshSession) void refreshSessionCache(auth, queryClient);
  };

  const verifyRescan = (result: Redeemed | null) => {
    rescanRef.current = result;
    setMembership("verifying");
    void verifyOrganizationMembership({
      apiClient: apiClient.auth,
      auth,
      queryClient,
      organizationId: result?.organizationId,
    })
      .then((isMember) => {
        if (result && isMember) {
          join(result, false);
          return;
        }
        setMembership("left");
        void router.invalidate();
      })
      .catch(() => setMembership("verifyFailed"));
  };

  useEffect(() => {
    if (!session?.user || !code || redeemingRef.current || redeemed || redeemError) return;
    redeemingRef.current = true;
    void apiClient.auth
      .redeemOnboardingCode({ code })
      .then((result: RedeemResult) => {
        if (result.alreadyRedeemed) {
          verifyRescan(result);
          return;
        }
        join(result, true);
      })
      .catch((error: RedeemFailure | undefined) => {
        if (isMembershipEnded(error)) {
          verifyRescan(null);
          return;
        }
        const reason =
          (error?.code && REDEEM_REASON_BY_CODE[error.code]) || "auth.onboard.error.generic";
        setRedeemError(t(reason));
      });
  }, [session?.user, code, redeemed, redeemError, auth, apiClient, queryClient, t]);

  if (redeemed) {
    const joinedLine = (
      <span data-testid="onboard.success">
        {t("auth.onboard.joinedLine", {
          organization: redeemed.organizationName,
          event: redeemed.eventName,
        })}
      </span>
    );

    if (!nameDone && !hasChosenName(accountCreated, session?.user.name)) {
      return (
        <AuthPanel
          icon={<CheckCircleIcon />}
          title={t("auth.onboard.success.title")}
          titleTestId="onboard.heading"
          description={joinedLine}
        >
          <StepProgress steps={joinSteps} current={2} testId="onboard.progress" />
          <DisplayNameStep
            initialName={accountCreated ? "" : (session?.user.name ?? "")}
            onDone={() => setNameDone(true)}
          />
        </AuthPanel>
      );
    }

    const gatewayOrigin = getGatewayOrigin(runtimeConfig);
    const gatewayHost = new URL(gatewayOrigin).host;
    const pairUrl = `${gatewayOrigin}/login?method=phone`;
    const links = resolveOnboardLinks(onboardConfig, redeemed.organizationId);
    const communityUrl = onboardConfig.community?.url;
    return (
      <AuthPanel
        icon={<CheckCircleIcon />}
        title={
          onboardConfig.links?.next === undefined
            ? t("auth.onboard.success.readyTitle")
            : t("auth.onboard.success.title")
        }
        titleTestId="onboard.heading"
        description={joinedLine}
      >
        {communityUrl ? (
          <JoinedCommunity
            urlTemplate={communityUrl}
            organizationId={redeemed.organizationId}
            organizationName={redeemed.organizationName}
          />
        ) : null}
        {links.next ? <LinkButton link={links.next} testId="onboard.build-button" /> : null}
        <Item variant="muted" data-testid="onboard.continue-on-computer">
          <ItemMedia variant="icon">
            <DesktopIcon />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{t("auth.onboard.continue.title")}</ItemTitle>
            <ItemDescription>
              {t("auth.onboard.continue.description")}
              <span
                className="mt-1 block font-mono text-foreground"
                data-testid="onboard.gateway-origin"
              >
                {gatewayHost}/login?method=phone
              </span>
            </ItemDescription>
          </ItemContent>
          <ItemActions className="w-full sm:w-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto"
              onClick={() => void copyPairLink(pairUrl)}
              data-testid="onboard.continue-copy-link"
            >
              {linkCopied ? <CheckIcon /> : <CopyIcon />}
              {linkCopied ? t("auth.onboard.copied") : t("auth.onboard.copyLink")}
            </Button>
          </ItemActions>
        </Item>
        <LinkButton link={links.home} testId="onboard.home-button" />
      </AuthPanel>
    );
  }

  const explore = resolveOnboardLinks(onboardConfig).explore;

  if (membership === "verifying") {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-20">
        <p
          className="flex items-center gap-2 text-sm text-muted-foreground"
          data-testid="onboard.verifying"
        >
          <Spinner />
          {t("auth.onboard.verifying")}
        </p>
      </div>
    );
  }

  if (membership === "left") {
    return (
      <StatusPanel
        title={t("auth.onboard.left.title")}
        description={t("auth.onboard.left.description")}
        testId="onboard.left"
        explore={explore}
      />
    );
  }

  if (membership === "verifyFailed") {
    return (
      <StatusPanel
        title={t("auth.onboard.verifyFailed.title")}
        description={t("auth.onboard.verifyFailed.description")}
        testId="onboard.verify-failed"
        explore={explore}
      >
        <Button
          size="lg"
          className="w-full"
          onClick={() => verifyRescan(rescanRef.current)}
          data-testid="onboard.verify-retry"
        >
          {t("auth.error.retry")}
        </Button>
      </StatusPanel>
    );
  }

  if (!code) {
    return (
      <StatusPanel
        title={t("auth.onboard.invalid.title")}
        description={t("auth.onboard.invalid.description")}
        testId="onboard.invalid"
        explore={explore}
      />
    );
  }

  if (info === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 py-20">
        <p
          className="flex items-center gap-2 text-sm text-muted-foreground"
          data-testid="onboard.loading"
        >
          <Spinner />
          {t("auth.onboard.loading")}
        </p>
      </div>
    );
  }

  if (info === null) {
    return (
      <StatusPanel
        title={t("auth.onboard.notFound.title")}
        description={t("auth.onboard.notFound.description")}
        testId="onboard.not-found"
        explore={explore}
      />
    );
  }

  if (info.revoked || info.expired || info.usedUp) {
    return (
      <StatusPanel
        title={t("auth.onboard.unavailable.title")}
        description={
          info.revoked
            ? t("auth.onboard.error.codeRevoked")
            : info.expired
              ? t("auth.onboard.error.codeExpired")
              : t("auth.onboard.error.codeExhausted")
        }
        testId="onboard.unavailable"
        explore={explore}
      />
    );
  }

  if (redeemError) {
    return (
      <StatusPanel
        title={t("auth.onboard.error.title")}
        description={redeemError}
        testId="onboard.error"
        explore={explore}
      />
    );
  }

  if (session?.user) {
    return (
      <AuthPanel
        icon={<TicketIcon />}
        title={t("auth.onboard.joining", { organization: info.organizationName })}
        titleTestId="onboard.heading"
      >
        <StepProgress steps={joinSteps} current={1} testId="onboard.progress" />
        <p
          className="flex items-center justify-center gap-2 text-sm text-muted-foreground"
          data-testid="onboard.status"
        >
          <Spinner />
          {t("auth.onboard.adding", { event: info.eventName ?? "" })}
        </p>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      icon={<TicketIcon />}
      eyebrow={
        info.inviterName
          ? t("auth.onboard.invitedBy", { inviter: info.inviterName })
          : t("auth.onboard.invited")
      }
      title={t("auth.onboard.joinTitle", { organization: info.organizationName })}
      titleTestId="onboard.heading"
      description={
        <>
          {t("auth.onboard.inviteDescription", {
            event: info.eventName ?? "",
            organization: info.organizationName,
          })}
        </>
      }
      descriptionTestId="onboard.invite"
    >
      <StepProgress steps={joinSteps} current={0} testId="onboard.progress" />
      <OnboardSignUp
        networkId={runtimeConfig?.networkId ?? "mainnet"}
        onAccountCreated={() => setAccountCreated(true)}
      />
    </AuthPanel>
  );
}

function LinkButton({
  link,
  testId,
  variant,
}: {
  link: OnboardLink;
  testId: string;
  variant?: "outline";
}) {
  if (!link.href.startsWith("/")) {
    return (
      <a
        href={link.href}
        className={cn(buttonVariants({ variant, size: "lg" }), "w-full")}
        data-testid={testId}
      >
        {link.label}
      </a>
    );
  }
  return (
    <Button
      variant={variant}
      size="lg"
      className="w-full"
      nativeButton={false}
      render={<Link to={link.href} />}
      data-testid={testId}
    >
      {link.label}
    </Button>
  );
}

function JoinedCommunity({
  urlTemplate,
  organizationId,
  organizationName,
}: {
  urlTemplate: string;
  organizationId: string;
  organizationName: string;
}) {
  const t = useLoginTranslation();
  const { data: community } = useQuery({
    queryKey: ["onboard-community", urlTemplate, organizationId],
    queryFn: () => fetchOnboardCommunity(urlTemplate, organizationId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  if (!community) return null;
  const name = community.name ?? organizationName;
  const channels = community.channels ?? [];
  return (
    <>
      {community.href ? (
        <LinkButton
          link={{ href: community.href, label: t("auth.onboard.visit", { community: name }) }}
          testId="onboard.visit-button"
        />
      ) : null}
      {channels.length > 0 ? (
        <ul
          className="flex flex-wrap justify-center gap-2"
          aria-label={t("auth.onboard.channels", { community: name })}
          data-testid="onboard.channels"
        >
          {channels.map((channel) => (
            <li key={channel.url}>
              <a
                href={channel.url}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: "outline", size: "sm" })}
                data-testid="onboard.channel-link"
              >
                {channel.label}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function StatusPanel({
  title,
  description,
  testId,
  explore,
  children,
}: {
  title: string;
  description: string;
  testId: string;
  explore: OnboardLink;
  children?: ReactNode;
}) {
  return (
    <AuthPanel
      icon={<WarningCircleIcon />}
      title={title}
      titleTestId="onboard.heading"
      description={description}
      descriptionTestId={testId}
    >
      {children}
      <LinkButton link={explore} testId="onboard.explore-button" variant="outline" />
    </AuthPanel>
  );
}
