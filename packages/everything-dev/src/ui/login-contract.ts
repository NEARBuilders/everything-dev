/**
 * KEEP: The login surface contract: the auth plugin ui renders the login route,
 * and the framework's guards plus any app surface that links to it use
 * these constants — neither side drifts from the other (ADR 0018).
 */

export const LOGIN_PATH = "/login";

/** KEEP: The login route's return-path search param (`?redirect=<where to come back to>`). */
export const LOGIN_REDIRECT_PARAM = "redirect";

/** KEEP: The login page's hash convention for showing the banned state (`/login#banned`). */
export const LOGIN_BANNED_HASH = "banned";

/** KEEP: The login URL with encoded return-path search params. Guards and other
 * framework surfaces build hrefs (not typed `to`): policy must fire in every
 * tree shape, including the core-only fallback where the login route is absent. */
export function loginHref(search?: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search ?? {})) {
    if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  return `${LOGIN_PATH}${query ? `?${query}` : ""}`;
}
