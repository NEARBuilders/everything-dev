import { WalletIcon } from "@phosphor-icons/react";
import { useAuthClient } from "everything-dev/ui/auth";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useLoginTranslation } from "@/i18n/runtime";

export function NearDetectedAccount({
  pending,
  onContinue,
  onSwitchWallet,
  signInTestId,
  switchTestId,
}: {
  pending: "passkey" | "near" | "create" | null;
  onContinue: () => void;
  onSwitchWallet: () => void;
  signInTestId: string;
  switchTestId?: string;
}) {
  const auth = useAuthClient();
  const t = useLoginTranslation();
  const [detectedAccount, setDetectedAccount] = useState<string | null>(null);

  useEffect(() => {
    void auth.near.detectNearAccount().then((result: { accountId?: string | null } | null) => {
      if (result?.accountId) setDetectedAccount(result.accountId);
    });
  }, [auth.near]);

  return (
    <div className="flex flex-col items-center gap-1">
      <Button
        type="button"
        variant="outline"
        size="lg"
        className="w-full"
        onClick={onContinue}
        disabled={pending !== null}
        data-testid={signInTestId}
      >
        {pending === "near" ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <WalletIcon data-icon="inline-start" />
        )}
        <span className="min-w-0 truncate">
          {detectedAccount
            ? t("auth.login.near.continueAs", { account: detectedAccount })
            : t("auth.login.near.action")}
        </span>
      </Button>
      {detectedAccount && (
        <Button
          type="button"
          variant="link"
          size="sm"
          onClick={onSwitchWallet}
          disabled={pending !== null}
          data-testid={switchTestId}
        >
          {t("auth.login.near.useAnother")}
        </Button>
      )}
    </div>
  );
}
