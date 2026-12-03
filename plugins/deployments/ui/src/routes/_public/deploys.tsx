import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { requireSession } from "everything-dev/ui/auth";
import { useState } from "react";
import { toast } from "sonner";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  LocalDate,
  PageContainer,
  PageHeader,
  SectionHeader,
  Skeleton,
} from "@/components";
import { CustodySection } from "@/components/deploys/custody";
import { YourDomainsSection } from "@/components/deploys/your-domains";
import {
  deployQueryKeys,
  deploysQueryOptions,
  nodeQueryKeys,
  nodesListQueryOptions,
  secretQueryKeys,
  secretsListQueryOptions,
  stageQueryKeys,
  stageStatusQueryOptions,
  stagesListQueryOptions,
} from "@/lib/queries";
import { getAccount, getGatewayId, pageTitle, useApiClient } from "@/lib/runtime";
import { useNearAccount } from "@/lib/use-near-account";
import "../../styles.css";

export const Route = createFileRoute("/_public/deploys")({
  staticData: {
    nav: {
      label: "Deploys",
      icon: "boxes",
    },
  },
  beforeLoad: requireSession,
  validateSearch: (search: Record<string, unknown>) => ({
    account: typeof search.account === "string" && search.account ? search.account : undefined,
    gateway: typeof search.gateway === "string" && search.gateway ? search.gateway : undefined,
  }),
  loader: async ({ context }) => ({
    runtimeConfig: context.runtimeConfig,
  }),
  head: ({ match }) => ({
    meta: [{ title: pageTitle("Deploys", match.context.runtimeConfig) }],
  }),
  component: DeploysPage,
});

