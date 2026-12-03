---
"everything-dev": patch
---

The pid registry's writer flock degrades to an unlocked write with a warning on platforms where `fs-native-extensions` cannot load (the npm tarball ships no linux-x64-musl prebuild — alpine containers and musl distros crashed every `bos dev`/`bos start` boot at the first registry write with `ADDON_NOT_FOUND`). Platforms where the addon loads (macOS, glibc Linux) keep the kernel flock unchanged.
