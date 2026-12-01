---
"better-near-auth": patch
---

Harden the passkey-wallet proof path. `decodeCborItem` throws `CBOR: truncated payload` on out-of-bounds reads instead of silently misdecoding past-the-end bytes as major-0/value-0 (`#1147`). The COSE algorithm→curve mapping now lives in one place — `coseCurve` (with `COSE_ALG_ES256`/`COSE_ALG_EDDSA`) exported from `better-near-auth/passkey` next to `parseCosePublicKey`, which uses the named constants; the browser client imports it and keeps zero crypto constants (`#1145`). `timeoutSecs` is now a required parameter on the private wallet-state/state-init serializers — only the public `derivePasskeyAccountId` keeps the 3600s default — and `verifyPasskeyNep413Signature` states its derivation defaults explicitly, because the timeout is baked into the state-init hash: deriving with any value other than the one the wallet was created with yields a different `0s…` account (`#1146`).
