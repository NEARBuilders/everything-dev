import { DotsThreeIcon, FingerprintIcon, PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type Passkey, useAuthClient } from "everything-dev/ui/auth";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { LocalDate } from "@/components/local-date";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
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
import { useLoginTranslation } from "@/i18n/runtime";
import { passkeyQueryKey } from "@/lib/query-keys";
import { MethodHeader } from "./-method-header";

export function PasskeysMethod() {
  const t = useLoginTranslation();
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  const { data: passkeys = [], isPending } = useQuery({
    queryKey: passkeyQueryKey,
    queryFn: async () => {
      const { data } = await auth.passkey.listUserPasskeys();
      return (data || []) as Passkey[];
    },
    staleTime: 60 * 1000,
  });

  const [adding, setAdding] = useState(false);
  const [passkeyName, setPasskeyName] = useState("");
  const [passkeyToDelete, setPasskeyToDelete] = useState<Passkey | null>(null);

  const addPasskeyMutation = useMutation({
    mutationFn: async () => {
      const name = passkeyName.trim();
      const { error } = name
        ? await auth.passkey.addPasskey({ name })
        : await auth.passkey.addPasskey();
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setPasskeyName("");
      setAdding(false);
      toast.success(t("settings.passkeys.added"));
      void queryClient.invalidateQueries({ queryKey: passkeyQueryKey });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const removePasskeyMutation = useMutation({
    mutationFn: async (passkeyId: string) => {
      const { error } = await auth.passkey.deletePasskey({ id: passkeyId });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => {
      setPasskeyToDelete(null);
      toast.success(t("settings.passkeys.removed"));
      void queryClient.invalidateQueries({ queryKey: passkeyQueryKey });
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const handleAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    addPasskeyMutation.mutate();
  };

  return (
    <section className="flex flex-col gap-4" data-testid="settings.passkeys">
      <MethodHeader
        title={t("settings.passkeys.title")}
        description={t("settings.passkeys.description")}
        action={
          <Button
            variant="outline"
            onClick={() => setAdding(true)}
            data-testid="settings.add-passkey-button"
          >
            <PlusIcon data-icon="inline-start" />
            {t("settings.passkeys.add")}
          </Button>
        }
      />
      {isPending ? (
        <Skeleton className="h-16 w-full rounded-2xl" data-testid="settings.passkeys-loading" />
      ) : passkeys.length > 0 ? (
        <ItemGroup>
          {passkeys.map((passkey) => (
            <Item key={passkey.id} variant="outline" size="sm" role="listitem">
              <ItemMedia variant="icon">
                <FingerprintIcon />
              </ItemMedia>
              <ItemContent className="basis-0">
                <ItemTitle className="max-w-full">
                  <span className="min-w-0 truncate">
                    {passkey.name || t("settings.passkeys.fallbackName")}
                  </span>
                </ItemTitle>
                {passkey.createdAt && (
                  <ItemDescription>
                    {t("settings.passkeys.addedLabel")} <LocalDate value={passkey.createdAt} />
                  </ItemDescription>
                )}
              </ItemContent>
              <ItemActions>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        disabled={removePasskeyMutation.isPending}
                        aria-label={t("settings.passkeys.menuAria", {
                          name: passkey.name || t("settings.passkeys.fallbackNameLower"),
                        })}
                        data-testid={`settings.passkey-menu-${passkey.id}`}
                      />
                    }
                  >
                    <DotsThreeIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => setPasskeyToDelete(passkey)}
                    >
                      <TrashIcon />
                      {t("settings.passkeys.remove")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : (
        <p className="text-sm text-muted-foreground" data-testid="settings.passkeys-empty">
          {t("settings.passkeys.empty")}
        </p>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <form onSubmit={handleAdd} className="flex flex-col gap-6">
            <DialogHeader>
              <DialogTitle>{t("settings.passkeys.addTitle")}</DialogTitle>
              <DialogDescription>{t("settings.passkeys.addDescription")}</DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="settings-passkey-name">{t("settings.passkeys.name")}</FieldLabel>
              <Input
                id="settings-passkey-name"
                type="text"
                value={passkeyName}
                onChange={(e) => setPasskeyName(e.target.value)}
                placeholder={t("settings.passkeys.namePlaceholder")}
                maxLength={64}
              />
            </Field>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdding(false)}>
                {t("settings.cancel")}
              </Button>
              <Button type="submit" disabled={addPasskeyMutation.isPending}>
                {addPasskeyMutation.isPending
                  ? t("auth.login.passkey.pending")
                  : t("settings.passkeys.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!passkeyToDelete}
        onOpenChange={(open: boolean) => {
          if (!open) setPasskeyToDelete(null);
        }}
        title={t("settings.passkeys.removeTitle")}
        description={t("settings.passkeys.removeDescription", {
          name: passkeyToDelete?.name || t("settings.passkeys.fallbackNameLower"),
        })}
        confirmLabel={t("settings.passkeys.removeConfirm")}
        cancelLabel={t("settings.cancel")}
        variant="destructive"
        onConfirm={() => {
          if (passkeyToDelete) removePasskeyMutation.mutate(passkeyToDelete.id);
        }}
        isPending={removePasskeyMutation.isPending}
      />
    </section>
  );
}
