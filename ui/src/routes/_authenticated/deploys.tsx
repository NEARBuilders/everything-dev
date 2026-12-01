import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { getAccount, getGatewayId, useApiClient } from "@/app";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Label,
  LocalDate,
  Skeleton,
} from "@/components";
import { PageContainer, PageHeader, SectionHeader } from "@/components/app-components";
import { pageTitle } from "@/lib/page-title";
import { deployQueryKeys, deploysQueryOptions } from "@/lib/queries/deploys";
import { stageQueryKeys, stageStatusQueryOptions } from "@/lib/queries/stages";

export const Route = createFileRoute("/_authenticated/deploys")({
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

  const status = useQuery({
    ...stageStatusQueryOptions(apiClient, activeStage ?? ""),
    enabled: activeStage !== null,
  });

  const deploy = useMutation({
    mutationFn: (input: { stage: string; data: "pglite" | "neon" }) =>
      apiClient.hosting.stages.deploy({
        stage: input.stage,
        account,
        gateway,
        data: input.data,
      }),
    onSuccess: (result) => {
      if (result.status === "deployed") {
        setActiveStage(result.stage ?? null);
        toast.success(`Stage ${result.stage} deployed — ${result.url ?? ""}`);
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
      <SectionHeader title="Stages" sectionTestId="deploys.section.stages" />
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
              <span className="font-mono break-all text-foreground">{status.data.url}</span>
            </div>
          )}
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
