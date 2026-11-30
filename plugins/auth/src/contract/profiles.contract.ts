import "@orpc/openapi/extensions/route";
import { oc } from "@orpc/contract";
import { z } from "zod";
import { Errors } from "./errors";

export const profileRoutes = {
  getPublicProfile: oc
    .route({ method: "GET", path: "/v1/auth/profile/{accountId}" })
    .input(z.object({ accountId: z.string().min(1) }))
    .output(
      z
        .object({
          accountId: z.string(),
          name: z.string().nullable(),
          image: z.string().nullable(),
          description: z.string().nullable(),
        })
        .nullable(),
    )
    .errors(Errors),
};
