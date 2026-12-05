---
"everything-dev": patch
---

The host surface's customize menu and intro invitation link `/customize` with plain anchors instead of typed TanStack Links, so the framework UI no longer type-depends on child-optional routes (a parent that excludes `/customize` no longer breaks consumers' typechecks). Styling and `data-testid` attributes are unchanged.
