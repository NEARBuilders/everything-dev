# 0057 — Capability onboarding: compose by command, recipes for the common surfaces

Date: 2026-11-29
Status: accepted
Depends on: [0056](./0056-plugin-composition-policy.md) (declare-to-get makes an excellent add path a requirement, not a nicety)

## Context

Under declare-to-get (ADR 0056), a runtime's capabilities exist only if declared —
which makes the *add* path the product. Today adding a capability means hand-writing
a plugin entry whose shape mirrors the parent's (path, ui, variables, secrets), then
regenerating types, then figuring out the UI affordances and required secrets
yourself. `bos plugin add --source …` exists but demands an explicit source (it
cannot resolve "the parent's docs" from the extends chain), and i18n — a ui
primitive, not a plugin — has no onboarding path at all. Agents get none of it:
no non-interactive guarantees, no deterministic output, no intent skill.

## Decision

**Compose by command; capabilities are recipes; everything is agent-drivable.**

1. **`bos plugin add <key>` resolves from the extends chain.** With no `--source`,
   the key resolves against the resolved parent config — `bos plugin add docs`
   writes the parent's entry (production ref preserved, development fields per the
   override rules every plugin already has). Explicit `--source` still wins for
   third-party plugins. `bos plugin remove <key>` writes the `null` omit (core) or
   deletes the declaration (non-core). Both regenerate types and print the
   composition delta: what now composes, what secrets it declares, which mounts it
   claims.

2. **Capability recipes wrap the commands for the surfaces that need more than
   composition.** A recipe = plugin compose + minimal authored-surface affordance +
   secrets/env printout + the intent skill to read next:
   - **auth** — composes the plugin, mounts `/login`, scaffolds a sign-in
     affordance into the child's public chrome (a snippet, never a framework-owned
     edit), prints `AUTH_DATABASE_URL` and social-provider variables.
   - **i18n** — not a plugin: scaffolds `ui/src/i18n/` (lingui catalogs + provider
     wiring, already mounted by `__root`), adds the language-selector affordance,
     prints the extraction command. `bos add i18n` / `bos capability add i18n` —
     command shape settled at implementation.
   - **docs** — composes the plugin; prints the content-source reminder (ADR 0053:
     content truth is the repo owning the plugin workspace; ADR 0054's collections
     `sources` primitive is the ticketed path to repository-scoped content).

3. **Agent ergonomics are requirements.** Recipes run non-interactively by
   default (flags for every choice), print machine-parsable deltas, and ship
   intent skills (`everything-dev#capability-auth`, `#capability-i18n`) so an
   agent discovers them by the same TanStack Intent mechanism as everything else.

## Consequences

- `pluginAdd` gains extends-chain resolution and the delta printer;
  `pluginRemove` writes the app-level `auth: null` omit or deletes a declared
  entry (ADR 0056's removal semantics).
- The recipes live in the CLI (`packages/everything-dev`), write only authored
  surface, and never edit framework-owned files.
- The spawn-app loop gains its natural complement: spawn strips to the idea,
  recipes add back exactly what the idea needs — both directions are commands.
- Non-goal: a generic marketplace/registry flow (the registry plugin's own
  roadmap covers discovery; these commands compose *known* plugins).
