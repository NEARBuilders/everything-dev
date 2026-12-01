import {
  DotsThreeIcon,
  ProhibitIcon,
  ShieldCheckIcon,
  TicketIcon,
  TrashIcon,
  UserCircleIcon,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { refreshSessionCache, requireAdmin, useAuthClient } from "everything-dev/ui/auth";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { LocalDate } from "@/components/local-date";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Skeleton } from "@/components/ui/skeleton";
import { LoginI18nProvider, useLoginTranslation } from "@/i18n/runtime";
import type { AuthApiClient } from "@/lib/api";
import { AdminBanDialog, AdminRoleDialog, AdminSessionsDialog } from "./-admin-users-dialogs";
import type { AdminSession, AdminUser } from "./-admin-users-types";

export const Route = createFileRoute("/_authenticated/admin/users")({
  head: () => ({
    meta: [
      { title: "Users · Admin" },
      { name: "description", content: "Platform-wide user management." },
    ],
  }),
  beforeLoad: requireAdmin,
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(
      adminUsersQueryOptions(context.apiClient.auth, { field: "email", value: "" }, 0),
    );
  },
  component: AdminUsersRoute,
});

type AdminSearch = { field: "email" | "name"; value: string };

const PAGE_SIZE = 20;

function adminUsersQueryKey(search: AdminSearch, offset: number) {
  return ["admin-users", search.field, search.value, offset] as const;
}

function adminUsersQueryOptions(authApi: AuthApiClient, search: AdminSearch, offset: number) {
  return {
    queryKey: adminUsersQueryKey(search, offset),
    queryFn: () =>
      authApi.adminListUsers({
        ...(search.value.trim()
          ? { searchValue: search.value.trim(), searchField: search.field }
          : {}),
        limit: PAGE_SIZE,
        offset,
      }),
  };
}

function AdminUsersRoute() {
  return (
    <LoginI18nProvider>
      <AdminUsers />
    </LoginI18nProvider>
  );
}

