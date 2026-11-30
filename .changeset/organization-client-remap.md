---
"everything-dev": minor
---

The framework auth client remaps the better-auth organization endpoints the auth plugin disabled server-side, so stock client calls keep working on rc.22+ children: `authClient.organization.listMembers(...)` now routes to the permission-filtered plugin route (`GET /v1/auth/members`, member emails filtered by the org's email:read permission instead of a bare 403), and `authClient.organization.listOrganizations(...)` routes to `GET /v1/auth/organizations`. Direct-argument calls (POST bodies) are folded into the GET query. Also ships `organizationMembersQueryOptions(authClient, organizationId)` — a TanStack Query factory beside `sessionQueryOptions` — so children don't hand-roll the call. Fixes the silent member-role loss (#632) that turned owner-gated child UIs into "Community not found" from rc.22 through rc.24.
