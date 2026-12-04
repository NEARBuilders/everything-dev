# better-near-auth

## 2.0.0-rc.10

### Minor Changes

- aa01654: Export `getImageUrl` from the package root so integrations resolve a NEAR social-profile image (url or ipfs_cid) to a served URL without re-implementing the ipfs gateway fallback.
- aa14f75: Passkey hygiene batch (#1039): the wallet proof now derives its curve from the WebAuthn assertion's COSE algorithm (`publicKeyAlgorithm`) instead of a signature-length heuristic, and throws a named error when the assertion carries no algorithm; a failed credential-id listing only falls back to the browser's resident-key prompt for typed `BetterFetchError`s (unexpected errors rethrow); `derivePasskeyAccountId` accepts an optional `timeoutSecs` so apps can configure the serialized wallet-state timeout instead of the hardcoded 3600 default; the factory-address registry is typed exhaustively per network; and the inline CBOR reader is isolated behind a typed decoder module (`cbor.ts`).

### Patch Changes

- 7fd8b7e: Harden the passkey-wallet proof path. `decodeCborItem` throws `CBOR: truncated payload` on out-of-bounds reads instead of silently misdecoding past-the-end bytes as major-0/value-0 (`#1147`). The COSE algorithm→curve mapping now lives in one place — `coseCurve` (with `COSE_ALG_ES256`/`COSE_ALG_EDDSA`) exported from `better-near-auth/passkey` next to `parseCosePublicKey`, which uses the named constants; the browser client imports it and keeps zero crypto constants (`#1145`). `timeoutSecs` is now a required parameter on the private wallet-state/state-init serializers — only the public `derivePasskeyAccountId` keeps the 3600s default — and `verifyPasskeyNep413Signature` states its derivation defaults explicitly, because the timeout is baked into the state-init hash: deriving with any value other than the one the wallet was created with yields a different `0s…` account (`#1146`).
- e4c2362: Repository moved to everything-project/everything-dev: the publishable packages' repository/bugs/homepage metadata, the scaffolded child surface (issue links, AGENTS copy, consumer workflow `uses:` refs), and the platform image namespace default now point at the new location.

## 2.0.0-rc.9

### Patch Changes

- d4954a5: Re-pin the Passkey Wallet executor to NEAR-DevHub/near-connect-passkey@798e9e51 and bump the manifest version to 1.0.3 (#901). Trezu rotated the helper key the old executor signed with (pinned at 4974f121 since #621), so every Passkey Wallet submit failed; the new build relays through the helper.trezu.near sponsor contract, signs delegate actions offline with a throwaway key, and upgrades to near-api-ts 0.12. The version bump makes near-connect drop its cached executor; wallet addresses do not change.

## 2.0.0-rc.8

### Minor Changes

- b4f2821: Fix deterministic sign-in failures caused by client/server clock skew, and make SIWN verification failures diagnosable.

  ML-DSA-65 NEP-413 verification now uses correct borsh serialization for `callback_url: Option<String>` (one discriminant byte, Some followed by [u32 len][bytes]). The previous encoding wrote the Option as a u32, so signatures from real quantum-capable wallets (Rust/borsh — e.g. Intear) failed verification with "Invalid signature" even when the key, nonce, and message all matched. Test helpers now sign with the spec encoding, and the sandbox integration test signs without callbackUrl while the request includes it, matching real wallet behavior.

  New sandbox integration tests run the full quantum flow against a local nearcore sandbox node (near-kit's `Sandbox`, nearcore 2.13.4, skipped when the binary is unavailable): quantum-signed SIWN login, session gas-key bootstrap signed by the ML-DSA parent key, sponsor funding via `/near/gas-key/fund`, a gasless write signed by the gas key on its own nonce lane, and a quantum-signed delegate relayed through `/near/relay`. Also aligns the `relayedTransaction` test schema with the production migration (`gasUsed`/`updatedAt` nullable).

  Sign-in nonces are now issued by the server (`/near/nonce`, server clock) instead of being generated from the user's device clock, so a device clock ahead of the server no longer fails login outright; the client falls back to a local nonce if the endpoint is unavailable. `accountId` on the nonce request is now optional (omit it to get a nonce before the wallet account is known). Nonce freshness validation tolerates up to 60s of future skew (previously any future timestamp was rejected), applied to both the ed25519 (via `nonceValidation: "none"` + local check) and ML-DSA-65 paths. Verify failures now return distinct error codes — `UNAUTHORIZED_NONCE_EXPIRED`, `UNAUTHORIZED_NONCE_FROM_FUTURE`, `UNAUTHORIZED_SIGNATURE_INVALID`, `UNAUTHORIZED_PUBLIC_KEY_INVALID`, `UNAUTHORIZED_ACCESS_KEY_NOT_FOUND`, `UNAUTHORIZED_NOT_FULL_ACCESS_KEY`, `VERIFY_RPC_ERROR` — instead of a single blanket "Invalid signature", and the client propagates those codes to `onError` callbacks.

### Patch Changes

- 6084c5b: SIWN verification now performs exactly one on-chain access-key query per named-account login instead of 2-3. Signature verification is local crypto; the single RPC read is the access-key residency + FullAccess check, whose result is reused by the limited-key validation and handed to custom `validateLimitedAccessKey` hooks as a new optional `accessKey` arg (the hook contract stays backward compatible). This matters because sequential RPC round trips dominate login latency on slow or rate-limited endpoints — a root-runtime measurement showed ~9.6s of pure RPC wait per login after the 2026-11-04 pin to rpc.mainnet.near.org (~3.2s per query) versus ~130ms on fastnear. Also adds a `readRpcUrl` option: on-chain reads (SIWN verification, view calls, availability checks) can point at a faster endpoint than `rpcUrl`, which keeps owning broadcasts — the fastnear incident was silent broadcast drops, not bad reads. Read clients retry faster (2 retries, 250ms backoff) so interactive logins fail fast instead of stalling on the write path's patient backoff.

## 2.0.0-rc.7

### Patch Changes

- 7363c4e: siwn verify logs the error cause chain (fixes elliotBraem/better-near-auth#91). The verify endpoint's catch logged only `error.message`; when the failure comes through Drizzle that is just the `Failed query: …` wrapper — the real database error (code, detail, constraint) lives on `error.cause` and was dropped, turning a five-minute diagnosis into an hour of archaeology (the hidden cause behind everything-dev#787's silent corruption was `duplicate key … user_email_unique`, 23505). The log line now walks the cause chain (`— cause: <message> | <code> | <detail> | <constraint> ← …`, bounded, self-referential-cause safe) via `formatErrorCauseChain` from `utils`. The client-facing `APIError` payload is unchanged.

## 2.0.0-rc.6

### Minor Changes

- e8fc814: Add `signAgentIntent` to the client surface (`better-near-auth/client`): signs a generated Agent Connect owner intent byte-for-byte with the connected wallet — `nep413` via signMessage, `nep366` via signDelegateActions, `webauthn` via the passkey authenticator — returning the wallet's output for the caller to submit. The agent-account control plane itself moved out of this package into the new `@everything-dev/agent-connect-plugin`.

## 2.0.0-rc.5

### Patch Changes

- 47d39ed: Adopt nearConnect fork.3 (`elliotBraem/near-connect#v0.12.0-fork.3`): the sandbox now bridges `webauthn.create`/`webauthn.get` for permission-declared wallets (the missing host-library prerequisite for the immutable-pinned passkey executor, PR #621), and wallet sign-out no longer wipes the sandbox storage space (the version-keyed executor cache and gas-key bootstrap material survive sign-out). The passkey wallet manifest declares the new `webauthn` permission so the bridge opens for our executor.
- b3d6bec: #340 passkey client hardening: the sandbox executor is pinned to an immutable commit SHA on NEAR-DevHub/near-connect-passkey (was the mutable `refs/heads/main` — every fetch could serve new sandbox code; the manifest bumps to `1.0.2` so cached executors are re-fetched), and every swallowed failure in the client surface now logs with cause — a failing `registerWallet` previously hid the wallet from sign-in silently.
- 38fb0a2: #337 passkey/device-link server hardening: NEP-413 sandbox proofs now verify the WebAuthn `rpIdHash` and `clientDataJSON.origin` against a configured relying party (`passkeyWalletRelyingParty` — wired from the auth plugin's rpID/origin resolution, enforcement is opt-in for other consumers), the NEP-413 payload hash throws on a wrong nonce length instead of silently signing an empty challenge, both NEP-413 nonce guards are atomic via `reserveVerificationValue` (first-writer-wins; the find-then-insert race is gone), and `linkPasskeyWalletFromCredential` filters its existing-row lookup by network with the concurrent double-link double-check covered by the new `(accountId, network)` unique gate.

## 2.0.0-rc.4

### Patch Changes

- 6d834dd: Gate the session restore behind a live session: the siwn client no longer calls the session-gated /near/list-accounts endpoint at init for anonymous visitors (every first load logged a 401); the restore runs at init only when a session exists and re-runs on the sign-in transition.

## 2.0.0-rc.3

### Minor Changes

- 2266306: Add user referrals via @marinedotsh/better-auth-referral. Every user gets a referral code; signup links (/login?ref=CODE) attribute wallet, passkey, and email signups to the referrer. New "Referrals" settings tab shows the code, invite link, stats, and referred users. Configurable through the auth variables referral block (maskReferredUserEmail, steps); better-near-auth's signIn.near now forwards fetchOptions (used for the referral header).

## 2.0.0-rc.2

### Patch Changes

- a499320: ---
  "everything-dev": minor

  ***

  ***

  ## "api": minor

  Auth server sweep (ticket #429b): the account-link policy for deploy keys moved from the oRPC handler into `ApiKeysService.createDeployKey` — the service checks the user's linked NEAR accounts with a direct db read (the deploy-key mint now resolves the session exactly once — requireAuth — instead of a second better-auth round-trip per mint; the general per-request session memo across the remaining services is a follow-up), failing `DeployKeyAccountNotLinked` (mapped to the same FORBIDDEN, same message and `action` data). The three API-key verification flows — the session service's cross-config loop, the api-keys service's permission-fallback two-pass, and the delete fallback — share one `verifyKeyOnce` primitive in `services/api-key-verify.ts`. The device-link hook's vendored-route matcher is named (`DEVICE_TOKEN_ROUTE`) and its body is zod-parsed instead of cast; the device-link client id is single-sourced as `BOS_CLI_CLIENT_ID` in `better-near-auth` (the one module both the auth plugin and the CLI already depend on) — `better-near-auth` gains the export, and the server and CLI constants re-export it. The device approval page's raw `auth.$fetch("/custody/register")` is replaced by a typed `auth.custody.register()` client action. Host: `/api/auth/*` is handled for every method (a method better-auth doesn't serve gets better-auth's own 404, not the SSR fallback), and the `/api/*` timeout middleware exempts `/api/auth/*` by path guard rather than registration order — the scoping is now structural.

## 2.0.0-rc.1

### Minor Changes

- cb4a0fe: Upgrade better-auth from 1.6.25 to 1.7.7. The auth plugin's `internalAdapter.createUser` calls now pass the new required provisioning source (`passkey` / `siwn`), and two migrations land for 1.7's schema expectations: `team.member_count` + `team_member.membership_key` (team counters the organization adapter now reads/writes) and the previously missing `funded_gas_key` table (better-near-auth's gas-key ledger, now enforced by 1.7's explicit drizzle schema check). The tsgo client-response type probes stay red-pinned: 1.7.7's response-data inference still collapses to `any` under tsgo 7.0.2.

## 2.0.0-rc.0

### Major Changes

- d57b8f4: Adopt the Effect DevTools toolchain: native TypeScript 7 (`@effect/tsgo`) with the Effect language-service plugin, and Oxlint with type-aware Effect rules.

  TypeScript peer/dev ranges are narrowed to `^7.0.2` (no more `^5` support): `every-plugin`, `better-near-auth`, and `@everything-dev/auth-plugin` now require TypeScript 7, and `everything-dev` moves its devDependency to `^7.0.2`. Builds are unaffected (rspack/rsbuild transpile); typechecks and the editor language service run on the patched TS 7 native compiler.

  TS 7 compatibility fixes: the test-plugin fixture consumes the built `every-plugin` declarations, and a new root `tsconfig.base.json` consolidates shared compiler options across parent-owned workspace tsconfigs (scaffolded `ui/`/`api/`/`plugins/*` tsconfigs stay self-contained since they are copied verbatim into child projects).

  Contract declarations move into the plugin build entirely: `every-plugin build`/`deploy`/`dev` regenerate `types/contract.d.ts` from `src/contract.ts` via the patched TypeScript 7 binary whenever it is stale (rspack watch keeps dev types fresh automatically), and `EmitPluginManifest` embeds the fresh file with a verified sha256. The per-workspace `tsconfig.contract.json` files are removed — `bos sync` migrates child projects, and `every-plugin types` regenerates manually. `bos typecheck` now regenerates client-stub types itself before type-checking, so the root `types:gen` script is gone. Remote plugin-manifest fetches during `types gen` retry on transient network failures.

### Minor Changes

- d57b8f4: Vendor better-near-auth into the monorepo at packages/better-near-auth and bump to a minor release: add ML-DSA-65 (post-quantum) NEP-413 signature verification for passkey-derived NEAR keys, move to near-kit ^0.19.0 APIs (fromNearConnect, InMemoryKeyStore, parseKey), add optional react peer dependency with nanostores-backed react/store entrypoints, and expose `development` export conditions so workspace consumers typecheck and build against src.

  The package is now published from this repo via changesets (repository/bugs/homepage point at NEARBuilders/citynode.app).

- d57b8f4: Add mobile-to-desktop sign-in and passkey-based NEAR wallets:

  - RFC 8628 device authorization flow (official Better Auth `deviceAuthorization` plugin, first-party session path with a configurable `deviceLink.clientId` variable — default `everything-dev`, citynode.app overrides with `citynode-web`), a `/device-link/claim` endpoint that exchanges the polled session token for an httpOnly cookie, and auth-plugin UI pages for QR pairing (`/login` "sign in with phone"), `/device` code verification, and `/device/approve` approval.
  - Passkey sign-in through the official `@better-auth/passkey` plugin: session-less first-time registration (generated-email user via `registration.resolveUser`) with a sign-in orchestration that creates the credential on first use, plus "sign in with passkey" buttons on `/login` and `/onboard`.
  - NEP-616 deterministic (`0s…`) passkey wallet support: `/near/link-passkey-wallet` verifies a NEP-413 assertion against the user's stored passkey credentials server-side (challenge binding, user-verification enforced, nonce replay protection) and links the derived account — no public key crosses the wire, no on-chain lookup needed. `/near/verify` also accepts passkey wallet-contract accounts.
  - `siwnClient` gains a `wallets` option for registering near-connect sandbox wallet executors.
  - Organization onboarding stations: capped, expiring onboarding codes (named after an event) with QR pairing, live redemption status, and event-team membership. Station codes always grant plain membership — revocation now rejects prior redeemers too, and the plaintext code is displayed once at creation.

- d57b8f4: NEAR account management on the sign-in methods page, and a phone-free mobile login:

  - The "Sign in with your phone" option is now desktop-only — on mobile viewports the login page shows passkey and NEAR wallet only, and the "no passkey found" hint drops the phone suggestion.
  - The NEAR wallet section in Settings → Sign-in methods manages every linked NEAR account, not just the active one: make an account primary, unlink an account (with confirmation), or link another named account at any time.
  - When the user has a passkey and the network supports a Passkey Wallet, an account with no linked NEAR account can create one derived from their passkey (`auth.near.linkPasskeyWallet`) — no seed phrase. Linking now uses the dedicated `near.link` action instead of a full sign-in ceremony.
  - better-near-auth: exports `isDeterministicAccountId` so consumers can recognize Passkey Wallet (`0s…`) accounts without duplicating the NEP-616 format.

- d57b8f4: Single-ceremony passkey sign-up with a linked Passkey Wallet:

  - A passkey registration begun without a session now ends signed in, with the Passkey Wallet derived from the new credential linked as the member's primary NEAR account — one biometric prompt. It applies only to a user created by that registration who owns exactly that credential; "add a passkey" while signed in never mints a session or changes the primary NEAR account. The verify-registration response carries `passkeyWallet` (`linked` or `unavailable`).
  - Registration asks for a discoverable, user-verified ES256 or EdDSA credential; registrations and sign-ins without user verification, or with a key that cannot derive a Passkey Wallet, are refused (`PASSKEY_UNSUPPORTED_AUTHENTICATOR` / `PASSKEY_USER_VERIFICATION_REQUIRED`).
  - The passkey plugin accepts every configured Gateway Origin of the runtime's network (`passkey.gatewayOrigins.{mainnet,testnet}`), with the rpID unchanged. The network comes from the runtime account.
  - better-near-auth: Passkey Wallet linking is one operation (`linkPasskeyWalletFromCredential`) shared by `/near/link-passkey-wallet` and the sign-up hook. Linking uses the new `passkeyWalletNetwork` option instead of a hard-coded mainnet; a network with no passkey wallet factory skips linking and reports `PASSKEY_WALLET_UNAVAILABLE`. `getPasskeyWalletFactory` and `isPasskeyWalletAvailable` are exported.
  - everything-dev: `signInWithPasskey` no longer falls through to registration; use the new `createAccountWithPasskey` to create an account. `isPasskeyAutofillAvailable` and `isUnsupportedAuthenticatorError` support browser autofill and unsupported-authenticator messaging.
  - Users created by abandoned passkey registrations (older than an hour, with no passkey, NEAR account, account, session or phone number) are swept every 15 minutes, with their personal organization.
  - The login page offers passkey autofill and points to Sign in with phone or a NEAR wallet when no passkey is found; the onboarding page offers "Create account" and "I already have an account", notes when no passkey wallet exists on the network, and offers an optional display name after joining.

- d57b8f4: Self-heal the ephemeral relayer key when decryption fails. The `relayer_key` row is encrypted under `BETTER_AUTH_SECRET` (HKDF → AES-256-GCM); after a secret rotation every boot failed with `Cipher job failed` / `OperationError` and the relay stayed permanently disabled until the rows were deleted by hand. Since a GCM auth-tag mismatch means the private key is already unrecoverable, `initRelayer` now deletes the undecryptable row and generates a fresh ephemeral keypair, warning loudly with the stranded implicit account id (fund the new account to re-enable gasless relay). Only the decrypt call is treated as recovery-worthy — transient failures elsewhere in the recovery path never delete the stored key.
- d57b8f4: Session gas keys (NEP-611) are the primary gasless write path, and the legacy sub-account relayer-FCAK config is removed.

  New: `siwn({ sessionGasKey })` (flat or dual-network, like the relayer) — scope (`receiverId`/`methodNames`), top-up fund amount and threshold, per-user lifetime cap, and nonce-lane count. New session-gated endpoints: `POST /near/gas-key/fund` (Sponsor-signed `TransferToGasKey` under on-chain scope/balance verification and the lifetime cap, recorded in a `fundedGasKey` table), `POST /near/gas-key/info`, and `GET /near/gas-key/scope`. The client gains `addSessionGasKey` (wallet-signed Bootstrap `AddKey` with `gasKeyInfo`, refused for wallets whose manifest lacks `features.gasKeys`), `sendWithGasKey` (local signing on rotating nonce lanes through a wallet-less client), `refreshGasKeyInfo`, `ensureGasKeyFunded`, `isGasKeyWalletSupported`, and `getGasKeyScope`; a `gasKeyState` atom joins the client atoms. The wallet connector is now `@hot-labs/near-connect` (installed from the gas-key-capable fork `elliotBraem/near-connect#v0.12.0-fork.2` — the fork line gas-key wallets run); near-kit is bumped to ^0.20.2.

  Removed: `SubAccountConfig.addRelayerFCAK` / `relayerFCAK` and the `NEAR_SUB_ACCOUNT_PARENT_KEY_*` secret plumbing — session gas keys are the only key-sponsorship mechanism. Sub-account creation still works with an explicit relayer whose account is the parent, or a parent key passed directly via `siwn({ secrets: { parentKey } })`. See ADR 0017 for the model (session gas keys first, relayer fallback).

- f5f1a5f: Upgrade all six skills with "the tasks you will actually be given" walkthroughs and grounded refusal-word → action tables (NEP-413 verify, nonce/replay, relay limits, sub-account rollback, session and wallet-connection failures), and extract the client skill's 50-line action tables into `references/client-actions.md`.

### Patch Changes

- d57b8f4: Compile login catalogs before loading them into Lingui, preserve the NEP-413 callback URL throughout wallet signing and verification, and keep local plugin manifests and source-first runtime loading working on Windows.
- c520871: Stringify unknown throwables safely in plugin error messages.
- 4d8efd1: Unify the `@tanstack/intent` devDependency on the workspace catalog (was a stale `^0.0.40` pin) and refresh the `auth-plugin` skill's version anchors to 1.10.x (library_version, compatibility table). Re-export `readSessionNearAccountId` from `better-near-auth/client` — the SIWN client skill teaches importing it there (the session-linked account narrowing helper was previously internal to `store.js`).
- 9191ab3: De-brand sweep across the shipped surface: the better-near-auth package's repository/bugs/homepage URLs now point at nearbuilders/everything-dev. In the app surface, login copy is fully generic in all four locales (en/es/fr/zh), the locale cookie is renamed from `citynode_locale` to `app_locale` (saved-language loss is pre-launch acceptable), and the settings language description no longer names the product. Regression infrastructure (image/container names, seed emails) is neutralized; the onboarding-code key salt is unchanged for crypto continuity.
- d57b8f4: Enforce the configured network recipient for signed authentication and ignore wallet callbacks from inactive networks.
- d57b8f4: Confirm the SIWN auth relayer is in `RelayerEphemeralConfig` ("Ephemeral with settings") mode: a rich-object `relayer` block in `bos.config.json → app.auth.variables.siwn` with `whitelistedContracts`, `maxGasPerTransaction`, and `maxDepositPerTransaction` and no `accountId` / `privateKey`. better-near-auth 1.9.0's `initRelayer` resolves this to an auto-generated ED25519 keypair on first startup, encrypted with `BETTER_AUTH_SECRET` (HKDF-SHA256 → AES-256-GCM) and persisted in the `relayerKey` table.

  The vestigial `NEAR_RELAYER_PRIVATE_KEY` line is removed from `.env.example` in favor of an inline comment pointing operators at `/admin/relayer` (which surfaces a "needs funding" prompt using `getRelayerInfo().enabled === false` once the auto-generated implicit account has zero balance). Operators funding the implicit account via `authClient.near.getNearClient().transfer()` enables relay without ever leaving the existing ephemeral-mode config.

  AGENTS.md gains a "SIWN Auth Relayer" subsection under "Common Patterns" documenting the operational rules (funding flow, parent-key requirement for sub-account creation, why the implicit relayer account can't own sub-accounts, and the path back to `RelayerExplicitConfig` if a named-account relayer is needed).

- d57b8f4: Accept NEAR wallet sign-ins whose NEP-413 signature omits the optional callback URL (e.g. Intear Wallet), which were rejected as "Invalid signature" since the callback URL started being verified.
- d57b8f4: Switch the wallet connector from `@fastnear/near-connect` back to the `@hot-labs/near-connect` lineage, installed from the gas-key-capable fork `elliotBraem/near-connect#v0.12.0-fork.2` (github tag). The fork natively provides gas-key actions (`AddKey` with `gasKeyInfo`, `TransferToGasKey`, `WithdrawFromGasKey`), the `features.gasKeys` manifest flag, `cspNonce` sandbox support, and the iframe dispose guard that previously had to be restored via a tracked patch — `patchedDependencies` and the patch file are dropped, and near-kit's `fromNearConnect` peer typing is satisfied directly. No API surface changes.

## 1.10.2

### Patch Changes

- [`9fb0396`](https://github.com/elliotBraem/better-near-auth/commit/9fb03967a25d580fb939385c43b0c482a1da2917) Thanks [@elliotBraem](https://github.com/elliotBraem)! - fix: secure relayer config validation, eager boot init, and clear error reporting

  - **Reject hybrid relayer configs at startup.** Passing `siwn({ relayer: { mainnet: {}, testnet: {}, whitelistedContracts: [...], maxGasPerTransaction, maxDepositPerTransaction } })` previously activated the dual-network branch and silently discarded the top-level security fields — the relayer then ran with no contract whitelist, no gas cap, and no deposit cap. `siwn()` now parses `relayer` with Zod and throws a `BetterAuthError` if it mixes per-network (`mainnet`/`testnet`) keys with top-level security fields, contains unknown keys, or has the wrong types (e.g. `maxGasPerTransaction` not a non-negative integer string).
  - **Export relayer schemas.** `relayerConfigSchema` and `relayerDualNetworkConfigSchema` are now exported so consumers can validate configurations at build time.
  - **Eager relayer init at boot.** Docs and tooling described the relayer keypair as generated "on first startup", but the keypair was only created the first time a `/near/...` endpoint was hit. The plugin now uses the better-auth `init` hook to fire-and-forget `ensureRelayer` for every configured network during boot (deferred via `setImmediate` so it runs after schema migrations and is visible in operator logs without any API call). For each initialized network it logs `[siwn] Relayer initialized: <accountId> (<network>, <mode>)`. Init failures are logged at error level.
  - **Distinguish "not configured" from a runtime relayer failure.** `getRelayerInfo` now wraps `ensureRelayer` in a try/catch and returns `{ enabled: false, error: <message>, subAccountAvailable: false }` when initialization throws at runtime — distinguishable from `{ enabled: false }` (no config) by the presence of `error`. The dashboard renders a distinct "Relayer Error" card with the message instead of the misleading "Not Configured" message.

  **Upgrade notes**

  - `ephemeral?: true` is now rejected at runtime (it was already removed from the type but previously accepted silently). Remove it from any relayer config that still passes it.

## 1.10.1

### Patch Changes

- [#73](https://github.com/elliotBraem/better-near-auth/pull/73) [`4ea5aad`](https://github.com/elliotBraem/better-near-auth/commit/4ea5aade0743d989c4a7351f2b3215780d299cc0) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: collapse relayer config into a single shape with per-network secrets

  - Replace the `RelayerEphemeralConfig | RelayerExplicitConfig | RelayerDualNetworkConfig | true` union with a single flat `RelayerConfig` interface. The relayer mode is now determined at runtime by whether `accountId` is set.
  - Always use the dual-network shape (`{ mainnet, testnet }`) — each entry may be omitted.
  - Remove `privateKeys` (the rotation-array field). Key rotation is no longer exposed in the public API; the SIWN plugin uses a single key.
  - Add a warning when `accountId` is set but `privateKey` is missing (previously fell silently back to ephemeral mode).

  **Breaking changes**

  - `SIWNPluginOptions.relayer` no longer accepts `true` as a shorthand, `ephemeral?: true` marker, or `accountId?: never`/`privateKey?: never` from the previous `RelayerEphemeralConfig`. Pass a `RelayerConfig` (with or without `accountId`) or a `RelayerDualNetworkConfig` instead.
  - The flat per-network `RelayerConfig` interface replaces `RelayerEphemeralConfig` and `RelayerExplicitConfig`. `RelayerEphemeralConfig` and `RelayerExplicitConfig` are no longer exported; type narrowings on those names need to switch to `RelayerConfig`.
  - `privateKeys` is no longer a supported field. Applications using key rotation need to manage rotation outside of this plugin.

  Hosts passing per-network relayer keys via env vars should rename `NEAR_RELAYER_PRIVATE_KEY` to `NEAR_RELAYER_PRIVATE_KEY_MAINNET` and `NEAR_RELAYER_PRIVATE_KEY_TESTNET` (one per network).

## 1.10.0

### Minor Changes

- [`0ee98ef`](https://github.com/elliotBraem/better-near-auth/commit/0ee98ef42a484ded5bbb55643c615adea078af5f) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: redesign relayer configuration with true shorthand and per-network support

  - Add `relayer: true` shorthand for ephemeral mode (simplest API)
  - Support per-network relayer configs (`{ mainnet, testnet }`)
  - Add `ephemeral: true` explicit marker for ephemeral mode
  - Strengthen Zod schema validation for relayer configs
  - Fix bug in buildRelayerConfig() that prevented ephemeral mode from initializing
  - Add startup warnings for relayer initialization failures
  - Update documentation with new configuration examples

## 1.9.0

### Minor Changes

- [`8f08d21`](https://github.com/elliotBraem/better-near-auth/commit/8f08d216a7b80a54c4a9af0f432621bd0943f460) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: redesign relayer configuration with true shorthand and per-network support

  - Add `relayer: true` shorthand for ephemeral mode (simplest API)
  - Support per-network relayer configs (`{ mainnet, testnet }`)
  - Strengthen Zod schema validation for relayer configs
  - Fix bug in buildRelayerConfig() that prevented ephemeral mode from initializing
  - Add startup warnings for relayer initialization failures
  - Update documentation with new configuration examples

## 1.8.3

### Patch Changes

- [#69](https://github.com/elliotBraem/better-near-auth/pull/69) [`c40b475`](https://github.com/elliotBraem/better-near-auth/commit/c40b475abae935f8de693a3b2d3120021f701ae5) Thanks [@elliotBraem](https://github.com/elliotBraem)! - fix: clear NEAR wallet state when session ends and reset session restore flag on disconnect

- [#68](https://github.com/elliotBraem/better-near-auth/pull/68) [`4357bf6`](https://github.com/elliotBraem/better-near-auth/commit/4357bf62bc859cc1f44aeaa69df4839fed62a9bb) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: teams API with CRUD operations and integration tests; refactor org/member/invitation handlers to use auth API instead of direct DB access

## 1.8.2

### Patch Changes

- [#66](https://github.com/elliotBraem/better-near-auth/pull/66) [`a75857a`](https://github.com/elliotBraem/better-near-auth/commit/a75857ab38360357772c851a77646a6e385cbfa9) Thanks [@elliotBraem](https://github.com/elliotBraem)! - fix: notify session signal after signIn.near and near.link to trigger automatic session refetch

## 1.8.1

### Patch Changes

- [#64](https://github.com/elliotBraem/better-near-auth/pull/64) [`31a154e`](https://github.com/elliotBraem/better-near-auth/commit/31a154e90e00d1384c467f84bb7e41a8591373a1) Thanks [@elliotBraem](https://github.com/elliotBraem)! - fix: replace client: NearType with getNearClient() to fix better-auth type inference

  The `client` getter caused TypeScript's UnionToIntersection to exceed the
  instantiation depth limit when better-auth merged plugin actions, preventing
  all client-only methods (detectNearAccount, getAccountId, isWalletConnected,
  etc.) from appearing in the inferred type.

  Replaced `client: NearType` with `getNearClient(): NearType` on the near
  namespace. Also added `detectNearAccount()` for silent wallet detection on
  login pages, and declared `@better-auth/core` as a peer dependency to prevent
  duplicate package resolution when linking the package locally.

  BREAKING CHANGE: `auth.near.client` is no longer available. Use
  `auth.near.getNearClient()` instead.

## 1.8.0

### Minor Changes

- [`52062ad`](https://github.com/elliotBraem/better-near-auth/commit/52062adab888330136c551ccb57f6c86973b2973) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: add detectNearAccount() for silent wallet detection

  Add `detectNearAccount()` method to the client SIWN actions that silently
  probes for a previously authorized NEAR wallet across all supported networks
  without prompting the user. Returns the account info or null.

  Also adds a wallet detection prompt to the example login page and documents
  the method in the client skill.

## 1.7.4

### Patch Changes

- [#60](https://github.com/elliotBraem/better-near-auth/pull/60) [`6de84c5`](https://github.com/elliotBraem/better-near-auth/commit/6de84c5d23a9ef1caaf53d18ae2249dd9013371d) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Upgrade better-auth peer dependency to ^1.6.25 and simplify client plugin types by removing the internal SIWNClientPlugin interface

## 1.7.3

### Patch Changes

- [#57](https://github.com/elliotBraem/better-near-auth/pull/57) [`554e248`](https://github.com/elliotBraem/better-near-auth/commit/554e248500282c645d332b06aa44d3ed5aa702df) Thanks [@elliotBraem](https://github.com/elliotBraem)! - upgrade better-auth peer dep to ^1.6.9 and dev deps to 1.6.25

## 1.7.2

### Patch Changes

- [`84d82aa`](https://github.com/elliotBraem/better-near-auth/commit/84d82aaad23ae1ea4be2116843f06e46120e2ee7) Thanks [@elliotBraem](https://github.com/elliotBraem)! - The `getSiwnProfile` endpoint no longer requires `sessionMiddleware` when an explicit `accountId` is provided in the request body. Uses `getSessionFromCtx` internally to conditionally resolve the session only when needed. This allows public profile lookups by account ID without requiring authentication.

## 1.7.1

### Patch Changes

- [`e29d2e0`](https://github.com/elliotBraem/better-near-auth/commit/e29d2e086d27c08c1a3a7b0dbe1891459968993e) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Client methods `createSubAccount`, `getRelayerInfo`, and `checkSubAccountAvailability` now auto-populate `network` from the client's internal `activeNetwork` store when not explicitly provided. When `setNetwork("testnet")` is called via the UI toggle, all subsequent API calls automatically use the correct network.

  Server-side error message for 503 "sub-account creation unavailable" now reports which network failed and whether the root cause is a missing `parentAccount` or `parentKey`, rather than generically suggesting to configure `subAccount.parentAccount`.

## 1.7.0

### Minor Changes

- [`34f43b8`](https://github.com/elliotBraem/better-near-auth/commit/34f43b84574c324ef6f58a608f7861536e7675db) Thanks [@elliotBraem](https://github.com/elliotBraem)! - feat: sub-account creation v2 — configurable keys, deploy/init, hooks, rollback

  - **`parentHasFullAccess`**: Adds the parent's key as a full access key on the subaccount. Recommended default for recovery/rollback.
  - **`deploy` / `init`**: Deploy a contract to the new subaccount (raw wasm, global contract by publisher account, or immutable hash). Optionally call `init` with static or dynamic args (function receiving `SubAccountTxCtx`).
  - **`extendTx` hook**: Compose arbitrary NEAR Kit TransactionBuilder actions into the creation transaction. All actions are atomic with the createAccount.
  - **`onCreated` / `onRollback` lifecycle**: Post-creation callback for side effects (DB writes, notifications). If `onCreated` throws, the plugin automatically deletes internal DB records, calls `onRollback` (consumer cleanup), and issues a `deleteAccount` on-chain transaction — full rollback.
  - **`secrets.parentKey`**: `parentKey` moved from `SubAccountConfig` to `secrets` object on `SIWNPluginOptions` for security (kept out of config). Supports per-network config.
  - **Relayer decoupled**: Sub-account creation works without a relayer when `secrets.parentKey` and `subAccount.parentAccount` are configured. The server creates a standalone `Near` instance and signs with the parent key.
  - **Remove `parentKey` from `SubAccountConfig`**: Breaking change — migrate to `secrets.parentKey`.
  - **New `subaccount` skill**: Dedicated skill document covering recommended defaults, config reference, deploy/init patterns, extendTx, lifecycle hooks, standalone mode, and 6 common mistakes.

## 1.6.5

### Patch Changes

- [`c8b7e3a`](https://github.com/elliotBraem/better-near-auth/commit/c8b7e3a87e72ded05f3b7e1e010dee28cc8b9eb6) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add Google OAuth support to auth.everything.dev example; read GitHub clientId from environment

## 1.6.4

### Patch Changes

- [`9cb88d3`](https://github.com/elliotBraem/better-near-auth/commit/9cb88d3b13d1f1f72478f9d33da9e02e4219c8c0) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix login for non-.near NEAR accounts (.tg, .testnet, subaccounts, implicit accounts) by falling back to a temp-{random}@{recipient} email instead of an empty string that collides on the UNIQUE constraint

## 1.6.3

### Patch Changes

- [`3742dea`](https://github.com/elliotBraem/better-near-auth/commit/3742deabae536d5df7db7eb9de7d968166cadb52) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Clean up redundant type assertions and schema handling

  - Remove all `as` casts on `safeAuthApi` results where the generic already infers the type
  - Replace manual hex encoding in `hashNonce` with `hex.encode`
  - Merge duplicate `./types.js` imports
  - Remove redundant return type annotations on `client.ts` action functions
  - Remove unused `UserWithAnonymous`, `User`, `InferOutput`, `apiKeySchema` imports
  - Fix `getSiwnNonce` handler indentation
  - Add `NearState` type alias to deduplicate state shape

- [`e7eee83`](https://github.com/elliotBraem/better-near-auth/commit/e7eee838016502b6e7bf0a574d537cfd13985278) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix type inference for NEAR SIWN endpoints

  - Added explicit type imports for `@better-auth/core/env`, `@better-auth/core/oauth2`, and `better-call` to resolve TS2742 declaration emit errors
  - Removed `as const` from the `siwn` plugin return object to prevent readonly/mutable type mismatch in `BetterAuthClientPlugin` inference
  - This enables `Auth["api"]` to properly infer all 14 NEAR endpoint types (getSiwnNonce, verifySiwnMessage, getSiwnProfile, linkNearAccount, etc.) instead of collapsing to `BetterAuthPlugin`

## 1.6.2

### Patch Changes

- [`c51957b`](https://github.com/elliotBraem/better-near-auth/commit/c51957b71789f06f80fcc11165d3a2ac5aadbfba) Thanks [@elliotBraem](https://github.com/elliotBraem)! - **Fix type inference for auth client plugin**

  - Fixed `siwnClient` return type to explicitly use `SIWNClientPlugin` interface instead of `satisfies BetterAuthClientPlugin`, ensuring proper `$InferServerPlugin` type inference
  - Updated `auth-export.ts` to export the specific `Auth` instance type (`ReturnType<typeof createAuthInstance>`) instead of the generic `better-auth` type, which fixes `inferAdditionalFields` type inference

  These changes resolve the `Property 'near' does not exist` type errors by ensuring the plugin's server type metadata flows correctly through the client type system.

  ### Auth Plugin Changes

  - Added `isRecipientsConfig` type guard for proper `AuthSiwnConfig` narrowing
  - Fixed `buildSiwnOptions` to use type-safe narrowing instead of `in` operator checks
  - Added `testnet` subAccount configuration to single-recipient config path
  - Fixed `createAuthInstance` recipient resolution to use the type guard

## 1.6.1

### Patch Changes

- [`20570b6`](https://github.com/elliotBraem/better-near-auth/commit/20570b667be9b1bfd59c764ddc176679b2f681f6) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fixed the release workflow to properly authenticate with npm and separate versioning from publishing. The workflow now uses `NODE_AUTH_TOKEN` with `registry-url` for npm auth, adds idempotent publish guards, and creates GitHub releases manually with changelog extraction.

## 1.6.0

### Minor Changes

- [#44](https://github.com/elliotBraem/better-near-auth/pull/44) [`7a62d7e`](https://github.com/elliotBraem/better-near-auth/commit/7a62d7e21faaecc82e6d41940f73bf477bebc197) Thanks [@elliotBraem](https://github.com/elliotBraem)! - ## Dual network (mainnet/testnet) support

  - **`recipients` option**: New `DualNetworkConfig<string>` pattern for `recipient`, `relayer`, and `rpcUrl` — pass `{ mainnet: "app.near", testnet: "app.testnet" }` to enable both networks. Backwards compatible: `recipient: "app.near"` still works for single-network setups.
  - **`relayer` per-network**: Accepts `{ mainnet: RelayerConfig, testnet: RelayerConfig }` for independent relayer keys per network.
  - **`rpcUrl` per-network**: Accepts `{ mainnet: "...", testnet: "..." }` for different RPC endpoints per network.
  - **Client network switching**: `near.setNetwork()`, `near.getNetwork()`, `near.getSupportedNetworks()`, `near.getRecipient(network?)`. Lazily initializes a `Near` + wallet connector per network.
  - **`activeNetwork` atom**: Exposed via `getAtoms()` for reactive UI tracking.

  ## Sub-account creation via relayer

  - **`POST /near/create-sub-account`**: Authenticated users can create `username.parent.near` sub-accounts via the relayer
  - **`POST /near/check-sub-account-availability`**: Check if a sub-account name is available on-chain (no auth required)
  - Client-side keypair generation (`generateKey()`) — private key never touches the server
  - Transaction includes `createAccount`, `addKey` (user's FAK), and `transfer` (minimum deposit)
  - Optional FCAK for the relayer: `subAccount.addRelayerFCAK` + `relayerFCAK: { receiverId, methodNames?, allowance? }` for scoped Function Call Access Key
  - New `SubAccountConfig` type per-network
  - New client actions: `near.createSubAccount()`, `near.checkSubAccountAvailability()`

  ## Sub-account parent account separation

  - **`parentAccount` on `RelayerInfo`**: Server reports which named account owns sub-accounts, so the client can display it without guessing
  - **`subAccountAvailable` on `RelayerInfo`**: Boolean flag — `false` when the parent would be an implicit (hex) account or when no relayer is configured. UI can show a clear "not configured" state instead of a broken form
  - **`parentKey` on `SubAccountConfig`**: Allows the parent account and relayer to differ. Uses near-kit's `.signWith(parentKey)` so the transaction is signed by the parent while the relayer submits it
  - **Implicit account rejection**: `isImplicitAccount()` and `resolveParentAccount()` prevent `testing.89d3b16ea6d0...` garbage sub-account names by rejecting hex-only parent account IDs at both `createSubAccount` and `checkSubAccountAvailability` endpoints

  ## Network toggle wallet bug fix

  - **Disconnect on switch**: `setNetwork()` now disconnects the previous network's wallet connector and clears `walletConnected`/`nearState` when switching between mainnet and testnet. Previously, the shared `"selected-wallet"` localStorage key caused `getConnectedWallet()` to return stale mainnet data after toggling to testnet, silently signing on the wrong network
  - **Account/network validation**: `signWithWallet()` now checks that a connected wallet's account domain matches the active network (`*.testnet` for testnet, anything else for mainnet) and treats mismatches as disconnected, forcing a fresh wallet popup

  ## Breaking changes

  - **`getRelayerInfo` → POST**: Changed from GET to POST with optional `{ network }` body. Update any direct API calls.

  ## Other changes

  - `RelayerState` now includes `publicKey`
  - `RelayerInfo` response includes `publicKey`, `parentAccount`, and `subAccountAvailable` fields
  - Server validates sub-account names: `^[a-z0-9]+$`

## 1.5.0

### Minor Changes

- [`a311d3c`](https://github.com/elliotBraem/better-near-auth/commit/a311d3c52cb99119b9d16f9d0a0bc9dbc015b26a) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add `cspNonce` option to `SIWNClientConfig` for sites with nonce-based Content Security Policy

  When the parent page uses nonce-based CSP (e.g. `script-src 'nonce-abc123'`), the `srcdoc` iframe's inline `<script>` tags are blocked because they have no `nonce` attribute. Pass `cspNonce` to propagate the parent's nonce into the wallet iframe so scripts execute correctly:

  ```ts
  const client = siwnClient({
    recipient: "your-app.near",
    cspNonce:
      document.querySelector("script[nonce]")?.getAttribute("nonce") ??
      undefined,
  });
  ```

- [#34](https://github.com/elliotBraem/better-near-auth/pull/34) [`0b77de8`](https://github.com/elliotBraem/better-near-auth/commit/0b77de88a20f4bbaae188973b6282f270cef1718) Thanks [@itexpert120](https://github.com/itexpert120)! - Expose active and available NEAR account state from `listAccounts` and add `setPrimaryAccount` for selecting the active account.

- [#40](https://github.com/elliotBraem/better-near-auth/pull/40) [`d5911ba`](https://github.com/elliotBraem/better-near-auth/commit/d5911baa51c7388dd4b78ba1aa78be00c6dc3f82) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Update example app: renovate config, CI improvements, build config updates, and lint fixes

### Patch Changes

- [`aadea18`](https://github.com/elliotBraem/better-near-auth/commit/aadea183e5b05356ebceccbe9476b6759700e4ee) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Bundle `@hot-labs/near-connect` into the lazy-loaded client wallet code and switch builds to `tsdown`, so consuming apps no longer need to install `@hot-labs/near-connect` directly.

## 1.4.2

### Patch Changes

- [`648b0b4`](https://github.com/elliotBraem/better-near-auth/commit/648b0b4d46a758cfc3afca14432970c8dd164b88) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Switch example deps to `catalog:` protocol and fix not-found handling

  - Changed `better-near-auth` spec in `ui/`, `plugins/auth/`, and root `dependencies` from pinned versions to `catalog:` so the root workspace catalog (`^1.4.1`) is the single source of truth
  - Added post-publish step to `release.yml` that bumps the catalog version automatically after each release
  - Fixed `$slug.tsx` loader: replaced silent `return` with `throw notFound()` so TanStack Router renders proper not-found UI
  - Removed stale `ui/node_modules/better-near-auth@1.1.0` that was shadowing the resolved `1.4.1`

## 1.4.1

### Patch Changes

- [`707e2d3`](https://github.com/elliotBraem/better-near-auth/commit/707e2d34dfcc49c4774199f8fb2bbc8e1ac731f5) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix TanStack Intent skill validation error by adding `requires` field to `tanstack` framework skill

  The `skills/tanstack/SKILL.md` was missing the required `requires` array for `type: framework` skills, which caused `npx @tanstack/intent@latest validate` to fail with:

  > Framework skills must have a "requires" field

  This prevented the package from being properly indexed on the TanStack Intent Agent Skills Registry. Added:

  ```yaml
  requires:
    - client
    - siwn
  ```

  These dependencies are correct because the TanStack Router integration builds directly on the client-side `siwnClient` plugin (client skill) and the server-side SIWN authentication (siwn skill) must be configured for any of the auth flows to work.

## 1.4.0

### Minor Changes

- [`ca4ddb2`](https://github.com/elliotBraem/better-near-auth/commit/ca4ddb2168aecb6640068048ebd1706c2a8f091b) Thanks [@elliotBraem](https://github.com/elliotBraem)! - SSR-safe lazy init, router context singleton, and improved wallet state management

  **Library (`src/client.ts`):**

  - siwnClient defers all browser APIs (wallet selector, event listeners) to `initClient()` guarded by `typeof window` — `createAuthClient()` is now safe to call on the server
  - `near.client` is a getter that throws on server; `requireConnector()`/`requireNear()` guards on all wallet-dependent methods
  - `walletConnected` atom tracks connection separately from `nearState`; `nearState` preserves `accountId` on disconnect (clears `publicKey` only) so `getAccountId()` still works for display
  - `ensureWalletConnected()` / `authClient.near.ensureConnected()` — lazy reconnect before signing ops; `buildSignedDelegateAction` calls it automatically
  - `restoreFromSession()` populates `nearState` from server session on client init
  - Better error messages: "Wallet sign-in was cancelled or failed", "No NEAR account found", "Wallet connection required"
  - `near as NearType` → getter that throws; `catch {}` → logged error; `session: any` → `SessionData | null | undefined`

  **Example app (`auth.everything.dev`):**

  - Consolidated `ui/src/auth.ts` — merged auth-client.ts, session.ts, auth-hooks.ts; `createAuthClient()`, `useAuthClient()`, `sessionQueryOptions(authClient, session?)`, `useRelayHistory(session, authClient)`
  - Types inferred via `AuthClient["$Infer"]["Organization"]` / `AuthClient["$Infer"]["Passkey"]` — single source of truth, no manual interfaces
  - `authClient` added to `RouterContext`; created once in `hydrate.tsx` (client) and `router.server.tsx` (per SSR request); passed through `router.tsx`
  - All call sites updated: `getAuthClient(runtimeConfig)` → `useAuthClient()` / `context.authClient`; removed `runtimeConfig` props from UserNav, OrgSwitcher, RelayFeed, NearProfile
  - Deleted `lib/auth-client.ts`, `lib/session.ts`, `lib/auth-hooks.ts`
  - Relay polling now fails after 10 consecutive errors instead of looping forever on `catch {}`
  - `relay-feed.tsx` uses shared `sessionQueryOptions` instead of raw duplicate query
  - `useRelayHistory` no longer `console.error`s on behalf of callers
  - Tests use pglite `:memory:` instead of file-backed DB

  **Demo (`browser-2-server`):**

  - `dashboard.tsx` adds `await authClient.near.ensureConnected()` before `.send()` in direct mode

## 1.3.0

### Minor Changes

- [`b8a2104`](https://github.com/elliotBraem/better-near-auth/commit/b8a2104c98705a0befbe25941e04e03769ed4e26) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Make auth-export types self-contained for remote consumption

  Rewrite `auth-export.ts` to eliminate all relative imports to local files — types now reference only npm packages (`better-auth`, `drizzle-orm/pg-core`). This ensures the emitted `auth-export.d.ts` works as a standalone file fetched from a deployed plugin manifest, with no broken relative references to missing transitive `.d.ts` files.

  - `AuthConfig` moved to `auth-export.ts` as source of truth; `auth-instance.ts` imports from it
  - `AuthDatabase` expressed as `PgDatabase<PgQueryResultHKT, Record<string, unknown>>` from `drizzle-orm/pg-core`
  - `createAuthInstance` expressed as a type alias `(config: AuthConfig, db: AuthDatabase) => Auth`
  - `ContractType` removed from `auth-export.ts` (already emitted via `contract.d.ts`)
  - `tsconfig.contract.json` now includes `src/auth-export.ts` so `build:types` generates both `.d.ts` files
  - `rspack.config.js` `exportNames` updated with all exports from `auth-export.ts`
  - `index.ts` uses a precise local `PluginAuthServices` type for `satisfies` while still re-exporting generic `AuthServices`
  - `CORS_ORIGIN` added to auth secrets in `bos.config.json`

## 1.2.1

### Patch Changes

- [`dda59e4`](https://github.com/elliotBraem/better-near-auth/commit/dda59e40d79bfb20df025d906da813f596f5a688) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Remove process.env fallbacks in initRelayer, add rpcUrl to SIWNPluginOptions, and keep explicit BetterAuthPlugin return type to avoid TS2742 build errors in downstream consumers.

## 1.2.0

### Minor Changes

- [#20](https://github.com/elliotBraem/better-near-auth/pull/20) [`99392f0`](https://github.com/elliotBraem/better-near-auth/commit/99392f01ab0880d3c2f2dbb4826049e9918e1454) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add TanStack Intent agent skills for SIWN authentication, gasless relay, and client integration. Skills ship inside the npm package and are auto-discovered by `@tanstack/intent` consumers. Includes CI workflow for skill validation and staleness checks.

### Patch Changes

- [#21](https://github.com/elliotBraem/better-near-auth/pull/21) [`ef7af0e`](https://github.com/elliotBraem/better-near-auth/commit/ef7af0e5b6f8d31bd71ca5eb2e9c94327f78f35a) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix Drizzle adapter error when creating ephemeral relayer key

  - Removed explicit `id` field from `relayerKey` creation in `initRelayer()` to resolve the Drizzle Adapter warning/error: "You are trying to create a record with an id. This is not allowed as we handle id generation for you."
  - Updated `relayNearTransaction` to query `relayerKey` by `network` instead of the removed hardcoded `id`.

## 1.1.0

### Minor Changes

- [`0233610`](https://github.com/elliotBraem/better-near-auth/commit/0233610c563c8f822d73961fbf47bd4181a291b4) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add `rpcUrl` option for custom NEAR RPC endpoints and fix documentation

  - Added `rpcUrl` option to `SIWNPluginOptions` for specifying custom NEAR RPC endpoints
    - Enables use with private nodes, NEAR sandbox, and alternative RPC providers
    - Wires through all `Near` instance creation points via new `createNear()` helper
  - Fixed `buildSignedDelegateAction` documentation to match actual API signature
  - Removed non-existent options from docs: `validateNonce`, `validateRecipient`, `validateMessage`
  - Corrected default values in documentation (`expiresIn` 15m not 5m, `requireNewNonce` true not false)
  - Added missing API documentation for `nearListAccounts`, `nearProfile`, `nearLinkAccount`, `nearUnlinkAccount`, `nearRelay`, `nearRelayHistory`, `nearView`, and `nearRelayerInfo`
  - Fixed `nearRelayStatus` error code in docs from `500` to `200`

## 1.0.0

### Major Changes

- [#17](https://github.com/elliotBraem/better-near-auth/pull/17) [`1127f48`](https://github.com/elliotBraem/better-near-auth/commit/1127f4880c1acc24c4efb23d121d7593d4904c55) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Migrate from @fastnear/wallet to near-kit with full type safety

  - **Breaking**: Removed `requestSignIn.near()` — consolidated into `signIn.near()` with single-popup flow
  - **Breaking**: Renamed `fastnearApiKey` → `apiKey` in server config
  - **Breaking**: Renamed `authClient.near.near` → `authClient.near.client` for near-kit access
  - **Breaking**: Changed `relayTransaction({ signedDelegateAction })` → `relayTransaction({ payload })`
  - **Breaking**: Changed `NearActionInput` gas/deposit from `string` to `GasInput`/`AmountInput` from near-kit
  - **Breaking**: Removed `anonymous` and `emailDomainName` options
  - **Breaking**: Removed `validateNonce`, `validateRecipient`, `validateMessage` options (dead code)
  - **Breaking**: Removed `apiKey` from client config (unused)
  - **Breaking**: `RelayerInfo` now extends near-kit's `AccountState`
  - Added `/near/view` endpoint for server-side contract view calls
  - Added `authClient.near.view()` client action
  - Added `deriveEmail()` for automatic near.email derivation on .near accounts
  - Added `accountExists` check during nonce generation
  - Added `defaultValidateLimitedAccessKey()` for FAK validation
  - Added `RotatingKeyStore` / `InMemoryKeyStore` for relayer key management
  - Single-popup sign-in and link flows via `signWithWallet()` helper
  - Zero `as any` type casts — full type safety via near-kit/near-connect imports

### Minor Changes

- [#17](https://github.com/elliotBraem/better-near-auth/pull/17) [`1127f48`](https://github.com/elliotBraem/better-near-auth/commit/1127f4880c1acc24c4efb23d121d7593d4904c55) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add relay history endpoint and improve relayer reliability

  - Added `/near/relay-history` endpoint for fetching user's relayed transaction history
  - Added `authClient.near.relayHistory()` client action
  - Updated relay transaction to wait until `EXECUTED` before returning
  - Updated `near-kit` dependency from local path to published `^0.14.0`
  - Updated `zod` to `^4.4.3`
  - Refactored example app: removed authenticated layout guard, simplified dashboard route
  - Added `relay-feed` component and `auth-hooks` for cleaner data fetching patterns
  - Switched `NearProfile` to use `@tanstack/react-query` instead of manual `useEffect`

### Patch Changes

- [#17](https://github.com/elliotBraem/better-near-auth/pull/17) [`1127f48`](https://github.com/elliotBraem/better-near-auth/commit/1127f4880c1acc24c4efb23d121d7593d4904c55) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix base58/base64 encoding bugs and wallet connection issues

  - Fix relayer key recovery: `parseKey` now uses `base58.encode` instead of `bytesToBase64`, and private key extraction uses `base58.decode` instead of `hexToBytes` — both were producing corrupted keys that crashed on server restart with "Unknown letter: +" base58 errors
  - Fix nonce endpoint encoding: `/near/nonce` now returns hex-encoded nonces matching the verify endpoint's `hex.decode`
  - Fix "No wallet selected" error: `connector.getConnectedWallet()` now caught gracefully so the `connector.connect()` wallet picker path is reached
  - Fix "Not authenticated" after page refresh: `nearState` atom now auto-restores from persisted wallet connection on init
  - Fix unfunded relayer crash: `/near/relayer-info` returns zero-balance defaults instead of throwing `AccountDoesNotExistError`
  - Add `getRelayerInfo()` client action for relayer balance/account monitoring
  - Fix example guestbook `buildSignedDelegateAction` call signature

## 0.6.0

### Minor Changes

- [`2ec6e28`](https://github.com/elliotBraem/better-near-auth/commit/2ec6e28878fd3e542df1721ee32f4a3eb31d3d46) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add gasless relay (NEP-366), replace @hot-labs/near-connect with @fastnear/wallet, and add `authClient.near.wallet` passthrough

  - **Gasless relay**: Server relays signed delegate actions on-chain, paying gas from an auto-generated ephemeral keypair (encrypted in DB). New endpoints: `/near/relay`, `/near/relay-status/:txHash`, `/near/relayer-info`. New client methods: `buildSignedDelegateAction`, `relayTransaction`, `getRelayStatus`.
  - **Wallet passthrough**: `authClient.near.wallet` exposes the full `@fastnear/wallet` API (connect, sendTransaction, signMessage, etc.) without wrapping each method.
  - **Dependency swap**: `@hot-labs/near-connect` → `@fastnear/wallet`, `near-kit` → `@fastnear/api` + `@noble/curves` + `borsh`.
  - **BigInt fix**: Delegate action gas/deposit now passed as strings to avoid `JSON.stringify` BigInt error.
  - **Profile**: FastNear KV primary, NEAR Social fallback.
  - **`requireFullAccessKey`** default changed from `true` to `false`.
  - **Guestbook example**: Toggle between gasless relay and direct wallet send.

### Patch Changes

- [`e86e184`](https://github.com/elliotBraem/better-near-auth/commit/e86e18424378785228cc6d99019e32bfe9ea1387) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add better-auth 1.6.x compatibility, rewrite test suite, vendor @fastnear packages

  - **Schema fix**: Remove duplicate `id` field from `relayerKey` table (better-auth 1.6+ auto-adds `id` to all plugin tables, causing migration errors)
  - **Client plugin**: Update `getActions` signature to `($fetch, $store, options)` matching better-auth 1.6.9's `BetterAuthClientPlugin` type
  - **Dependencies**: Update `better-auth` devDependency to `^1.6.9` (peerDependency remains `^1.5.4` which already covers 1.6.x by semver), update `drizzle-orm` in example to `^0.45.2`
  - **Vendor @fastnear packages**: Replace `file:../js-monorepo/...` dependencies with vendored workspace packages under `vendor/`, keeping `signMessageParams` and `signedMessage` features from the unreleased wallet API
  - **Tests**: Rewrite full test suite (32 tests) covering nonce, verify, nonce replay detection, anonymous mode, account ID validation, link account, profile, and relayer endpoints

## 0.5.2

### Patch Changes

- Fix race condition in `signIn.near()` two-step flow where `connectionPromise` was created after `connector.connect()`, causing the promise to never resolve for wallets without `signInAndSignMessage` support (HOT Wallet, Ledger, WalletConnect).

  Fix silent no-op in `handleSignInAndSignMessage` when wallet returns accounts without `signedMessage` — now calls `onError` callback instead of hanging indefinitely.

## 0.5.1

### Patch Changes

- [`c9a2b95`](https://github.com/elliotBraem/better-near-auth/commit/c9a2b95f2b6e1fd4eacc2ba9a684b494c2994ce6) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Fix wallet selection bug in signIn.near() method

  - Fixed "No accounts found" error when calling signIn.near() without prior wallet connection
  - Now properly shows wallet selector and determines authentication flow based on selected wallet's capabilities
  - Fixed feature detection to check `signInAndSignMessage` instead of `signMessage` for single-step flow
  - Automatically uses single-step flow for wallets with signInAndSignMessage support
  - Automatically falls back to two-step flow for wallets without signInAndSignMessage support
  - Improved user experience by letting users select any wallet first
  - HOT wallet now correctly falls back to two-step flow (has signMessage but not signInAndSignMessage)

## 0.5.0

### Minor Changes

- [#11](https://github.com/elliotBraem/better-near-auth/pull/11) [`437bf40`](https://github.com/elliotBraem/better-near-auth/commit/437bf4096d92ebb161abcd4cd5806d78fc20974c) Thanks [@elliotBraem](https://github.com/elliotBraem)! - Add single-step authentication flow, migrate to pnpm, and improve security

  - Add single-step authentication flow for wallets with signMessage support
  - Migrate from bun to pnpm package manager
  - Update dependencies: near-connect 0.11.0, near-kit 0.12.0, better-auth 1.5.4
  - Simplify API: rename `domain` to `recipient`, remove redundant params
  - Add replay attack protection with nonce hashing
  - Improve link account endpoint with better validation
  - Update documentation with new authentication flows
