---
"everything-dev": minor
"every-plugin": patch
---

The custody deploy loop runs from the browser (#1251, plan 080's deploy leg): the deploys console gains a custody section — register the OutLayer wallet, see the machine identity with a live balance line, fund through the handoff link with the exact gas cost visible, map a domain under the custody account, and deploy a serving stage, gated on the balance. Under it: the auth plugin exposes the existing balance probe as `POST /custody/balance` (`registered`/`ok`/`message`/`fundUrl`), the session context carries the user's custody accounts (`near.custodyAccounts`) so the namespace guard and the node ownership checks admit the custody identity alongside linked NEAR accounts, `everything-dev/auth/custody` exports the probe for the plugin, and the auth client gains a typed `custody.balance` action. The CLI custody path is unchanged. Also fixes the plugin ui build composition: development-condition source builds now resolve `.js`-specified imports to their TS sources (`extensionAlias`), so `pnpm run build` is green again for plugin uis importing `better-near-auth/react`.
