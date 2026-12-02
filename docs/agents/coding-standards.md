# Coding standards

Review-time rules. Each earns its place by a class of failure it closes; whatever a deterministic
check already catches is not restated here (`pnpm run lint`, `pnpm run lint:comments`). The short
version is in [the book](../book/13-contributing.md); an app's own standards (a CI gate-flip policy,
for example) live in that app.

## Write code once

Create as little code as necessary, as succinctly as possible — and aim to write code **once**: a fix
lands once and everyone gets it; a feature is built once and everyone gets it. That is the purpose of
the plugins and the distribution. A fix that lives in only one app is not a fix; it is a fork every
other app re-solves. When a PR changes behaviour, ask: *could this land in the framework instead, so
every app inherits it?* Ship the improvement where it belongs (progress beats waiting for a release)
and, in a generated app, open the framework counterpart in the same PR — that pairing is write-once
in action.

## Type safety is the drift killer

Use the framework's type safety to **eliminate drift**: infer types from schemas and clients, never
restate what a client or schema already knows. Generated artifacts (`*.gen.ts`) beat hand-maintained
mappings; when a hand-maintained constant parallels something a schema, manifest, or client already
knows, it is a driftable copy — derive it, derive it inside the generator, or delete it. A literal
that mirrors a generated inventory comes from that inventory (`bos types gen`), so a rename becomes a
typecheck failure instead of a silent mismatch.

## Workarounds: ship it, and file it

A workaround is allowed — but it pairs with (1) a framework issue or comment with a reference
implementation attached, (2) a follow-up cleanup ticket that links it, and (3) wiring an upgrade
cannot silently break. An interim with no issue is an undocumented fork the next `bos upgrade`
clobbers; an interim **with** one is a contribution.

## Comments: none in implementation — `KEEP` earns it, `TODO` names a ticket

Implementation files carry no comments. Clean up as you work: when you touch a file, delete the
comments it no longer needs — no cleanup PR required. Two exemptions:

- **`KEEP:`** — a comment survives only with a `KEEP:` prefix, and only when it states what no code
  confesses (the why, the gotcha, the invariant). Unmarked comments are deletable on sight.
- **`TODO(#<issue>)`** — allowed only with a reference to a tracked GitHub issue in
  `everything-project/everything-dev`. A bare `TODO:` is a review violation: attach the issue or delete it.

Both markers are greppable contracts: `KEEP` means *this comment was argued for*, `TODO` means *this
debt has an issue*. Any other comment in a diff is a removal candidate. The budget is enforced:
`pnpm run lint:comments` (`scripts/comment-budget.mjs`) fails any file whose comment count exceeds
its baseline.

## Rethrows forward `cause`, always

`throw new Error(msg)` without `{ cause: original }` severs the chain: undici wraps every socket
failure as `TypeError: fetch failed`, and the real reason (ECONNRESET, ENOTFOUND, timeout) lives only
in the cause. Downstream logic keyed on causes — retry predicates, failure classification — silently
starves when a boundary strips it. Every rethrow passes the original error through; sanitizing the
message and preserving the chain are independent decisions. Tagged errors (`Data.TaggedError`) carry
`cause` by construction — prefer them on designed failure paths. The test pattern is fault-inject at
the boundary and assert the cause survives to the consumer
(`packages/everything-dev/tests/unit/version-manifest-deploy.test.ts`).

## Unnecessary tests

A test earns its place by pinning a behaviour the type system or a framework suite cannot pin. Delete
tests that re-test mocking scaffolding, assert framework internals, or duplicate a test at a lower
seam. Comments and tests creep in when review accepts them by default — both are deletions-first:
clean up when the file is touched, not in a dedicated cleanup PR. Duplicated test setup counts too:
one shared seed module, not one helper per spec ([`testing.md`](testing.md)).
