# Plan 069: Promote ADR 0059 and publish the HostSurface/capability contracts

> **Executor instructions**: Follow this plan step by step. This is a documentation/adoption plan, not a source-code implementation. Do not begin the HostSurface or capability spikes until this plan lands. If a verification command fails twice after a reasonable fix, stop and report.
>
> **Drift check (run first)**: `git diff --stat 833afb3d..HEAD -- docs/adr docs/book packages/everything-dev/skills/ui-integration docs/plans/073-host-surface-and-runtime-product-map.md`
> Compare changed files with the excerpts below before proceeding.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW
- **Depends on**: [073](./073-host-surface-and-runtime-product-map.md) design acceptance
- **Category**: docs
- **Planned at**: commit `833afb3d`, 2026-11-29
- **Issue**: https://github.com/NEARBuilders/everything-dev/issues/555

## Why this matters

Plan 073 defines the architecture but does not yet occupy the repository's decision surfaces. Until ADR 0059 exists, ADR 0010 still claims an unbuilt generic design-system kit, the composition chapter does not describe source-owned components plus root capability exports, and the UI-integration skill teaches retired route/shell conventions. Agents and contributors could implement the rejected `staticData.appShell`/workspace-mode model.

## Current state

- [Plan 073](./073-host-surface-and-runtime-product-map.md) contains the complete ADR 0059 draft under “Proposed ADR 0059”.
- `docs/adr/0058-capability-onboarding.md` is the highest existing ADR; **0059 is the next free number**.
- [ADR 0057](../../docs/adr/0057-plugin-composition-policy.md) and [ADR 0058](../../docs/adr/0058-capability-onboarding.md) are accepted. They govern plugin inheritance and add/remove onboarding; this record governs the persistent UI surface and runtime capability/component exports, and complements rather than amends them.
- [ADR 0010](../../docs/adr/0010-composition-contracts-kit-and-precedence.md) currently ends with an amendment saying the design-system kit, `remoteComponent`, and `bos routes` are decided but not implemented.
- [Book 04 · Composition](../../docs/book/04-composition.md) currently says the sidebar is route-aware through `staticData.nav`; it does not describe `HostSurface`, root capability exports, or source-owned generic components.
- [Book 11 · Tenancy and direction](../../docs/book/11-tenancy-and-direction.md) records hosting and platform direction but not the runtime product map.
- [`ui-integration/SKILL.md`](../../packages/everything-dev/skills/ui-integration/SKILL.md) still teaches `_layout` route trees, manual `NAV_ITEMS`, and `lucide-react`; the current mounts are `_public`, `_authenticated`, and `_admin`, nav is composed through `staticData.nav`, and icons use Phosphor.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Documentation links | `pnpm run docs:check` | passes |
| Markdown/formatting lint | `pnpm run lint` | exits 0 |
| Typecheck | `pnpm run typecheck` | exits 0 |
| Status | `git status --short` | only in-scope documentation files |

## Scope

**In scope**:

- Create `docs/adr/0059-host-surface-and-federated-capabilities.md`.
- Update `docs/adr/README.md`.
- Append a dated amendment to `docs/adr/0010-composition-contracts-kit-and-precedence.md`.
- Update `docs/book/04-composition.md` and `docs/book/11-tenancy-and-direction.md`.
- Correct the routing, sidebar, and MF sections of `packages/everything-dev/skills/ui-integration/SKILL.md`.
- Update the status row for [Plan 073](./073-host-surface-and-runtime-product-map.md) and this plan in `docs/plans/README.md`.

**Out of scope**:

- All source, build, dependency, route, and test changes.
- #684, #346, #685, and #595.
- Implementation of `RuntimeControl`, `@/ui`, capability manifests, or `ui/components`.
- Publishing or closing the GitHub issue; issue updates are optional and may be done by a human.

## Git workflow

- Branch: `docs/adr-0059-host-surface`
- Commit style: conventional commits, for example `docs(adr): accept HostSurface and root capability contracts`
- Do not push unless the operator instructed it.

## Steps

### Step 1: Create ADR 0059

Create `docs/adr/0059-host-surface-and-federated-capabilities.md` with:

