import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type CustodyBalanceStatus, useAuthClient } from "everything-dev/ui/auth";
import { useState } from "react";
import { toast } from "sonner";
import { Badge, Button, EmptyState, Input, Label, SectionHeader, Skeleton } from "@/components";
import {
  custodyBalanceQueryOptions,
  custodyQueryKeys,
  nodeQueryKeys,
  stageQueryKeys,
  yourDomainsQueryOptions,
} from "@/lib/queries";
import { useApiClient } from "@/lib/runtime";

const stageNameFor = (hostname: string): string => `stage-${hostname.replaceAll(".", "-")}`;

const fundAmountFrom = (fundUrl: string): string | null => {
  try {
    return new URL(fundUrl).searchParams.get("amount");
  } catch {
    return null;
  }
};

export function CustodySection({ gateway, image }: { gateway: string; image?: string }) {
  const auth = useAuthClient();
  const queryClient = useQueryClient();

  const balance = useQuery({
    ...custodyBalanceQueryOptions(auth),
    refetchInterval: (query) => (query.state.data?.registered ? 15_000 : false),
  });
  const wallet = balance.data?.registered === true ? balance.data : null;
  const needsFunding = wallet !== null && !wallet.ok && !wallet.unreachable;

  const refreshCustody = () =>
    void queryClient.invalidateQueries({ queryKey: custodyQueryKeys.all });

  const register = useMutation({
    mutationFn: async () => {
      const { data, error } = await auth.custody.register();
      if (error) throw new Error(error.message ?? "Custody wallet registration failed");
      return data;
    },
    onSuccess: (result) => {
      toast.success(
        result.registered
          ? `Custody wallet registered — ${result.nearAccountId}`
          : `Custody wallet already registered — ${result.nearAccountId}`,
      );
      refreshCustody();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Custody wallet registration failed");
    },
  });

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title="Custody identity"
        sectionTestId="deploys.section.custody"
        description="The OutLayer custody wallet is the machine identity a deploy signs under — register it, fund it once, and the whole deploy loop runs from this page."
      />
      {balance.isPending ? (
        <Skeleton className="h-24 w-full rounded-2xl" />
      ) : balance.isError ? (
        <EmptyState
          title="Couldn't load the custody wallet"
          description={
            balance.error instanceof Error
              ? balance.error.message
              : "The custody balance check failed."
          }
        />
      ) : wallet === null ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-border p-4">
          <EmptyState
            title="No custody wallet yet"
            description="Register a custody wallet to deploy a tenant runtime without holding keys — the wallet's NEAR account becomes the deploy's identity, and you fund it manually when the first deploy needs gas."
          />
          <div className="flex justify-end">
            <Button
              disabled={register.isPending}
              data-testid="custody-register"
              onClick={() => register.mutate()}
            >
              {register.isPending ? "Registering…" : "Register custody wallet"}
            </Button>
          </div>
        </div>
      ) : (
        <CustodyIdentity
          gateway={gateway}
          image={image}
          wallet={wallet}
          needsFunding={needsFunding}
          isRefreshing={balance.isRefetching}
          onRefresh={refreshCustody}
        />
      )}
    </section>
  );
}

type CustodyWallet = CustodyBalanceStatus;

