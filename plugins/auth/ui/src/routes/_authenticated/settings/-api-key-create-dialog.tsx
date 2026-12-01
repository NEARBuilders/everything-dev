import { type FormEvent, useState } from "react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLoginTranslation } from "@/i18n/runtime";

export interface ApiKeyFormValues {
  name: string;
  expiresIn?: number;
}

const DAY = 24 * 60 * 60;

export function ApiKeyCreateDialog({
  open,
  onOpenChange,
  onCreate,
  isPending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (values: ApiKeyFormValues) => void;
  isPending: boolean;
}) {
  const t = useLoginTranslation();
  const [name, setName] = useState("");
  const [expiresIn, setExpiresIn] = useState("0");

  const expirationItems = [
    { label: t("settings.expiry.never"), value: "0" },
    { label: t("settings.expiry.days", { count: 7 }), value: String(7 * DAY) },
    { label: t("settings.expiry.days", { count: 30 }), value: String(30 * DAY) },
    { label: t("settings.expiry.days", { count: 90 }), value: String(90 * DAY) },
    { label: t("settings.expiry.year"), value: String(365 * DAY) },
  ];

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const seconds = Number(expiresIn);
    onCreate({ name: trimmed, expiresIn: seconds > 0 ? seconds : undefined });
    setName("");
    setExpiresIn("0");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={handleSubmit} className="flex flex-col gap-6">
          <DialogHeader>
            <DialogTitle>{t("settings.apiKeys.createDialog.title")}</DialogTitle>
            <DialogDescription>{t("settings.apiKeys.createDialog.description")}</DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="api-key-name">
                {t("settings.apiKeys.createDialog.name")}
              </FieldLabel>
              <Input
                id="api-key-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={64}
                placeholder={t("settings.apiKeys.createDialog.namePlaceholder")}
                data-testid="api-keys.name-input"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="api-key-expiry">
                {t("settings.apiKeys.createDialog.expires")}
              </FieldLabel>
              <Select
                value={expiresIn}
                items={expirationItems}
                onValueChange={(value) => setExpiresIn(value ?? "0")}
              >
                <SelectTrigger
                  id="api-key-expiry"
                  className="w-full"
                  data-testid="api-keys.expiry-select"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {expirationItems.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("settings.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={isPending || !name.trim()}
              data-testid="api-keys.create-submit"
            >
              {isPending ? t("settings.apiKeys.creating") : t("settings.apiKeys.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
