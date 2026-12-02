---
name: i18n
description: The i18n seam — app-owned lingui catalogs, the AppI18nProvider mount in __root, the language selector affordance, and the `bos capability add i18n` recipe that verifies/scaffolds all of it. Use when translating UI surfaces, adding locales or message ids, fixing RUNTIME-012 / @lingui share-scope failures, or onboarding i18n on a child runtime.
metadata:
  sources: "ui/src/i18n/catalogs.ts,ui/src/i18n/runtime.tsx,ui/src/i18n/catalogs.test.ts,ui/src/routes/__root.tsx,ui/src/components/layout/language-selector.tsx,packages/everything-dev/src/services/scaffold/upgrade-audit/checks/i18n-seam.ts,packages/everything-dev/src/services/scaffold/upgrade-audit/steps/migrate-i18n-seam.ts,packages/everything-dev/src/services/capability-recipes.ts,packages/everything-dev/src/ui/i18n.tsx"
---

# i18n: the seam, the catalogs, the selector

i18n is a **ui primitive, not a plugin**. There is no `i18n` plugin to compose —
the capability lives in the app's own UI surface, which is exactly why it has a
recipe instead of a plugin add.

## The seam (why it exists)

The host's auth plugin consumes shared `@lingui/*` with `import: false` — only the
app's own UI can put `@lingui/*` into the Module Federation share scope. A core UI
that never imports `everything-dev/ui/i18n` ships no share-scope entries and boot
dies at SSR composition with **RUNTIME-012** ("The getter for the shared module is
not a function … shareKey @lingui/core"). The seam is:

1. `ui/src/i18n/catalogs.ts` — app-owned locale config (`APP_LOCALES`,
   `DEFAULT_APP_LOCALE`, `APP_LOCALE_COOKIE`) + message catalogs.
2. `ui/src/i18n/runtime.tsx` — `createLocaleRuntime` → `AppI18nProvider`,
   `useAppLocale`, `useAppTranslation`.
3. `ui/src/routes/__root.tsx` — mounts `<AppI18nProvider>` around the app shell.

## Catalogs are TypeScript maps, not `.po` files

This is the deliberate shape at the tip: messages are hand-maintained TS maps
compiled per render through `compileMessageOrThrow` — no `@lingui/cli`, no
`lingui extract` pipeline.

```ts
const englishAppMessages = {
  "nav.signIn": "Sign in",
  "explore.results.many": "{count} communities",
} as const;

export type AppMessageId = keyof typeof englishAppMessages;
```

Write ids as `area.area.detail` (`nav.signIn`, `footer.language`), interpolate with
lingui argument syntax `{count}`, and add the id to every locale's map. The
completeness gate is a vitest suite:

```bash
pnpm --filter ui test src/i18n/catalogs.test.ts
```

It asserts every locale provides every English id and that interpolation compiles —
this is the "extraction command" of this model: it fails when a translation is
missing or a message no longer compiles. `useAppTranslation` is typed to
`AppMessageId`, so a missing id fails typecheck at the call site too.

To translate a surface: add ids to the English map, use `t("id")` in the component,
then fill the id in each locale map in `catalogs.ts` (`translatedMessages`). The
selector, the footer labels, and the cookie persisting the choice all already
exist — see `ui/src/components/layout/language-selector.tsx` and
`useAppLocale().selectLocale`.

## The command

```bash
bos capability add i18n          # --json for machine output
```

The recipe (ADR 0058) runs the seam maintenance step idempotently:

1. Reads the seam (`readI18nSeam`): wired / unmounted / missing / absent-root.
2. Wired → reports and moves on. Otherwise scaffolds `ui/src/i18n/`
   (minimal catalogs + runtime) and mounts `AppI18nProvider` in `__root`.
   A composition-fatal seam left in place fails the recipe with the blocker lines
   instead of booting into RUNTIME-012 later.
3. Checks the language-selector affordance in the authored chrome; scaffolds
   `ui/src/components/layout/language-selector.tsx` and mounts it in `_public.tsx`
   only when missing.
4. Prints the catalog check command above.

Machine line: `capability.added kind=i18n affordance=present|scaffolded mounts=none secrets=none skill=everything-dev#i18n`.

Only authored surface is written (`ui/src/i18n/*`, `ui/src/routes/__root.tsx`,
`ui/src/routes/_public.tsx`) — framework-owned files are never touched.

## The tasks you will actually be given

**"Add a locale."** Add the code to `APP_LOCALES` in `catalogs.ts`, a label to
`APP_LOCALE_LABELS`, and a map in `translatedMessages`; the selector picks it up
from `APP_LOCALES`. Run the catalog check.

**"Translate the settings page."** Add ids to the English map, use `t()` at the
call sites, fill every locale map, run the catalog check.

**"RUNTIME-012 at boot."** The seam is broken in the composing ui — run the recipe,
or the underlying step directly (`migrateI18nSeam`), then re-check that `__root`
imports `@/i18n/runtime`.

## What comes back when it fails

| word | do |
|---|---|
| `seam is composition-fatal` | the recipe's blocker lines name the file — wire the runtime or mount the provider before booting |
| `catalogs drift from app.ts's appLocale` | align `APP_LOCALES`/`DEFAULT_APP_LOCALE`/`APP_LOCALE_COOKIE` between `catalogs.ts` and the `appLocale` bootstrap export |
| a locale renders English | its map is missing the id — the catalog check names it |