```md
# 0059 — A persistent HostSurface, root capability exports, and source-owned components

Date: 2026-11-29
Status: Accepted
Amends: ADR 0010
Supersedes: the root-shell/workspace-mode proposal in issue #555
```

Use the “Proposed ADR 0059” section of [Plan 073](./073-host-surface-and-runtime-product-map.md) as the body, with these editorial changes:

1. Remove the “Draft only” blockquote and executor language.
2. Keep the decisions in this order: HostSurface, minimal canvas, RuntimeControl, root capability exports/source-owned components, CSS contract, discovery/management projections.
3. Keep the rejected alternatives, including the explicit rejection of `everything-dev/ui/kit`.
4. Add a “Consequences” section saying `staticData.appShell`, persistent workspace mode, path-based shell classification, and route-ID shell matching are rejected.
5. Preserve the “provider selection through `bos.app.ts`” rule: omitting `ui` inherits the active parent provider; declaring `ui: UI({ path: "ui" })` replaces it; the replacement must satisfy required capability exports.

**Verify**: `grep -n "^# 0059" docs/adr/0059-host-surface-and-federated-capabilities.md` returns the title; `grep -n "Status: Accepted" docs/adr/0059-host-surface-and-federated-capabilities.md` returns the status.

### Step 2: Add the ADR index row

In `docs/adr/README.md`, append after 0056:

```md
| [0059](./0059-host-surface-and-federated-capabilities.md) | A persistent HostSurface, root capability exports, and source-owned components | Accepted |
```

Do not renumber anything. 0037 remains Sonner; #555’s proposed ADR number is historical only.

**Verify**: `grep -n "0059" docs/adr/README.md` returns the new row.

### Step 3: Amend ADR 0010

Append this dated section to `docs/adr/0010-composition-contracts-kit-and-precedence.md`:

```md
## Amendment (2026-11-29): narrow the generic kit to root capability exports

ADR [0059](./0059-host-surface-and-federated-capabilities.md) replaces the broad
design-system-kit direction for generic UI. Button, Input, Dialog, Card, and similar
components remain source-owned by each app/plugin by default; they follow the shared
token, accessibility, and behavior contract rather than a mandatory runtime singleton.
No generic `everything-dev/ui/kit` namespace is introduced.

Module Federation remains the mechanism for platform capabilities that must remain
coherent at runtime: the active HostSurface, RuntimeControl, navigation, auth, i18n,
and a coarse optional `ui/components` export. The core `ui` root is the provider.
Consumers use generated typed facades; a core UI override must satisfy the required
capability contract and is checked by composition/tooling. `remoteComponent` and the
typed capability catalog remain implementation prerequisites, while `bos routes`
remains a separate unbuilt decision.
```

Update ADR 0010's earlier decision text only by adding a short inline pointer to the amendment where it says the kit is an MF share; do not rewrite the historical record.

**Verify**: `grep -n "narrow the generic kit" docs/adr/0010-composition-contracts-kit-and-precedence.md` returns the amendment.

### Step 4: Update the composition book

In `docs/book/04-composition.md`:

1. After “Mounts are gates”, add a short section titled **HostSurface and platform capabilities**:
   - One persistent `HostSurface` renders the document-level system surface and `RuntimeControl`.
   - Mounts remain gates; they do not choose global chrome.
   - Public pages use normal document flow; fixed-height layouts are local opt-ins.
   - Root MF capability exports are coarse: runtime control, navigation, auth, i18n, and optional `ui/components`.
   - Generic components are source-owned and follow the token/accessibility contract.
   - `bos.app.ts`’s `ui` slot selects the provider; omit it to inherit, declare a local UI to replace it.
2. Replace or qualify any wording that implies a mandatory shared design-system kit.
3. Cite ADR 0059.

Keep the existing shared-singleton and typed-client sections.

**Verify**: `grep -n "ADR 0059" docs/book/04-composition.md` returns at least one reference.

### Step 5: Update the tenancy/direction book

In `docs/book/11-tenancy-and-direction.md`, add a concise subsection titled **Runtime product map**:

