---
"everything-dev": minor
---

Forced-remote sources resolve production URLs from the published config

`bos dev --ui remote`, `--api remote`, `--host remote`, and `--remote-plugins` now read absent production URLs from the runtime's own published config (`bos://<account>/<domain>`) before giving up — the same pipeline state a pinned child inherits frozen through its release composition, read live from the pointer the authored config itself declares. Authored fields still win; unforced boots never touch the registry.

Two behavior changes fall out of the same seam:

- A forced-remote source with no production URL anywhere (authored or published) now fails loud at resolution with the consulted ref named, instead of silently dropping the plugin or building an empty-URL remote that dies later in artifact generation with a relative-URL `TypeError`.
- The nightly backcompat plane consumes the root runtime's published UI, API, and template bundles from source — the mode works again (it has been red since it shipped) and the registry sentinel runs from source via the development condition instead of failing on a never-built dist.
