export const FRAMEWORK_HOME = "everything-project/everything-dev";

export function resolveFrameworkHome(record?: string): string {
  return record ?? FRAMEWORK_HOME;
}

export function frameworkRepoUrl(home: string = FRAMEWORK_HOME): string {
  return `https://github.com/${home}`;
}

export function frameworkIssueUrl(home: string = FRAMEWORK_HOME): string {
  return `${frameworkRepoUrl(home)}/issues`;
}

export function frameworkImageRef(home: string = FRAMEWORK_HOME): string {
  return `ghcr.io/${home.toLowerCase()}`;
}

export function frameworkHomeFromEnv(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  const value = env.GITHUB_REPOSITORY;
  if (!value) return undefined;
  const normalized = value.toLowerCase();
  return /^[a-z0-9][a-z0-9-]*\/[a-z0-9._-]+$/.test(normalized) ? normalized : undefined;
}
