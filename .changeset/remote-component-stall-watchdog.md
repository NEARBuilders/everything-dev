---
"everything-dev": minor
---

Remote-component loads (`everything-dev/ui/remote`) gain a stall watchdog: a client `loadRemote` that makes no progress within 8s is retried (up to 3 attempts) with named `console.warn`/`console.error` signals, and a permanently stalled boundary holds its server-rendered markup instead of failing silently. Before, a stalled `@/ui` component load left the boundary's SSR content visible but unclaimed — interactive controls inside it (e.g. the docs search input) were dead with no signal at all, which is what wedged the deploy train's docs-search regression under CI runner starvation. Real (non-stall) load failures keep failing fast as before.