function CustodyIdentity({
  gateway,
  image,
  wallet,
  needsFunding,
  isRefreshing,
  onRefresh,
}: {
  gateway: string;
  image?: string;
  wallet: CustodyWallet;
  needsFunding: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [verifying, setVerifying] = useState<string | null>(null);
  const [serving, setServing] = useState<Record<string, string | undefined>>({});

  const domains = useQuery(yourDomainsQueryOptions(apiClient, wallet.nearAccountId));
  const canDeploy = wallet.ok || wallet.unreachable;

  const invalidateDomains = () =>
    void queryClient.invalidateQueries({
      queryKey: nodeQueryKeys.byTenant(wallet.nearAccountId),
    });

  const mapDomain = useMutation({
    mutationFn: (input: { hostname?: string }) =>
      apiClient.nodes.create({
        zone: gateway,
        gateway,
        tenantAccountId: wallet.nearAccountId,
        ...(input.hostname ? { hostname: input.hostname } : {}),
      }),
    onSuccess: (result) => {
      if (result.status === "pending") {
        toast.success(
          `Domain mapped: ${result.hostname} — publish the _bos-verify TXT record shown below, then verify`,
        );
      } else {
        toast.success(`Domain mapped: ${result.hostname}`);
      }
      invalidateDomains();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Mapping the domain failed");
    },
  });

  const verifyDomain = useMutation({
    mutationFn: (hostname: string) => apiClient.nodes.verify({ hostname }),
    onSuccess: (result) => {
      setVerifying(null);
      if (result.status === "verified") {
        toast.success(`${result.hostname} verified — TLS and routing are provisioning`);
      } else {
        toast.error(result.message ?? "The TXT record does not carry the token yet");
      }
      invalidateDomains();
    },
    onError: (error) => {
      setVerifying(null);
      toast.error(error instanceof Error ? error.message : "Verification failed");
    },
  });

  const unmapDomain = useMutation({
    mutationFn: (hostname: string) => apiClient.nodes.remove({ hostname }),
    onSuccess: (result) => {
      if (result.removed) {
        toast.success("Domain unmapped");
      } else {
        toast.error("No binding found");
      }
      invalidateDomains();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Unmapping failed");
    },
  });

  const deployStage = useMutation({
    mutationFn: async (hostname: string) => {
      const stage = stageNameFor(hostname);
      const result = await apiClient.hosting.stages.deploy({
        stage,
        account: wallet.nearAccountId,
        gateway,
        domain: hostname,
        ...(image ? { image } : {}),
      });
      return { stage, hostname, result };
    },
    onSuccess: ({ stage, hostname, result }) => {
      if (result.status === "deployed") {
        setServing((previous) => ({ ...previous, [hostname]: result.url }));
        toast.success(
          `Stage ${stage} deployed — ${result.url ?? ""} · DNS record + certificate are provisioning for ${hostname}; the domain may take a few minutes`,
        );
        void queryClient.invalidateQueries({ queryKey: stageQueryKeys.list });
      } else {
        toast.error(result.error ?? "Stage deploy failed");
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Stage deploy failed");
    },
  });

  const rows = domains.data?.nodes ?? [];
  const amount = fundAmountFrom(wallet.fundUrl);

  return (
    <>
      <div
        className="flex flex-col gap-3 rounded-2xl border border-border p-4"
        data-testid="custody-wallet"
      >
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono text-foreground" data-testid="custody-account">
            {wallet.nearAccountId}
          </span>
          <Badge variant="outline" data-testid="custody-network">
            {wallet.network}
          </Badge>
          {needsFunding ? (
            <Badge variant="warning" data-testid="custody-funding-state">
              needs funding
            </Badge>
          ) : wallet.unreachable ? (
            <Badge variant="warning" data-testid="custody-funding-state">
              balance check skipped
            </Badge>
          ) : (
            <Badge variant="default" data-testid="custody-funding-state">
              funded
            </Badge>
          )}
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={isRefreshing}
              data-testid="custody-refresh"
              onClick={onRefresh}
            >
              Refresh balance
            </Button>
            {needsFunding && (
              <Button
                nativeButton={false}
                variant="default"
                size="sm"
                render={
                  <a
                    href={wallet.fundUrl}
                    target="_blank"
                    rel="noreferrer"
                    data-testid="custody-fund"
                  >
                    Fund{amount ? ` ${amount} NEAR` : " wallet"}
                  </a>
                }
              />
            )}
          </div>
        </div>
        <p className="text-sm text-muted-foreground" data-testid="custody-balance-line">
          {needsFunding
            ? `${wallet.message}${amount ? ` — ${amount} NEAR covers the gas minimum for a deploy's publish.` : ""}`
            : wallet.unreachable
              ? `${wallet.message}`
              : `Balance is above the gas minimum — deploys can sign under this identity.`}
        </p>
      </div>

      <form
        className="flex flex-wrap items-end gap-3"
        data-testid="custody-domain-form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const hostname = data.get("hostname");
          if (typeof hostname === "string" && hostname.trim()) {
            mapDomain.mutate({ hostname: hostname.trim() });
          } else {
            mapDomain.mutate({});
          }
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="custody-domain-hostname">Your domain</Label>
          <Input
            id="custody-domain-hostname"
            name="hostname"
            placeholder={`yourdomain.com — omit for ${wallet.nearAccountId.split(".")[0]}.${gateway}`}
            className="w-80 font-mono"
            data-testid="custody-domain-hostname-input"
          />
        </div>
        <Button type="submit" disabled={mapDomain.isPending} data-testid="custody-domain-map">
          {mapDomain.isPending ? "Mapping…" : "Map domain"}
        </Button>
      </form>

      {domains.isPending ? (
        <Skeleton className="h-16 w-full rounded-2xl" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No domains mapped to the custody identity"
          description={`Map a domain above, or omit it to serve under ${wallet.nearAccountId.split(".")[0]}.${gateway} right away.`}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((row) => {
            const url = serving[row.hostname];
            return (
              <div
                key={row.tenantId}
                className="flex flex-col gap-3 rounded-2xl border border-border p-4"
                data-testid={`custody-row-${row.hostname}`}
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono text-foreground">{row.hostname}</span>
                  <Badge
                    variant={row.status === "active" ? "default" : "warning"}
                    data-testid={`custody-status-${row.hostname}`}
                  >
                    {row.status}
                  </Badge>
                  {url && (
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm text-muted-foreground underline-offset-2 hover:underline"
                      data-testid={`custody-serving-${row.hostname}`}
                    >
                      → {url}
                    </a>
                  )}
                  <div className="ml-auto flex gap-2">
                    {row.status === "active" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={deployStage.isPending || !canDeploy || !image}
                        title={
                          !image
                            ? "No published pointer for this runtime yet — deploy one first"
                            : canDeploy
                              ? undefined
                              : "Fund the custody wallet first — the deploy's publish needs the gas minimum"
                        }
                        data-testid={`custody-deploy-${row.hostname}`}
                        onClick={() => deployStage.mutate(row.hostname)}
                      >
                        {deployStage.isPending && deployStage.variables === row.hostname
                          ? "Deploying…"
                          : "Deploy stage"}
                      </Button>
                    )}
                    {row.status === "pending" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={verifyDomain.isPending || verifying === row.hostname}
                        data-testid={`custody-verify-${row.hostname}`}
                        onClick={() => {
                          setVerifying(row.hostname);
                          verifyDomain.mutate(row.hostname);
                        }}
                      >
                        Verify
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={unmapDomain.isPending}
                      data-testid={`custody-unmap-${row.hostname}`}
                      onClick={() => unmapDomain.mutate(row.hostname)}
                    >
                      Unmap
                    </Button>
                  </div>
                </div>
                {row.status === "pending" && row.verificationToken && (
                  <div
                    className="flex flex-col gap-2 rounded-xl bg-muted p-3 text-sm"
                    data-testid={`custody-proof-${row.hostname}`}
                  >
                    <span className="text-muted-foreground">
                      Publish this TXT record at your DNS provider, then Verify:
                    </span>
                    <code className="font-mono break-all text-foreground">
                      _bos-verify.{row.hostname}&nbsp;&nbsp;TXT&nbsp;&nbsp; &quot;
                      {row.verificationToken}&quot;
                    </code>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
