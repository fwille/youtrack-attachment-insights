# 8. Pinned dependency versions, re-tested rather than assumed stale

Status: Accepted
Date: 2026-07-30 (Node pin), updated 2026-07-31 (apps-tools re-test)

## Context

Two dependency issues surfaced during initial setup:

- **Node 21** (a non-LTS "Current" release) breaks the build with an
  ESM/CJS interop error loading a bundled Vite plugin
  (`SyntaxError: Named export 'youtrackApiGenerator' not found`).
  Several transitive dependencies also explicitly declare
  `engines: "18 || 20 || >=22"`, pointedly excluding 21.
- **`@jetbrains/youtrack-apps-tools@^0.1.0`** resolves to `0.1.3`, which
  had both a peer-dependency conflict with the pinned
  `@jetbrains/youtrack-workflow-types` version and a broken ESM build —
  reproduced even after satisfying the peer requirement, so not just a
  resolution artifact.

## Decision

Pin Node to 20 LTS (`app/.nvmrc`), not a caret/floating range — Node's
release model alternates LTS (even-numbered) and "Current" (odd-numbered)
releases, and ESM/CJS interop is exactly the kind of thing that changes
across "Current" releases without warning.

Pin `@jetbrains/youtrack-apps-tools` to an exact working version rather
than `^0.1.0`, with a comment explaining why — not a permanent
commitment to that exact version, but a deliberate choice to re-test
before ever bumping it.

When Dependabot later proposed bumping the pinned `apps-tools` package
(paired with the required `workflow-types` bump to satisfy its peer
dependency), re-tested rather than assuming it was still broken: ran
the full build/typecheck/lint/test pipeline plus a real deploy and
Playwright smoke test against the local instance. The ESM bug no longer
reproduced. Bumped both packages together.

## Consequences

`.github/dependabot.yml` is deliberately *not* configured to ignore
updates for either of these packages — a Dependabot bump proposal for a
deliberately-pinned package is exactly the signal to go re-test, not
something to suppress. Any future pin in this project should follow the
same pattern: pin with a comment explaining why, and re-test (don't
just reject) the next time an update is proposed.
