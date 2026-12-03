import { DotsThreeIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/ui";

export function RowMenu({
  label,
  children,
  testId,
  disabled,
}: {
  label: string;
  children: ReactNode;
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label={label} disabled={disabled} />}
        data-testid={testId}
      >
        <DotsThreeIcon weight="bold" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
