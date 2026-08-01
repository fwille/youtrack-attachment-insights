# 10. Validate input reaching a query interpreter; accept documented, low-risk gaps explicitly

Status: Accepted
Date: 2026-07-31

## Context

Two related findings from a pre-release security review:

1. `global/attachments-summary`'s `project` filter was spliced
   unescaped into a `search()` query string
   (`` `project: ${project}` ``). Not a permission bypass — `search()`
   still scopes strictly to the calling user's own visibility regardless
   of query content — but unvalidated input was reaching a query
   interpreter through what the endpoint documents as a plain
   project-short-name filter.
2. `npm audit` reported 14 advisories. Traced with `npm ls
   brace-expansion` rather than guessing from the advisory's wide
   version ranges: all 14 traced to one CVE (a `brace-expansion` DoS),
   reachable through two separate dependency paths.

## Decision

**Input validation**: validate `project` against an alphanumeric
allow-list pattern (`/^[A-Za-z][A-Za-z0-9]{0,23}$/`, matching real
YouTrack project short names) before it's used; anything else is
treated as no filter.

**Dependency risk — fix what's fixable**: one of the two `brace-expansion`
paths ran through a genuinely dead `jake` dependency pulled in via
`ejs` (only used by `ejs`'s own test suite, dead weight for every
consumer). An `ejs` version override removed it, resolving 6 of the 14
advisory paths — verified as a real fix, not cosmetic, by confirming
the Zod-schema-generation step that depends on this chain still
produces byte-identical output.

**Dependency risk — accept what isn't**: the remaining path runs through
`@eslint/eslintrc` (already on its latest release, no fix available —
the package it depends on for this hasn't shipped a compatible patched
version). Accepted as a documented, tracked gap: every affected path is
devDependency-only build/lint tooling, never shipped in the built
widget or backend, and the vulnerability requires processing an
attacker-controlled brace-expansion pattern — something that never
happens here, since this tooling only ever processes this repository's
own trusted source files. Tried forcing a global fix first (the naive
option); it broke ESLint outright. Reverted that attempt rather than
force something riskier than the gap it was meant to close.

## Consequences

Establishes the pattern for this project: validate input at any point
it reaches a query/interpreter boundary, even when the immediate
confidentiality impact is bounded by other means. Accept
upstream-blocked, low-risk gaps explicitly and in writing (with the
specific reasoning for why the risk is acceptable) rather than leaving
them unexamined or forcing a workaround that trades a known low-risk
gap for a new, higher-risk breakage.
