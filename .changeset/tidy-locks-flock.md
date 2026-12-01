---
"everything-dev": patch
---

The PGlite cross-process data-dir lock is now a kernel flock (via fd-lock) instead of the hand-rolled create/pid-check/rename-steal protocol: a second opener still fails loud with the holder's identity, a dead holder's lock is released by the OS so the dir is immediately re-takable, and the steal window that could double-hold a dir (found by the formal model, issue #1180) is gone. The lock file is now a permanent rendezvous inode and is no longer removed on release. Holder records remain for the refusal message only.
