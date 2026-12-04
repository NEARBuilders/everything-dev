import {
  CopyIcon,
  DotsThreeIcon,
  KeyIcon,
  PlusIcon,
  TrashIcon,
  WarningCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { sessionQueryOptions, useAuthClient } from "everything-dev/ui/auth";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { SectionHeader } from "@/components/layout/section-header";
import { LocalDate } from "@/components/local-date";
import { useLoginTranslation } from "@/i18n/runtime";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Skeleton,
} from "@/ui";
import { ApiKeyCreateDialog, type ApiKeyFormValues } from "./-api-key-create-dialog";
import { ApiKeyRevealDialog, type CreatedApiKey } from "./-api-key-reveal-dialog";

type ApiKeysSearch = {
  create?: boolean;
  redirect?: string;
};

function sanitizeReturnRedirect(url: unknown): string | undefined {
  if (
    typeof url !== "string" ||
    !url.startsWith("/") ||
    url.startsWith("//") ||
    url.startsWith("/\\")
  ) {
    return undefined;
  }
  return url;
}

export const Route = createFileRoute("/_authenticated/settings/api-keys")({
  validateSearch: (search: Record<string, unknown>): ApiKeysSearch => ({
    create: search.create === "1" || search.create === true ? true : undefined,
    redirect: sanitizeReturnRedirect(search.redirect),
  }),
  head: () => ({
    meta: [
      { title: "API keys · Settings" },
      { name: "description", content: "Create and manage API keys for programmatic access." },
    ],
  }),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(sessionQueryOptions(context.authClient));
  },
  component: ApiKeysSettings,
});

type ApiKeyItem = {
  id: string;
  name: string | null;
  prefix: string | null;
  start: string | null;
  createdAt: string | Date;
  expiresAt?: string | Date | null;
};

async function copyText(value: string, successMessage: string, failureMessage: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(successMessage);
  } catch {
    toast.error(failureMessage);
  }
}

const userApiKeysQueryKey = ["user-api-keys"] as const;