- The platform site should make Discover → Inspect → Extend → Build → Deploy → Manage observable.
- Apps/plugins are browsed from registry records, manifests, deploy history, version manifests, and the runtime map.
- The action vocabulary is **Use** (compose remotely), **Extend** (child runtime through `extends`), and **Customize** (import pinned source through `bos import`).
- The first operations surface remains deployment history/rollback; fleet hosting waits on real adapters/reconciler state.
- Cite ADR 0059 and ADR 0035; do not present unbuilt marketplace/dashboard work as shipped.

**Verify**: `grep -n "Runtime product map" docs/book/11-tenancy-and-direction.md` returns the section.

### Step 6: Correct the UI-integration skill

Replace only the stale sections in `packages/everything-dev/skills/ui-integration/SKILL.md`:

1. Replace the `_layout` route tree with the actual shape:
   - `__root.tsx` is the document/root boundary.
   - `_public.tsx`, `_authenticated.tsx`, and `_admin.tsx` are mount layouts/gates.
   - Nested `_dashboard` layouts may add local layout, not global chrome.
2. Replace manual sidebar instructions with `staticData.nav` examples and state that the navigation manifest is composed.
3. Replace `lucide-react` guidance with the current Phosphor icon convention.
4. Add a short capability section:
   - Source-owned generic components live in app/plugin UI and use semantic tokens plus `data-slot`/state styling.
   - Root-exported capabilities and optional `ui/components` are consumed through generated typed facades, not manual `loadRemote`.
   - `bos.app.ts`’s `ui` slot selects the active provider.
5. Keep the API-client, SSR, query-options, and generated-stub guidance unchanged.

**Verify**: `grep -n "_layout" packages/everything-dev/skills/ui-integration/SKILL.md` returns no stale tree examples; `grep -n "lucide-react" packages/everything-dev/skills/ui-integration/SKILL.md` returns no matches.

### Step 7: Update the plan index

In `docs/plans/README.md`, set Plan 073 to `IN PROGRESS (ADR promotion)` and add this plan as `IN PROGRESS` or `TODO` according to its actual execution state. Keep status vocabulary exactly one of `TODO`, `IN PROGRESS`, `BLOCKED`, or `DEFERRED`.

**Verify**: `grep -n "073-host-surface" docs/plans/README.md` and `grep -n "069-promote-adr" docs/plans/README.md` both return rows.

### Step 8: Verify documentation

Run:

```sh
pnpm run docs:check
pnpm run lint
pnpm run typecheck
git diff --check
```

Expected: all pass. `grep -R "everything-dev/ui/kit" docs packages` returns no prescriptive recommendation to create that namespace.

## Test plan

Documentation-only. No source tests are added. Existing `pnpm run lint`, `pnpm run typecheck`, and `pnpm run docs:check` must remain green.

## Done criteria

- [ ] `docs/adr/0059-host-surface-and-federated-capabilities.md` exists with `Status: Accepted`.
- [ ] The ADR index contains 0059.
- [ ] ADR 0010 has the dated narrowing amendment.
- [ ] Book 04 describes HostSurface, capability exports, and source-owned components.
- [ ] Book 11 describes the runtime product map and Use/Extend/Customize vocabulary.
- [ ] The UI-integration skill no longer teaches `_layout`, manual `NAV_ITEMS`, or `lucide-react`.
- [ ] No source or dependency files changed.
- [ ] `pnpm run docs:check`, `pnpm run lint`, `pnpm run typecheck`, and `git diff --check` pass.

## STOP conditions

- Another ADR took 0059 before execution.
- Plan 073 changed so that its ADR draft no longer matches this promotion.
- The executor finds that `remoteComponent` or `ui/components` already exists in shipped source in a conflicting shape.
- A documentation gate cannot pass without source changes.
- The operator asks to rewrite ADR 0010's historical decision text rather than amend it.

## Maintenance notes

- Future ADR changes to ADR 0059 must check book chapters and this skill.
- Keep the capability list coarse; every new export needs a runtime-coherence reason.
- Do not use the ADR to smuggle in a generic kit; route that decision through a new ADR with spike evidence.
