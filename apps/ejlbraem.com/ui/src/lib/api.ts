
import type { ContractRouterClient } from "@orpc/contract";
import {
  createApiClient as createFrameworkApiClient,
  useApiClient as useFrameworkApiClient,
  useOrpc as useFrameworkUseOrpc,
} from "everything-dev/ui/api";
import type { ApiContract } from "./api-types.gen";

export type { ApiContract };
export type ApiClient = ContractRouterClient<ApiContract>;

export const createApiClient = createFrameworkApiClient<ApiContract>;

export const useApiClient = useFrameworkApiClient<ApiContract>;

export const useOrpc = useFrameworkUseOrpc<ApiContract>;
