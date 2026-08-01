# Architecture

Living reference for how Attachment Insights is built and why. For
release history see [`CHANGELOG.md`](CHANGELOG.md); for the reasoning
and consequences behind specific decisions see
[`docs/adr/`](docs/adr/README.md).

## What this is

A YouTrack App that shows how much storage issue attachments are
consuming, broken down by file type, searchable across every project on
the instance from one place. Ships as a single widget (`MAIN_MENU_ITEM`
— a central left-sidebar entry, not nested inside a project) plus a
backend (HTTP handlers + one scheduled workflow rule).

## Goals

- Answer "what's eating our attachment storage" across the whole instance,
  not one project at a time.
- Work equally well as a small-instance on-demand scan and as a
  large-instance dashboard that doesn't re-scan everything on every visit.
- Never show a user data they couldn't already see through YouTrack itself.
- Let people actually reclaim space: search, sort by cleanup-worthiness,
  spot duplicates, delete in bulk with a confirmation step.

## Non-goals

- **Knowledge Base article attachments** — a separate REST subsystem from
  issue attachments, out of scope.
- **Exhaustive cached-mode data.** Cached mode intentionally shows bounded
  top-N slices (heaviest/stalest attachments, top duplicate groups), not a
  complete inventory — see [Known limitations](#known-limitations).
- **Per-project caching.** The cache is instance-wide only; a project
  filter always falls back to a live scan.

## Architecture

```
Widget (React, sidebar widget: app.tsx)
  │
  ├─ host.fetchYouTrack ──▶ YouTrack REST API (issues/{id}/attachments)
  │                          rides the viewer's own session
  │                          (bulk delete, project-list dropdown)
  │
  └─ HTTP ──▶ Backend handlers (global scope: src/backend/router/global/*/GET|POST)
                │
                ├─ search() / entities (@jetbrains/youtrack-scripting-api)
                │   scoped to ctx.currentUser — live-mode scans read here directly
                │
                └─ AppGlobalStorage.statsCache (extension property, JSON blob)
                     ▲
                     │ writes hourly
                     │
                   Scheduled workflow rule (src/backend/workflows/refresh-attachment-cache.ts)
                   runs as YouTrack's system user, not any real viewer
```

Two data paths, picked automatically (or overridden manually) by the
widget:

- **Live**: widget calls `global/attachments-summary` (GET), which scans
  matching issues server-side via the YouTrack scripting API's `search()`
  — not the paginated public REST API ([ADR 2](docs/adr/0002-backend-scans-via-scripting-api.md))
  — scoped to `ctx.currentUser`, and returns fresh numbers every time.
- **Cached**: the scheduled workflow rule (hourly) runs the same scan as
  the system user and writes aggregates + a 90-day history + bounded
  top-N slices to `AppGlobalStorage.statsCache`
  ([ADR 4](docs/adr/0004-cached-mode-data-model.md)). The widget reads
  that instead of re-scanning. A manual "Refresh now"
  (`global/refresh-cache`, POST) does the same computation on demand.

Bulk delete is the one feature that bypasses this app's own backend
entirely: the widget calls YouTrack's REST `DELETE` endpoint directly via
`host.fetchYouTrack`, riding the viewing user's own session, because HTTP
handlers in this framework only ever get read-only entity views
([ADR 3](docs/adr/0003-http-handlers-are-read-only.md)).

## Key design decisions

Summary table — each links to the ADR with full reasoning, alternatives
considered, and how it was verified.

| Decision | Why | ADR |
|---|---|---|
| Widget lives at `MAIN_MENU_ITEM`, not a per-project tab | The point is a cross-project view; a project-scoped tab can't show that | [0001](docs/adr/0001-widget-extension-point.md) |
| Backend scans via the scripting API's `search()`, not paginated REST | No bulk/instance-wide REST endpoint exists; server-side entity access has none of that limit | [0002](docs/adr/0002-backend-scans-via-scripting-api.md) |
| Bulk delete goes straight to YouTrack's REST API from the frontend | HTTP handlers only get read-only entities — a hard platform boundary, not a workaround | [0003](docs/adr/0003-http-handlers-are-read-only.md) |
| Cached-mode cache stores bounded top-N slices; duplicate detection compares content directly, not a hash | 4 MiB hard cap per extension-property value; JVM-hosted runtime has no `crypto` module | [0004](docs/adr/0004-cached-mode-data-model.md) |
| Cached mode gated admin-only, server-side, on both read and refresh | The scheduled job runs as YouTrack's unrestricted system user; the shared cache it writes could contain data beyond a given viewer's own permissions | [0005](docs/adr/0005-cached-mode-admin-gating.md) |
| Bulk delete gated admin-only, UI-side only | Policy restriction (bigger blast radius than one manual delete), not a new security boundary | [0006](docs/adr/0006-bulk-delete-admin-gating.md) |
| Project attachment for the scheduled workflow is a required manual step | Confirmed empirically: a project added after install was not picked up automatically | [0007](docs/adr/0007-workflow-project-attachment-manual.md) |
| Node pinned to 20 LTS; `@jetbrains/youtrack-apps-tools` pinned and re-tested on each update proposal | Node 21 breaks the build; apps-tools `0.1.3` had a peer conflict + broken ESM build that was later re-tested and found fixed | [0008](docs/adr/0008-pinned-dependency-versions.md) |
| Request fields never named `projectId`/`issueId` unless genuinely scoped to that entity | The generated API client silently rewrites the request URL based on those exact key names, regardless of handler scope | [0009](docs/adr/0009-reserved-api-field-names.md) |
| `project` filter param validated against an allow-list pattern before use | It was being spliced unescaped into a `search()` query string — not a permission bypass, but unvalidated input reaching a query interpreter | [0010](docs/adr/0010-input-validation-and-accepted-risk.md) |
| `npm run typecheck` (`tsc -b --noEmit`) gates every build | Nothing had ever run `tsc`; doing so found two dormant bugs that silently type-checked every API-derived type as `never` | [0011](docs/adr/0011-type-checking-gate.md) |

## API surface

All backend endpoints are `"global"`-scoped HTTP handlers under
`src/backend/router/global/`. None are project- or issue-scoped — see
[ADR 9](docs/adr/0009-reserved-api-field-names.md) for why request
fields must never be literally named `projectId`/`issueId` regardless of
scope.

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `global/attachments-summary` | GET | Any authenticated user; results scoped to `ctx.currentUser`'s own visibility | Live-mode scan. Optional `project` query param (validated short name), omitted = all projects. |
| `global/stats-cache` | GET | Admin only (`ADMIN_READ_APP`) — others get an empty placeholder | Reads the shared cache blob. |
| `global/refresh-cache` | POST | Admin only (`ADMIN_UPDATE_APP`) — others get an empty placeholder, no recompute | Recomputes and overwrites the shared cache. Also the manual "Refresh now" action. |
| `global/permissions` | GET | Any authenticated user | Returns `{isAdmin: boolean}` so the frontend can gate cached-mode and bulk-delete UI without a round-trip through the other endpoints. |
| *(workflow rule, not an HTTP endpoint)* `Issue.onSchedule`, hourly | — | Runs as YouTrack's system user | Same computation as `refresh-cache`, on a timer, throttled to at most once per 55 minutes via a staleness check. |

**Cache data model** — `AppGlobalStorage.statsCache`, a single JSON string
(4 MiB hard cap — [ADR 4](docs/adr/0004-cached-mode-data-model.md)):

```
{
  computedAt: number, totalSize: number, totalCount: number, issueCount: number,
  categories: [{category, count, totalSize}],
  topHeaviest: AttachmentRow[],   // top 50 by size
  topStalest: AttachmentRow[],    // top 50 by size × days-since-issue-updated
  history: [{date, totalSize, totalCount}],  // 90-day rolling, one point/day
  duplicates: [{size, count, wastedBytes, attachments: AttachmentRow[]}],  // top 20 groups
}
```

## Security model

- **Live mode is permission-scoped correctly by construction**: every scan
  calls `search(null, query, ctx.currentUser)`, and YouTrack's own
  `search()` API restricts results to what that user can see. No app-level
  logic re-implements or could accidentally bypass this.
- **Cached mode is scoped differently, deliberately**: the data in the
  shared cache was gathered by YouTrack's system workflow user (unrestricted
  permissions, non-configurable), not any real viewer — so reading or
  refreshing it is gated to admin-level users only, checked server-side on
  every request to both endpoints. See
  [ADR 5](docs/adr/0005-cached-mode-admin-gating.md).
