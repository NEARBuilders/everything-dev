---
"everything-dev": minor
---

Delete the workspace-orchestrator seam: the `BOS_WORKSPACE_CHILD` env gate, the `workspace-parent`/`workspace-child` roles, and the reserved `bos dev --workspaces` surface are gone — never had a caller or an owner; operator decision recorded in #352. `role` is dropped from the pid-registry entry shape and the `bos ps` contract (`ProcessRoleSchema`/`ProcessRole` removed); reads stay tolerant of old registry files that still carry a `role` field.
