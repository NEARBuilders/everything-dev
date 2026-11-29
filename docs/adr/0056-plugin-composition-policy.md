# 0056 — Plugin composition policy: core inheritance, declared usage, surgical omission

Date: 2026-11-29
Status: accepted
Decided in the spawn-loop session (plan [068](../plans/068-spawn-app-loop.md), friction ledger rows 2/4); consumer receipt: `apps/ejlbraem.com` composes `ui, auth, ai, docs` — a link tree serving the parent's sign-in, AI chat, and documentation.

## Context

`extends` is child-wins deep-merge over the whole authored config. Plugins have no
taxonomy: a child that omits the `plugins` section inherits the parent's entire set.
The merge has an all-or-nothing escape — declaring any `plugins` map replaces the
merged map with the child's cleaned declaration (verified empirically against
`mergeBosConfigWithExtends`: `plugins: { docs: null }` resolves to `{}`), so the
intuitive per-plugin omit nukes every inherited plugin, and partial inheritance
means hand-copying every wanted entry.

The consumer receipt: a personal link tree automatically composed the parent's auth
UI, AI chat, and docs plugin — and the docs plugin serves the *parent's* baked
content on the child's domain. Every new parent plugin leaks into every child by
default; every child pays for what it never asked for.

Industry precedents converge: every mature inherit-all system grew explicit removal
directives (Compose `!reset`/`!override` — with a bug trail exactly at `extends`
chain depth, which is our shape; Kustomize `$patch: delete`; ESLint per-key
`"off"`), and the strongest platform pattern is Maven's — **inherit availability,
declare usage**. WordPress-style inherit-everything is the pattern that ages worst.

## Decision

**Three rules, one taxonomy that already exists, enforced at resolution.**

1. **Placement is the taxonomy.** The authored config already distinguishes the
   two classes structurally:
   - **App composition** — entries beside `host`/`ui`/`api` (`auth` is the only
     plugin there today). Platform capabilities every runtime plausibly wants;
     they flow to children through the ordinary app-section inheritance, exactly
     as `app.ui` and `app.api` do.
   - **Declared composition** — the `plugins` map (`registry`, `template`,
     `proposals`, `votes`, `ai`, `docs`, `agent-connect`). These compose **only
     when a runtime declares them**: the declaring runtime's `plugins` map is its
     composition, and `extends` never contributes plugin entries across the map.
     No marker flag — the parent's `core: true` idea is dropped; where an entry
     lives *is* the taxonomy.

2. **Surgical omission at any depth.** `auth: null` in a child omits the app-level
   plugin — the explicit escape hatch; `null` in a `plugins` map omits a declared
   entry. Chain order never resurrects an omitted key; chain order never
   resurrects a non-declared plugin either (declared maps are complete).

3. **Authored configs are explicit; the resolved config is the truth.** `bos init`
   writes the child's declared `plugins` map per starter level (simple: empty —
   a pure static shell; advanced: the parent's starter set copied explicitly), so
   every spawn's composition is reviewable in `bos.app.ts` before first boot. The
   runtime map and resolved config remain the inspection surface ("what am I
   composing"), and spawn output prints the composition.

### Migration (no silent composition shifts)

Existing children declare no `plugins` map — under rule 1 their inherited parent
plugins would shed on next boot. That is a behavior change for configs that never
opted in, so `bos upgrade` writes each existing child's **pre-policy resolved
plugin map** into its authored config (preserving today's composition exactly),
one time, with a printed notice. New spawns get the declared map from init. After
migration, a child slims down by deleting lines.

### Docs content (the "getting the docs" half)

`docs` stops flowing by default (it is non-core content serving the parent's
markdown). The follow-up feature — repository-scoped content per ADR 0054's
collections `sources` primitive, so a child that *declares* docs compiles its own
repository's markdown — is ticketed separately; until it lands, declaring docs
means composing the plugin whose content plane follows ADR 0053 (own the plugin
workspace override).

## Consequences

- `merge.ts` gains the taxonomy-aware rule + null-removal semantics, with the
  chain tests the Compose bug trail warns us about (omit in grandparent,
  re-declare in parent, null past a re-declaration).
- `PluginAdd`/`PluginRemove` become the blessed authoring surface (ADR 0057):
  agents and humans compose by command, not by hand-copying entries.
- The default app gets smaller by default; the parent's product surfaces reach
  children only by declaration — and the everything.dev runtime itself keeps
  composing all of them (it is the parent; its config declares what it wants).
- Children composing `auth` still answer its declared secrets; nothing about
  auth's contract changes.
- Non-goals: per-plugin config templating between parent and child (entries stay
  copy/extends-shaped), and UI-affordance auto-wiring beyond the capability
  recipes (ADR 0057).
