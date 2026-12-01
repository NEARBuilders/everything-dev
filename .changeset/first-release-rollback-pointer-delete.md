---
"everything-dev": patch
---

fix(deploy): a first-release smoke rollback no longer leaves the platform pointer pointing at a release whose deploy failed. When no snapshot precedes the failed release, the rollback republishes it stamped `rolledBackFrom` (defeating the identical-config skip) and deletes `manifest.json` in the same atomic write via the FastKV null tombstone; the deploy audit entry records `firstReleaseRollback`. `bos rollback`/`bos promote` stay restore-only.
