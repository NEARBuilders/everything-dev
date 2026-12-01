import { DevicesIcon, LockIcon, SignOutIcon } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { clearAuthenticatedQueries, useAuthClient } from "everything-dev/ui/auth";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SectionHeader } from "@/components/layout/section-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { useLoginTranslation } from "@/i18n/runtime";
import { isSyntheticEmail } from "@/lib/synthetic-email";

export function SecurityTab({ user }: { user: { email?: string; isAnonymous?: boolean | null } }) {
  const t = useLoginTranslation();
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [changingPassword, setChangingPassword] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const changePasswordMutation = useMutation({
    mutationFn: () => {
      if (newPassword !== confirmPassword) throw new Error(t("settings.security.passwordMismatch"));
      if (newPassword.length < 8) throw new Error(t("settings.security.passwordTooShort"));
      return (async () => {
        const { error } = await auth.changePassword({ currentPassword, newPassword });
        if (error) throw new Error(error.message);
      })();
    },
    onSuccess: () => {
      toast.success(t("settings.security.passwordChanged"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setChangingPassword(false);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const revokeSessionsMutation = useMutation({
    mutationFn: async () => {
      const { error } = await auth.revokeOtherSessions();
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setConfirmRevoke(false);
      toast.success(t("settings.security.sessionsRevoked"));
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const signOutMutation = useMutation({
    mutationFn: async () => {
      const { error } = await auth.signOut();
      if (error) throw new Error(error.message || t("settings.security.signOutFailed"));
      await auth.near.disconnect().catch(() => {});
    },
    onSuccess: async () => {
      await clearAuthenticatedQueries(queryClient);
      await navigate({ to: "/", replace: true });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handlePasswordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    changePasswordMutation.mutate();
  };

  const hasPassword = !!user.email && !user.isAnonymous && !isSyntheticEmail(user.email);

  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title={t("settings.security.title")}
        description={t("settings.security.description")}
        sectionTestId="settings.security-heading"
      />
      <ItemGroup>
        {hasPassword && (
          <Item variant="outline" size="sm" role="listitem">
            <ItemMedia variant="icon">
              <LockIcon />
            </ItemMedia>
            <ItemContent>
              <ItemTitle>{t("settings.security.password.title")}</ItemTitle>
              <ItemDescription className="wrap-anywhere">
                {t("settings.security.password.description", { email: user.email ?? "" })}
              </ItemDescription>
            </ItemContent>
            <ItemActions className="w-full sm:w-auto">
              <Button
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setChangingPassword(true)}
                data-testid="settings.change-password-button"
              >
                {t("settings.security.password.change")}
              </Button>
            </ItemActions>
          </Item>
        )}
        <Item variant="outline" size="sm" role="listitem">
          <ItemMedia variant="icon">
            <DevicesIcon />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{t("settings.security.others.title")}</ItemTitle>
            <ItemDescription>{t("settings.security.others.description")}</ItemDescription>
          </ItemContent>
          <ItemActions className="w-full sm:w-auto">
            <Button
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => setConfirmRevoke(true)}
              disabled={revokeSessionsMutation.isPending}
              data-testid="settings.revoke-sessions-button"
            >
              {t("settings.security.others.action")}
            </Button>
          </ItemActions>
        </Item>
        <Item variant="outline" size="sm" role="listitem">
          <ItemMedia variant="icon">
            <SignOutIcon />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{t("settings.security.device.title")}</ItemTitle>
            <ItemDescription>{t("settings.security.device.description")}</ItemDescription>
          </ItemContent>
          <ItemActions className="w-full sm:w-auto">
            <Button
              variant="ghost"
              className="w-full sm:w-auto"
              onClick={() => signOutMutation.mutate()}
              disabled={signOutMutation.isPending}
              data-testid="settings.signout-button"
            >
              {signOutMutation.isPending
                ? t("settings.security.signingOut")
                : t("settings.security.signOut")}
            </Button>
          </ItemActions>
        </Item>
      </ItemGroup>

      <Dialog open={changingPassword} onOpenChange={setChangingPassword}>
        <DialogContent>
          <form onSubmit={handlePasswordSubmit} className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>{t("settings.security.changePassword.title")}</DialogTitle>
              <DialogDescription>
                {t("settings.security.changePassword.description")}
              </DialogDescription>
            </DialogHeader>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="settings-current-password">
                  {t("settings.security.changePassword.current")}
                </FieldLabel>
                <Input
                  id="settings-current-password"
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="settings-new-password">
                  {t("settings.security.changePassword.new")}
                </FieldLabel>
                <Input
                  id="settings-new-password"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="settings-confirm-password">
                  {t("settings.security.changePassword.confirm")}
                </FieldLabel>
                <Input
                  id="settings-confirm-password"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </Field>
            </FieldGroup>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setChangingPassword(false)}>
                {t("settings.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={
                  changePasswordMutation.isPending ||
                  !currentPassword ||
                  !newPassword ||
                  !confirmPassword
                }
              >
                {changePasswordMutation.isPending
                  ? t("settings.security.changePassword.updating")
                  : t("settings.security.changePassword.update")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title={t("settings.security.revokeTitle")}
        description={t("settings.security.revokeDescription")}
        confirmLabel={t("settings.security.revokeConfirm")}
        cancelLabel={t("settings.cancel")}
        variant="destructive"
        onConfirm={() => revokeSessionsMutation.mutate()}
        isPending={revokeSessionsMutation.isPending}
      />
    </section>
  );
}