- **Bulk delete relies on YouTrack's own permission model, not this app's**:
  delete calls go straight to YouTrack's REST API using the viewing user's
  own session, so a user without delete rights on an issue can't
  bulk-delete through this app either. On top of that, the feature is
  further restricted to admins at the UI layer as a matter of this app's
  own policy. YouTrack's own native consent prompt for destructive
  `fetchYouTrack` calls is a second, independent safety net under both of
  these. See [ADR 3](docs/adr/0003-http-handlers-are-read-only.md) and
  [ADR 6](docs/adr/0006-bulk-delete-admin-gating.md).
- **User-supplied input reaching a query interpreter is validated**: the
  `project` filter on `attachments-summary` is checked against an
  allow-list pattern before being folded into a `search()` query string —
  it can never carry arbitrary query syntax, regardless of what a caller
  sends. See [ADR 10](docs/adr/0010-input-validation-and-accepted-risk.md).
- **No credentials ship in the app bundle.** Deploy tokens live only in a
  gitignored `.env`; the workflow rule's elevated access comes from the
  platform (system user), not a stored secret.

## Known limitations

- **Cache is instance-wide, not per-project** — a project filter always
  falls back to a live scan.
- **Cached mode's lists are bounded, not exhaustive** — top 50
  heaviest/stalest, top 20 duplicate groups. The live-mode table has no
  such limit.
- **Cached mode is admin-only** ([ADR 5](docs/adr/0005-cached-mode-admin-gating.md))
  — non-admin users on very large instances always pay the full live-scan
  cost; they never get the instant cached load. A deliberate tradeoff, not
  an oversight.
- **New projects need a manual re-attach**
  ([ADR 7](docs/adr/0007-workflow-project-attachment-manual.md)) for the
  scheduled workflow to ever fire for their issues — confirmed, not
  automatic. Live mode is unaffected.
- **Workflow execution budget at real scale is unverified** — tested
  against a local instance with a handful of issues; runtime on an
  instance with thousands of issues hasn't been measured.
- **8 `npm install` advisories remain, tracked and accepted**
  ([ADR 10](docs/adr/0010-input-validation-and-accepted-risk.md)) — all
  one CVE, all inside `eslint`'s own dependency tree (devDependency-only,
  never shipped), blocked on an upstream `@eslint/eslintrc` release that
  doesn't exist yet.