function DeploysPage() {
  const { runtimeConfig } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const nearAccountId = useNearAccount();
  const [rollbackTarget, setRollbackTarget] = useState<number | null>(null);

  const account = search.account ?? getAccount(runtimeConfig);
  const gateway = search.gateway ?? getGatewayId(runtimeConfig) ?? "";
  const ownAccount = getAccount(runtimeConfig);
  const ownGateway = getGatewayId(runtimeConfig) ?? "";
  const canRollback = Boolean(ownGateway) && account === ownAccount && gateway === ownGateway;

  const deploys = useQuery(deploysQueryOptions(apiClient, account, gateway));

  const rollback = useMutation({
    mutationFn: (blockHeight: number) =>
      apiClient.hosting.rollback({ account, gateway, blockHeight }),
    onSuccess: (result) => {
      setRollbackTarget(null);
      if (result.status === "published") {
        toast.success(
          `Rolled back to the snapshot at block height ${result.blockHeight}${result.txHash ? ` — tx ${result.txHash}` : ""}`,
        );
        void queryClient.invalidateQueries({
          queryKey: deployQueryKeys.byNamespace(account, gateway),
        });
      } else {
        toast.error(result.reason ?? "Rollback refused");
      }
    },
    onError: (error) => {
      setRollbackTarget(null);
      toast.error(error instanceof Error ? error.message : "Rollback failed");
    },
  });

  const rows = deploys.data?.deploys ?? [];

  return (
    <PageContainer>
      <PageHeader
        headerTestId="deploys.heading"
        title="Deploys"
        description="Publish history for this runtime, resolved from the per-deploy audit manifests on the FastKV registry."
      />

      <form
        className="flex flex-wrap items-end gap-3"
        data-testid="deploys-namespace-form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const field = (name: string) => {
            const value = data.get(name);
            return typeof value === "string" ? value.trim() : "";
          };
          void navigate({
            to: "/deploys",
            search: {
              account: field("account") || undefined,
              gateway: field("gateway") || undefined,
            },
          });
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-account">Account</Label>
          <Input
            id="deploys-account"
            name="account"
            defaultValue={account}
            key={`account-${account}`}
            className="w-64 font-mono"
            data-testid="deploys-account-input"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-gateway">Gateway</Label>
          <Input
            id="deploys-gateway"
            name="gateway"
            defaultValue={gateway}
            key={`gateway-${gateway}`}
            className="w-64 font-mono"
            data-testid="deploys-gateway-input"
          />
        </div>
        <Button type="submit" variant="outline" data-testid="deploys-namespace-apply">
          Load
        </Button>
      </form>

      <section className="flex flex-col gap-6">
        <SectionHeader title="History" sectionTestId="deploys.section.history" />
        {deploys.isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
            <Skeleton className="h-28 w-full rounded-2xl" />
          </div>
        ) : deploys.isError ? (
          <EmptyState
            title="Couldn't load deploy history"
            description={
              deploys.error instanceof Error
                ? deploys.error.message
                : "The registry read failed — try another namespace."
            }
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No deploys yet"
            description={`No audit manifests are published under ${account} / ${gateway || "—"}.`}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {rows.map((deploy, index) => (
              <div
                key={deploy.key}
                className="flex flex-col gap-3 rounded-2xl border border-border p-4"
                data-testid={`deploys-row-${index}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <LocalDate value={deploy.publishedAt} format="datetime" />
                  {deploy.network && (
                    <Badge variant="outline" data-testid={`deploys-network-${index}`}>
                      {deploy.network}
                    </Badge>
                  )}
                  {deploy.rolledBackFrom && (
                    <Badge
                      variant="warning"
                      data-testid={`deploys-rolled-back-${index}`}
                      title={`Rolled back to the snapshot published at ${deploy.rolledBackFrom}`}
                    >
                      rolled back from {deploy.rolledBackFrom}
                    </Badge>
                  )}
                </div>
                <div className="flex flex-col gap-1 text-sm">
                  {deploy.pointerDigest && (
                    <div className="flex gap-2 text-muted-foreground">
                      <span className="shrink-0">pointer digest</span>
                      <span
                        className="font-mono break-all text-foreground"
                        data-testid={`deploys-pointer-digest-${index}`}
                      >
                        {deploy.pointerDigest}
                      </span>
                    </div>
                  )}
                  {deploy.imageRef && (
                    <div className="flex gap-2 text-muted-foreground">
                      <span className="shrink-0">image pin</span>
                      <span
                        className="font-mono break-all text-foreground"
                        data-testid={`deploys-image-${index}`}
                      >
                        {deploy.imageRef}
                      </span>
                    </div>
                  )}
                  {deploy.platformManifest && (
                    <div className="flex gap-2 text-muted-foreground">
                      <span className="shrink-0">platform pin</span>
                      <span className="font-mono break-all text-foreground">
                        release {deploy.platformManifest.version}
                      </span>
                    </div>
                  )}
                  {deploy.registryUrl && (
                    <div className="flex gap-2 text-muted-foreground">
                      <span className="shrink-0">registry</span>
                      <span className="font-mono break-all">{deploy.registryUrl}</span>
                    </div>
                  )}
                </div>
                {canRollback && (
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid={`deploys-rollback-${index}`}
                      onClick={() => setRollbackTarget(deploy.blockHeight)}
                      disabled={rollback.isPending}
                    >
                      Roll back to this deploy
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <StagesSection account={account} gateway={gateway} latestImage={rows[0]?.imageRef} />
      <CustodySection gateway={gateway} image={rows[0]?.imageRef} />
      <YourDomainsSection gateway={gateway} nearAccountId={nearAccountId} />
      <SecretsSection
        account={account}
        gateway={gateway}
        canManage={canRollback}
        nearAccountId={nearAccountId}
      />

      <ConfirmDialog
        open={rollbackTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRollbackTarget(null);
        }}
        title="Roll back to this deploy?"
        description={`Republishes the config snapshot at block height ${rollbackTarget ?? ""} with its pinned remotes verified (a remote whose bytes are gone or no longer match its SRI refuses the rollback). The instance then converges to the rolled-back pin on the reconciler's next tick.`}
        confirmLabel="Roll back"
        variant="destructive"
        isPending={rollback.isPending}
        onConfirm={() => {
          if (rollbackTarget !== null) rollback.mutate(rollbackTarget);
        }}
      />
    </PageContainer>
  );
}

function StagesSection({
  account,
  gateway,
  latestImage,
}: {
  account: string;
  gateway: string;
  latestImage: string | undefined;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [destroyTarget, setDestroyTarget] = useState<string | null>(null);

  const nodes = useQuery(nodesListQueryOptions(apiClient, gateway));
  const nodeRows = nodes.data?.nodes ?? [];
  const fleet = useQuery(stagesListQueryOptions(apiClient));
  const fleetRows = fleet.data?.stages ?? [];

  const status = useQuery({
    ...stageStatusQueryOptions(apiClient, activeStage ?? ""),
    enabled: activeStage !== null,
    refetchInterval: activeStage !== null ? 10_000 : false,
  });

  const invalidateNodes = () =>
    queryClient.invalidateQueries({ queryKey: nodeQueryKeys.byZone(gateway) });

  const createNode = useMutation({
    mutationFn: (input: { tenantAccountId: string; hostname?: string }) =>
      apiClient.nodes.create({
        zone: gateway,
        gateway,
        tenantAccountId: input.tenantAccountId,
        tenancy: "dedicated",
        ...(input.hostname ? { hostname: input.hostname } : {}),
      }),
    onSuccess: (result) => {
      toast.success(`Domain mapped: ${result.hostname} → ${result.accountId}`);
      void invalidateNodes();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Mapping the domain failed");
    },
  });

  const removeNode = useMutation({
    mutationFn: (hostname: string) => apiClient.nodes.remove({ hostname }),
    onSuccess: (result) => {
      if (result.removed) {
        toast.success("Domain unmapped");
      } else {
        toast.error("No binding found");
      }
      void invalidateNodes();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Unmapping failed");
    },
  });

  const deploy = useMutation({
    mutationFn: (input: { stage: string; data: "pglite" | "neon"; domain?: string }) =>
      apiClient.hosting.stages.deploy({
        stage: input.stage,
        account,
        gateway,
        data: input.data,
        ...(input.domain ? { domain: input.domain } : {}),
      }),
    onSuccess: (result) => {
      if (result.status === "deployed") {
        setActiveStage(result.stage ?? null);
        toast.success(
          result.domain
            ? `Stage ${result.stage} deployed — ${result.url ?? ""} · DNS record + certificate are provisioning for ${result.domain}; the domain may take a few minutes`
            : `Stage ${result.stage} deployed — ${result.url ?? ""}`,
        );
        void queryClient.invalidateQueries({ queryKey: stageQueryKeys.list });
        void queryClient.invalidateQueries({
          queryKey: stageQueryKeys.status(result.stage ?? ""),
        });
      } else {
        toast.error(result.error ?? "Stage deploy failed");
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Stage deploy failed");
    },
  });

  const destroy = useMutation({
    mutationFn: (stage: string) => apiClient.hosting.stages.destroy({ stage }),
    onSuccess: (result) => {
      setDestroyTarget(null);
      if (result.status === "destroyed") {
        toast.success(`Stage ${result.stage} destroyed`);
        void queryClient.invalidateQueries({
          queryKey: stageQueryKeys.status(result.stage ?? ""),
        });
      } else if (result.status === "not-found") {
        toast.error(`No stage found for ${result.stage}`);
      } else {
        toast.error(result.error ?? "Stage destroy failed");
      }
    },
    onError: (error) => {
      setDestroyTarget(null);
      toast.error(error instanceof Error ? error.message : "Stage destroy failed");
    },
  });

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader title="Stages & domains" sectionTestId="deploys.section.stages" />

      <form
        className="flex flex-wrap items-end gap-3"
        data-testid="deploys-domain-form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const field = (name: string) => {
            const value = data.get(name);
            return typeof value === "string" ? value.trim() : "";
          };
          const tenantAccount = field("tenant-account");
          if (!tenantAccount) return;
          const hostname = field("hostname");
          createNode.mutate({
            tenantAccountId: tenantAccount,
            ...(hostname ? { hostname } : {}),
          });
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-domain-tenant">Tenant account</Label>
          <Input
            id="deploys-domain-tenant"
            name="tenant-account"
            required
            placeholder="efiz.near"
            className="w-52 font-mono"
            data-testid="deploys-domain-tenant-input"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-domain-hostname">Domain (optional)</Label>
          <Input
            id="deploys-domain-hostname"
            name="hostname"
            placeholder="efiz.everything.dev — auto when empty"
            className="w-72 font-mono"
            data-testid="deploys-domain-hostname-input"
          />
        </div>
        <Button type="submit" disabled={createNode.isPending} data-testid="deploys-domain-map">
          Map domain
        </Button>
      </form>

      {nodes.isPending ? (
        <Skeleton className="h-16 w-full rounded-2xl" />
      ) : nodeRows.length === 0 ? (
        <EmptyState
          title="No domains mapped"
          description={`Map a tenant account to auto-assign <tenant>.${gateway}, or bring a domain you control.`}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {nodeRows.map((node) => (
            <div
              key={node.tenantId}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-border p-4"
              data-testid={`deploys-node-${node.hostname}`}
            >
              <span className="font-mono text-foreground">{node.hostname}</span>
              <Badge variant="outline">{node.tenancy}</Badge>
              <Badge
                variant={node.status === "active" ? "default" : "warning"}
                data-testid={`deploys-node-status-${node.hostname}`}
              >
                {node.status}
              </Badge>
              {node.hostingUrl && (
                <a
                  href={node.hostingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm text-muted-foreground underline-offset-2 hover:underline"
                >
                  → {node.hostingUrl}
                </a>
              )}
              <div className="ml-auto flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={deploy.isPending || !latestImage}
                  title={latestImage ? undefined : "No published pointer for this namespace yet"}
                  data-testid={`deploys-node-deploy-${node.hostname}`}
                  onClick={() =>
                    deploy.mutate({
                      stage: `stage-${node.hostname.replaceAll(".", "-")}`,
                      data: "neon",
                      domain: node.hostname,
                    })
                  }
                >
                  Deploy stage
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={removeNode.isPending}
                  data-testid={`deploys-node-remove-${node.hostname}`}
                  onClick={() => removeNode.mutate(node.hostname)}
                >
                  Unmap
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {fleet.isPending ? null : fleetRows.length === 0 ? null : (
        <div className="flex flex-col gap-3">
          <SectionHeader title="Deployed stages" sectionTestId="deploys.section.fleet" />
          {fleetRows.map((row) => (
            <button
              key={row.stage}
              type="button"
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-border p-4 text-left"
              data-testid={`deploys-fleet-${row.stage}`}
              onClick={() => setActiveStage(row.stage)}
            >
              <span className="font-mono text-foreground">{row.stage}</span>
              <Badge variant={row.lastStatus === "deployed" ? "default" : "outline"}>
                {row.lastStatus}
              </Badge>
              <Badge variant="outline">{row.data}</Badge>
              <span className="text-sm text-muted-foreground">
                {row.account}/{row.gateway}
              </span>
              {row.lastDeployedAt && (
                <span className="ml-auto text-sm text-muted-foreground">
                  <LocalDate value={row.lastDeployedAt} format="datetime" />
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      <form
        className="flex flex-wrap items-end gap-3"
        data-testid="deploys-stage-form"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const stage = data.get("stage");
          const mode = data.get("data");
          if (typeof stage === "string" && stage.trim()) {
            deploy.mutate({
              stage: stage.trim(),
              data: mode === "neon" ? "neon" : "pglite",
            });
          }
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-stage-name">Stage name</Label>
          <Input
            id="deploys-stage-name"
            name="stage"
            required
            placeholder="tenant-acme"
            className="w-56 font-mono"
            data-testid="deploys-stage-name-input"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-stage-data">Data</Label>
          <select
            id="deploys-stage-data"
            name="data"
            defaultValue="pglite"
            className="h-9 rounded-md border border-border bg-background px-3 text-sm"
            data-testid="deploys-stage-data-select"
          >
            <option value="pglite">pglite (in-machine)</option>
            <option value="neon">neon (project + branches)</option>
          </select>
        </div>
        <Button type="submit" disabled={deploy.isPending} data-testid="deploys-stage-deploy">
          {deploy.isPending ? "Deploying…" : "Deploy stage"}
        </Button>
        {latestImage ? (
          <span className="text-sm text-muted-foreground">
            image pin: the namespace's latest published pointer
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">
            no published pointer for this namespace yet — deploy one first
          </span>
        )}
      </form>

      {activeStage !== null && (
        <div
          className="flex flex-col gap-3 rounded-2xl border border-border p-4"
          data-testid="deploys-stage-panel"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-foreground" data-testid="deploys-stage-panel-name">
              {activeStage}
            </span>
            {status.isFetching ? (
              <Skeleton className="h-5 w-24" />
            ) : status.data ? (
              <Badge
                variant={status.data.status === "running" ? "default" : "outline"}
                data-testid="deploys-stage-panel-state"
              >
                {status.data.status}
              </Badge>
            ) : null}
          </div>
          {status.data?.url && (
            <div className="flex gap-2 text-sm text-muted-foreground">
              <span className="shrink-0">url</span>
              <a
                href={status.data.url}
                target="_blank"
                rel="noreferrer"
                className="font-mono break-all text-foreground underline-offset-2 hover:underline"
              >
                {status.data.url}
              </a>
            </div>
          )}
          {(() => {
            const fleetRow = fleetRows.find((row) => row.stage === activeStage);
            if (!fleetRow?.domain) return null;
            return (
              <div className="flex gap-2 text-sm text-muted-foreground">
                <span className="shrink-0">domain</span>
                <a
                  href={`https://${fleetRow.domain}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono break-all text-foreground underline-offset-2 hover:underline"
                >
                  {fleetRow.domain}
                </a>
              </div>
            );
          })()}
          {status.data?.image && (
            <div className="flex gap-2 text-sm text-muted-foreground">
              <span className="shrink-0">image</span>
              <span className="font-mono break-all text-foreground">{status.data.image}</span>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => status.refetch()}
              data-testid="deploys-stage-refresh"
            >
              Refresh
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setDestroyTarget(activeStage)}
              disabled={destroy.isPending}
              data-testid="deploys-stage-destroy"
            >
              Destroy stage
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={destroyTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDestroyTarget(null);
        }}
        title={`Destroy stage ${destroyTarget ?? ""}?`}
        description="Releases the stage's machines and app (or removes the dev container). This cannot be undone — the next deploy starts fresh."
        confirmLabel="Destroy"
        variant="destructive"
        isPending={destroy.isPending}
        onConfirm={() => {
          if (destroyTarget !== null) destroy.mutate(destroyTarget);
        }}
      />
    </section>
  );
}

function SecretsSection({
  account,
  gateway,
  canManage,
  nearAccountId,
}: {
  account: string;
  gateway: string;
  canManage: boolean;
  nearAccountId: string | null;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [namespace, setNamespace] = useState<"runtime" | "mine">("runtime");

  const target =
    namespace === "mine" && nearAccountId
      ? { account: nearAccountId, gateway }
      : { account, gateway };

  const secrets = useQuery(
    secretsListQueryOptions(apiClient, target.account, target.gateway, ownDeclaredSecrets()),
  );

  const setSecret = useMutation({
    mutationFn: (input: { name: string; value: string }) =>
      apiClient.secrets.set({ ...target, name: input.name, value: input.value }),
    onSuccess: (result) => {
      toast.success(`Secret ${result.name} stored — never echoed back`);
      void queryClient.invalidateQueries({
        queryKey: secretQueryKeys.byNamespace(account, gateway),
      });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Storing the secret failed");
    },
  });

  const removeSecret = useMutation({
    mutationFn: (name: string) => apiClient.secrets.remove({ ...target, name }),
    onSuccess: (result) => {
      setRemoveTarget(null);
      if (result.removed) {
        toast.success("Secret removed");
      } else {
        toast.error("No secret found");
      }
      void queryClient.invalidateQueries({
        queryKey: secretQueryKeys.byNamespace(account, gateway),
      });
    },
    onError: (error) => {
      setRemoveTarget(null);
      toast.error(error instanceof Error ? error.message : "Removing the secret failed");
    },
  });

  const rows = secrets.data?.secrets ?? [];

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader title="Secrets" sectionTestId="deploys.section.secrets" />
      <form
        className="flex flex-wrap items-end gap-3"
        data-testid="deploys-secrets-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!canManage) {
            toast.error("Manage your own runtime's secrets — switch the namespace above");
            return;
          }
          const data = new FormData(event.currentTarget);
          const name = data.get("name");
          const value = data.get("value");
          if (typeof name === "string" && name.trim() && typeof value === "string" && value) {
            setSecret.mutate({ name: name.trim(), value });
            event.currentTarget.reset();
          }
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-secret-name">Name</Label>
          <Input
            id="deploys-secret-name"
            name="name"
            required
            placeholder="AI_API_KEY"
            className="w-56 font-mono"
            data-testid="deploys-secret-name-input"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="deploys-secret-value">Value</Label>
          <Input
            id="deploys-secret-value"
            name="value"
            type="password"
            required
            placeholder="sealed on set, never echoed"
            className="w-72 font-mono"
            data-testid="deploys-secret-value-input"
          />
        </div>
        <Button type="submit" disabled={setSecret.isPending} data-testid="deploys-secret-set">
          {setSecret.isPending ? "Storing…" : "Store secret"}
        </Button>
        {nearAccountId && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="deploys-secret-namespace">Namespace</Label>
            <select
              id="deploys-secret-namespace"
              value={namespace}
              onChange={(event) => setNamespace(event.target.value === "mine" ? "mine" : "runtime")}
              className="h-9 rounded-md border border-border bg-background px-3 text-sm"
              data-testid="deploys-secret-namespace-select"
            >
              <option value="runtime">this runtime ({account})</option>
              <option value="mine">my NEAR account ({nearAccountId})</option>
            </select>
          </div>
        )}
      </form>

      {secrets.isPending ? (
        <Skeleton className="h-16 w-full rounded-2xl" />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No secrets stored"
          description={`Vault rows for ${target.account}/${target.gateway} — delivered to every deployed stage via the identity env.`}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((entry) => (
            <div
              key={entry.name}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-border p-4"
              data-testid={`deploys-secret-${entry.name}`}
            >
              <span className="font-mono text-foreground">{entry.name}</span>
              <Badge variant={entry.state === "set" ? "default" : "outline"}>{entry.state}</Badge>
              {canManage && entry.state === "set" && (
                <div className="ml-auto">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={removeSecret.isPending}
                    data-testid={`deploys-secret-remove-${entry.name}`}
                    onClick={() => setRemoveTarget(entry.name)}
                  >
                    Remove
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={removeTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
        title={`Remove secret ${removeTarget ?? ""}?`}
        description="Redeployed stages stop receiving it; a stage re-converge composes the identity env from the vault's remaining rows."
        confirmLabel="Remove"
        variant="destructive"
        isPending={removeSecret.isPending}
        onConfirm={() => {
          if (removeTarget !== null) removeSecret.mutate(removeTarget);
        }}
      />
    </section>
  );
}

function ownDeclaredSecrets(): string[] | undefined {
  const config = (globalThis as { __RUNTIME_CONFIG__?: { secrets?: string[] } }).__RUNTIME_CONFIG__;
  return config?.secrets;
}
