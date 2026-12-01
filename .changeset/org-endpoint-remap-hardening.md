---
"everything-dev": patch
---

Harden the organization endpoint remap plugin (`orgEndpointRemapPlugin`): a remapped POST whose body cannot be parsed into an args object (invalid JSON, non-object, `null`) now fails loud with a clear error instead of silently forwarding a body-less POST to a GET-only route; folding into the query accepts only `string | number | boolean` arguments — anything else errors instead of being mangled by `String()` (`[object Object]`, `1,2`); and a relative URL (client minted without a `hostUrl`) is skipped instead of crashing on `new URL()`. `organizationMembersQueryKey` is reshaped to the standard `["organization-members"]` tuple form, and the `api-and-auth` skill mentions `organizationMembersQueryOptions`.