function ApiKeysSettings() {
  const t = useLoginTranslation();
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { create: autoCreate, redirect: returnTo } = Route.useSearch();
  const { data: session } = useQuery(sessionQueryOptions(auth));
  const user = session?.user;
  const [creating, setCreating] = useState(!!autoCreate);
  const [createdApiKey, setCreatedApiKey] = useState<CreatedApiKey | null>(null);
  const [keyToDelete, setKeyToDelete] = useState<ApiKeyItem | null>(null);

  const dismissReveal = () => {
    setCreatedApiKey(null);
    if (returnTo) {
      void navigate({ href: returnTo, replace: true });
    }
  };

  const apiKeysQuery = useQuery({
    queryKey: userApiKeysQueryKey,
    queryFn: async (): Promise<ApiKeyItem[]> => {
      const { data, error } = await auth.apiKey.list({});
      if (error) throw new Error(error.message);
      return (data?.apiKeys ?? []) as ApiKeyItem[];
    },
    enabled: !!user,
  });
  const apiKeys = apiKeysQuery.data ?? [];

  const createApiKeyMutation = useMutation({
    mutationFn: async (values: ApiKeyFormValues) => {
      const { data, error } = await auth.apiKey.create({
        configId: "user-keys",
        name: values.name,
        ...(values.expiresIn !== undefined ? { expiresIn: values.expiresIn } : {}),
      });
      if (error) throw new Error(error.message);
      return data;
    },
    onSuccess: async (data) => {
      setCreating(false);
      if (data) setCreatedApiKey(data as CreatedApiKey);
      toast.success(t("settings.apiKeys.created"));
      await queryClient.invalidateQueries({ queryKey: userApiKeysQueryKey });
    },
    onError: (error: Error) => {
      toast.error(error.message || t("settings.apiKeys.createFailed"));
    },
  });

  const deleteApiKeyMutation = useMutation({
    mutationFn: async (keyId: string) => {
      const { error } = await auth.apiKey.delete({ keyId });
      if (error) throw new Error(error.message);
    },
    onMutate: async (keyId) => {
      await queryClient.cancelQueries({ queryKey: userApiKeysQueryKey });
      const previousKeys = queryClient.getQueryData<ApiKeyItem[]>(userApiKeysQueryKey);
      queryClient.setQueryData<ApiKeyItem[]>(userApiKeysQueryKey, (current) =>
        current?.filter((key) => key.id !== keyId),
      );
      return { previousKeys };
    },
    onSuccess: async () => {
      setKeyToDelete(null);
      toast.success(t("settings.apiKeys.deleted"));
      await queryClient.invalidateQueries({ queryKey: userApiKeysQueryKey });
    },
    onError: (error: Error, _keyId, context) => {
      if (context?.previousKeys) {
        queryClient.setQueryData(userApiKeysQueryKey, context.previousKeys);
      }
      toast.error(error.message || t("settings.apiKeys.deleteFailed"));
    },
  });

  if (!user) return null;

  const hasKeys = apiKeys.length > 0;

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title={t("settings.apiKeys.title")}
        description={t("settings.apiKeys.description", { header: "x-api-key" })}
        sectionTestId="api-keys.heading"
        action={
          hasKeys ? (
            <Button onClick={() => setCreating(true)} data-testid="api-keys.create-button">
              <PlusIcon data-icon="inline-start" />
              {t("settings.apiKeys.create")}
            </Button>
          ) : null
        }
      />

      {hasKeys ? (
        <ItemGroup data-testid="api-keys.list">
          {apiKeys.map((key) => (
            <Item key={key.id} variant="outline" size="sm" role="listitem">
              <ItemMedia variant="icon">
                <KeyIcon />
              </ItemMedia>
              <ItemContent className="basis-0">
                <ItemTitle className="max-w-full">
                  <span className="min-w-0 truncate">
                    {key.name ?? t("settings.apiKeys.unnamed")}
                  </span>
                </ItemTitle>
                <ItemDescription>
                  <span className="font-mono">
                    {key.prefix ?? "api_"}…{key.start ?? ""}
                  </span>
                  {" · "}
                  {t("settings.apiKeys.createdLabel")}{" "}
                  <LocalDate value={key.createdAt} format="relative" />
                  {key.expiresAt ? (
                    <>
                      {" · "}
                      {t("settings.apiKeys.expiresLabel")} <LocalDate value={key.expiresAt} />
                    </>
                  ) : null}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("settings.apiKeys.menuAria", {
                          name: key.name ?? t("settings.apiKeys.menuNameFallback"),
                        })}
                        data-testid={`api-keys.menu-${key.id}`}
                      />
                    }
                  >
                    <DotsThreeIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() =>
                        void copyText(
                          key.start ?? "",
                          t("settings.apiKeys.prefixCopied"),
                          t("settings.copy.failed"),
                        )
                      }
                    >
                      <CopyIcon />
                      {t("settings.apiKeys.copyPrefix")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setKeyToDelete(key)}>
                      <TrashIcon />
                      {t("settings.apiKeys.deleteAction")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : apiKeysQuery.isPending ? (
        <div className="flex flex-col gap-4" data-testid="api-keys.loading">
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : apiKeysQuery.isError ? (
        <EmptyState
          icon={WarningCircleIcon}
          title={t("settings.apiKeys.loadError.title")}
          description={t("settings.error.connection")}
          action={
            <Button
              variant="outline"
              onClick={() => void apiKeysQuery.refetch()}
              data-testid="api-keys.retry-button"
            >
              {t("settings.error.retry")}
            </Button>
          }
        />
      ) : (
        <EmptyState
          icon={KeyIcon}
          title={t("settings.apiKeys.empty.title")}
          description={t("settings.apiKeys.empty.description")}
          action={
            <Button onClick={() => setCreating(true)} data-testid="api-keys.create-button">
              <PlusIcon data-icon="inline-start" />
              {t("settings.apiKeys.create")}
            </Button>
          }
        />
      )}

      <ApiKeyCreateDialog
        open={creating}
        onOpenChange={setCreating}
        onCreate={(values) => createApiKeyMutation.mutate(values)}
        isPending={createApiKeyMutation.isPending}
      />
      <ApiKeyRevealDialog apiKey={createdApiKey} onDismiss={dismissReveal} />
      <ConfirmDialog
        open={!!keyToDelete}
        onOpenChange={(open: boolean) => {
          if (!open) setKeyToDelete(null);
        }}
        title={t("settings.apiKeys.deleteTitle")}
        description={t("settings.apiKeys.deleteDescription", {
          name: keyToDelete?.name ?? t("settings.apiKeys.deleteNameFallback"),
        })}
        confirmLabel={t("settings.apiKeys.deleteConfirm")}
        cancelLabel={t("settings.cancel")}
        variant="destructive"
        onConfirm={() => {
          if (keyToDelete) deleteApiKeyMutation.mutate(keyToDelete.id);
        }}
        isPending={deleteApiKeyMutation.isPending}
      />
    </section>
  );
}
