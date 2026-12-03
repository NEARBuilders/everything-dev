---
"everything-dev": minor
---

The registry primitive's `list` gains an explicit `network` option for ref-less listings, and discovery drops the runtime ref it used to pass — the ref made the FastKV list URL two-segment, which FastKV treats as a signer filter, so the public directory was blind to every app it did not publish itself. Discovery now lists the namespace-wide one-segment form on the configured namespace's network; the two-segment form stays available (and pinned by tests) for explicit signer-filtered listing.