function AdminUsers() {
  const t = useLoginTranslation();
  const auth = useAuthClient();
  const authApi = Route.useRouteContext().apiClient.auth;
  const queryClient = useQueryClient();
  const router = useRouter();

  const [search, setSearch] = useState<AdminSearch>({ field: "email", value: "" });
  const [offset, setOffset] = useState(0);
  const [banTarget, setBanTarget] = useState<AdminUser | null>(null);
  const [roleTarget, setRoleTarget] = useState<AdminUser | null>(null);
  const [sessionsTarget, setSessionsTarget] = useState<AdminUser | null>(null);
  const [removeTarget, setRemoveTarget] = useState<AdminUser | null>(null);
  const [revokingToken, setRevokingToken] = useState<string | null>(null);

  const usersQuery = useQuery(adminUsersQueryOptions(authApi, search, offset));
  const users = usersQuery.data?.users ?? [];
  const total = usersQuery.data?.total ?? 0;

  const sessionsQuery = useQuery({
    queryKey: ["admin-users", "sessions", sessionsTarget?.id],
    queryFn: async (): Promise<AdminSession[]> => {
      if (!sessionsTarget) return [];
      const { sessions } = await authApi.adminListUserSessions({ userId: sessionsTarget.id });
      return sessions;
    },
    enabled: !!sessionsTarget,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: adminUsersQueryKey(search, offset) });

  const banMutation = useMutation({
    mutationFn: (input: { userId: string; banReason?: string; banExpiresIn?: number }) =>
      authApi.adminBanUser(input),
    onSuccess: async () => {
      setBanTarget(null);
      toast.success(t("settings.admin.users.bannedToast"));
      await invalidate();
    },
    onError: (error: Error) => toast.error(error.message || t("settings.admin.users.banFailed")),
  });

  const unbanMutation = useMutation({
    mutationFn: (userId: string) => authApi.adminUnbanUser({ userId }),
    onSuccess: async () => {
      toast.success(t("settings.admin.users.unbannedToast"));
      await invalidate();
    },
    onError: (error: Error) => toast.error(error.message || t("settings.admin.users.unbanFailed")),
  });

  const setRoleMutation = useMutation({
    mutationFn: (input: { userId: string; role: "admin" | "user" }) => authApi.adminSetRole(input),
    onSuccess: async () => {
      setRoleTarget(null);
      toast.success(t("settings.admin.users.roleUpdatedToast"));
      await invalidate();
    },
    onError: (error: Error) => toast.error(error.message || t("settings.admin.users.roleFailed")),
  });

  const revokeSessionMutation = useMutation({
    mutationFn: (sessionToken: string) => authApi.adminRevokeUserSession({ sessionToken }),
    onSuccess: async () => {
      setRevokingToken(null);
      toast.success(t("settings.admin.users.sessionRevokedToast"));
      if (sessionsTarget) {
        await queryClient.invalidateQueries({
          queryKey: ["admin-users", "sessions", sessionsTarget.id],
        });
      }
    },
    onError: (error: Error) => {
      setRevokingToken(null);
      toast.error(error.message || t("settings.admin.users.revokeSessionFailed"));
    },
  });

  const revokeAllMutation = useMutation({
    mutationFn: (userId: string) => authApi.adminRevokeUserSessions({ userId }),
    onSuccess: async () => {
      toast.success(t("settings.admin.users.allSessionsRevokedToast"));
      if (sessionsTarget) {
        await queryClient.invalidateQueries({
          queryKey: ["admin-users", "sessions", sessionsTarget.id],
        });
      }
    },
    onError: (error: Error) =>
      toast.error(error.message || t("settings.admin.users.revokeSessionsFailed")),
  });

  const removeMutation = useMutation({
    mutationFn: (userId: string) => authApi.adminRemoveUser({ userId }),
    onSuccess: async () => {
      setRemoveTarget(null);
      toast.success(t("settings.admin.users.removedToast"));
      await invalidate();
    },
    onError: (error: Error) => toast.error(error.message || t("settings.admin.users.removeFailed")),
  });

  const impersonateMutation = useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await auth.admin.impersonateUser({ userId });
      if (error) throw new Error(error.message || t("settings.admin.users.impersonateFailed"));
    },
    onSuccess: async () => {
      toast.success(t("settings.admin.users.impersonatedToast"));
      await refreshSessionCache(auth, queryClient);
      await router.navigate({ to: "/dashboard" });
    },
    onError: (error: Error) =>
      toast.error(error.message || t("settings.admin.users.impersonateFailed")),
  });

  const isPending =
    banMutation.isPending ||
    unbanMutation.isPending ||
    setRoleMutation.isPending ||
    removeMutation.isPending;

  const searchField =
    search.field === "email"
      ? t("settings.admin.users.field.email")
      : t("settings.admin.users.field.name");

  return (
    <PageContainer>
      <PageHeader
        title={t("settings.admin.users.title")}
        description={t("settings.admin.users.description")}
        headerTestId="admin-users.heading"
      />

      <div className="flex flex-wrap items-center gap-2" data-testid="admin-users.search">
        <Input
          value={search.value}
          onChange={(event) => {
            setSearch((prev) => ({ ...prev, value: event.target.value }));
            setOffset(0);
          }}
          placeholder={t("settings.admin.users.searchPlaceholder", { field: searchField })}
          className="max-w-xs"
          data-testid="admin-users.search-input"
        />
        <Button
          variant={search.field === "name" ? "secondary" : "outline"}
          size="sm"
          onClick={() => {
            setSearch((prev) => ({
              field: prev.field === "email" ? "name" : "email",
              value: "",
            }));
            setOffset(0);
          }}
          data-testid="admin-users.search-field-toggle"
        >
          {t("settings.admin.users.searchToggle", { field: searchField })}
        </Button>
      </div>

      {usersQuery.isPending ? (
        <div className="flex flex-col gap-3" data-testid="admin-users.loading">
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : usersQuery.isError ? (
        <EmptyState
          icon={ProhibitIcon}
          title={t("settings.admin.users.loadError.title")}
          description={t("settings.error.connection")}
          action={
            <Button
              variant="outline"
              onClick={() => void usersQuery.refetch()}
              data-testid="admin-users.retry-button"
            >
              {t("settings.error.retry")}
            </Button>
          }
        />
      ) : users.length === 0 ? (
        <EmptyState
          icon={UserCircleIcon}
          title={t("settings.admin.users.empty.title")}
          description={
            search.value.trim()
              ? t("settings.admin.users.empty.noMatch")
              : t("settings.admin.users.empty.none")
          }
        />
      ) : (
        <ItemGroup data-testid="admin-users.list">
          {users.map((user) => (
            <Item key={user.id} variant="outline" size="sm" role="listitem">
              <ItemMedia variant="icon">
                {user.image ? (
                  <img src={user.image} alt="" className="size-6 rounded-full" />
                ) : (
                  <UserCircleIcon />
                )}
              </ItemMedia>
              <ItemContent className="basis-0">
                <ItemTitle className="max-w-full">
                  <span className="min-w-0 truncate">
                    {user.name || t("settings.admin.users.unnamed")}
                  </span>
                </ItemTitle>
                <ItemDescription>
                  <span className="truncate">{user.email}</span>
                  {" · "}
                  {t("settings.admin.users.joined")}{" "}
                  <LocalDate value={user.createdAt} format="relative" />
                </ItemDescription>
              </ItemContent>
              <ItemActions className="max-sm:hidden flex-wrap justify-end sm:flex">
                {user.role === "admin" && <Badge>{t("settings.admin.users.badge.admin")}</Badge>}
                {user.banned ? (
                  <Badge variant="destructive">{t("settings.admin.users.badge.banned")}</Badge>
                ) : null}
                {user.isAnonymous ? (
                  <Badge variant="outline">{t("settings.admin.users.badge.anonymous")}</Badge>
                ) : null}
              </ItemActions>
              <ItemActions>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t("settings.admin.users.menuAria", {
                          name: user.name || user.email,
                        })}
                        data-testid={`admin-users.menu-${user.id}`}
                      />
                    }
                  >
                    <DotsThreeIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => setRoleTarget(user)}>
                      <ShieldCheckIcon />
                      {t("settings.admin.users.setRole")}
                    </DropdownMenuItem>
                    {user.banned ? (
                      <DropdownMenuItem
                        onClick={() => unbanMutation.mutate(user.id)}
                        data-testid="admin-users.unban-action"
                      >
                        <ProhibitIcon />
                        {t("settings.admin.users.unban")}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => setBanTarget(user)}>
                        <ProhibitIcon />
                        {t("settings.admin.users.ban")}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onClick={() => setSessionsTarget(user)}>
                      <TicketIcon />
                      {t("settings.admin.users.sessions")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => impersonateMutation.mutate(user.id)}
                      disabled={impersonateMutation.isPending}
                    >
                      <UserCircleIcon />
                      {t("settings.admin.users.impersonate")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setRemoveTarget(user)}>
                      <TrashIcon />
                      {t("settings.admin.users.removeUser")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      {total > PAGE_SIZE && (
        <div className="flex items-center justify-end gap-2" data-testid="admin-users.pagination">
          <span className="text-sm text-muted-foreground">
            {t("settings.pagination.range", {
              from: offset + 1,
              to: Math.min(offset + PAGE_SIZE, total),
              total,
            })}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            data-testid="admin-users.prev"
          >
            {t("settings.pagination.previous")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={offset + PAGE_SIZE >= total}
            onClick={() => setOffset(offset + PAGE_SIZE)}
            data-testid="admin-users.next"
          >
            {t("settings.pagination.next")}
          </Button>
        </div>
      )}

      <AdminBanDialog
        user={banTarget}
        open={!!banTarget}
        onOpenChange={(open) => {
          if (!open) setBanTarget(null);
        }}
        onBan={(input) => banMutation.mutate(input)}
        isPending={isPending}
      />
      <AdminRoleDialog
        user={roleTarget}
        open={!!roleTarget}
        onOpenChange={(open) => {
          if (!open) setRoleTarget(null);
        }}
        onSetRole={(input) => setRoleMutation.mutate(input)}
        isPending={isPending}
      />
      <AdminSessionsDialog
        userId={sessionsTarget?.id ?? null}
        open={!!sessionsTarget}
        onOpenChange={(open) => {
          if (!open) setSessionsTarget(null);
        }}
        sessions={sessionsQuery.data ?? []}
        isLoading={sessionsQuery.isPending}
        revokingToken={revokingToken}
        isRevokingAll={revokeAllMutation.isPending}
        onRevokeSession={(sessionToken) => {
          setRevokingToken(sessionToken);
          revokeSessionMutation.mutate(sessionToken);
        }}
        onRevokeAll={() => {
          if (sessionsTarget) revokeAllMutation.mutate(sessionsTarget.id);
        }}
      />
      {removeTarget && (
        <ConfirmRemoveDialog
          user={removeTarget}
          isPending={removeMutation.isPending}
          onConfirm={() => removeMutation.mutate(removeTarget.id)}
          onOpenChange={(open) => {
            if (!open) setRemoveTarget(null);
          }}
        />
      )}
    </PageContainer>
  );
}

function ConfirmRemoveDialog({
  user,
  isPending,
  onConfirm,
  onOpenChange,
}: {
  user: AdminUser;
  isPending: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useLoginTranslation();
  return (
    <ConfirmDialog
      open
      onOpenChange={onOpenChange}
      title={t("settings.admin.users.removeTitle", {
        name: user.name || user.email || t("settings.admin.users.removeNameFallback"),
      })}
      description={t("settings.admin.users.removeDescription")}
      confirmLabel={t("settings.admin.users.removeConfirm")}
      variant="destructive"
      isPending={isPending}
      onConfirm={onConfirm}
    />
  );
}
