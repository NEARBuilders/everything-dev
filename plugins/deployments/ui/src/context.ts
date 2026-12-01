import type { AuthClient, SessionData } from "everything-dev/ui/auth";
import type { RouterContextWithApi } from "everything-dev/ui/types";
import type { ApiClient } from "./lib/api";

export type { ApiClient };

export interface RouterContext extends RouterContextWithApi<ApiClient, SessionData> {
  apiClient: ApiClient;
  authClient: AuthClient;
}
