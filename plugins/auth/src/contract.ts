import type { InferContractRouterInputs, InferContractRouterOutputs } from "@orpc/contract";
import { oc } from "@orpc/contract";
import { adminOrganizationRoutes } from "./contract/admin-organizations.contract";
import { adminUsersRoutes } from "./contract/admin-users.contract";
import { apiKeyRoutes } from "./contract/api-keys.contract";
import { invitationRoutes } from "./contract/invitations.contract";
import { memberRoutes } from "./contract/members.contract";
import { nearRoutes } from "./contract/near.contract";
import { onboardingRoutes } from "./contract/onboarding.contract";
import { organizationRoutes } from "./contract/organizations.contract";
import { passkeyRoutes } from "./contract/passkeys.contract";
import { permissionRoutes } from "./contract/permissions.contract";
import { profileRoutes } from "./contract/profiles.contract";
import { sessionRoutes } from "./contract/session.contract";
import { teamRoutes } from "./contract/teams.contract";

export { type AuthErrors, Errors } from "./contract/errors";
export { apiKeySchema } from "./contract/schemas";

export const contract = oc.router({
  ...sessionRoutes,
  ...organizationRoutes,
  ...adminOrganizationRoutes,
  ...memberRoutes,
  ...invitationRoutes,
  ...teamRoutes,
  ...onboardingRoutes,
  ...apiKeyRoutes,
  ...nearRoutes,
  ...adminUsersRoutes,
  ...passkeyRoutes,
  ...permissionRoutes,
  ...profileRoutes,
});

export type ContractType = typeof contract;

export type InferOutput<K extends keyof InferContractRouterOutputs<ContractType>> =
  InferContractRouterOutputs<ContractType>[K];
export type InferInput<K extends keyof InferContractRouterInputs<ContractType>> =
  InferContractRouterInputs<ContractType>[K];
