---
"every-plugin": patch
---

Dev watch builds run development mode: the rspack CLI presets `mode=production` before the generated config's env-following default can fire, so every dev-stack rebuild paid minification. The watch spawn now passes `--mode development` explicitly; the no-watch path (`BOS_NO_WATCH=1`, regression/CI) and the deploy train (`every-plugin build`) keep production output. Closes #1077.
