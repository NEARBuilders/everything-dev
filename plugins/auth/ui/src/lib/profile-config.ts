import { z } from "zod";
import type { RouterContext } from "@/context";

const profileSectionSchema = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  remote: z.string().min(1),
  expose: z.string().min(1),
  namedExport: z.string().min(1),
});

const profileConfigSchema = z.object({
  sections: z.array(profileSectionSchema).optional(),
});

export type ProfileSection = z.infer<typeof profileSectionSchema>;

export type ProfileConfig = {
  sections: ProfileSection[];
};

export function readProfileConfig(runtimeConfig: RouterContext["runtimeConfig"]): ProfileConfig {
  const variables = runtimeConfig?.auth?.variables as unknown;
  const profile =
    typeof variables === "object" && variables !== null
      ? (variables as Record<string, unknown>).profile
      : undefined;
  const parsed = profileConfigSchema.safeParse(profile);
  return parsed.success ? { sections: parsed.data.sections ?? [] } : { sections: [] };
}
