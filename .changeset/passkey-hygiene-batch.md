---
"better-near-auth": minor
---

Passkey hygiene batch (#1039): the wallet proof now derives its curve from the WebAuthn assertion's COSE algorithm (`publicKeyAlgorithm`) instead of a signature-length heuristic, and throws a named error when the assertion carries no algorithm; a failed credential-id listing only falls back to the browser's resident-key prompt for typed `BetterFetchError`s (unexpected errors rethrow); `derivePasskeyAccountId` accepts an optional `timeoutSecs` so apps can configure the serialized wallet-state timeout instead of the hardcoded 3600 default; the factory-address registry is typed exhaustively per network; and the inline CBOR reader is isolated behind a typed decoder module (`cbor.ts`).
