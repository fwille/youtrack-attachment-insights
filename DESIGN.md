# YouTrack Attachment Insights — Design Doc

Status: **v1.0.0 shipped — all planned v1 features built and hardened**
Last updated: 2026-07-31

This doc has two parts. **Overview** (below) is the current-state reference —
read this first to understand what the app is and why it's built the way it
is. **[Appendix: Chronological Build Log](#appendix-chronological-build-log)**
is the full build history, written up as it happened rather than after the
fact — read it for the *why behind the why*: platform quirks discovered,
approaches tried and abandoned, and the empirical tests behind each claim
made in the Overview. Section numbers (`§N`) in both parts refer to the
Appendix, and are stable — code comments and `README.md` link to them
directly, so don't renumber existing sections when adding new ones.

## Overview

### What this is

A YouTrack App that shows how much storage issue attachments are consuming,
broken down by file type, searchable across every project on the instance
from one place. Ships as a single widget (`MAIN_MENU_ITEM` — a central
left-sidebar entry, not nested inside a project) plus a backend (HTTP
handlers + one scheduled workflow rule).

### Goals

- Answer "what's eating our attachment storage" across the whole instance,
  not one project at a time.
- Work equally well as a small-instance on-demand scan and as a
  large-instance dashboard that doesn't re-scan everything on every visit.
- Never show a user data they couldn't already see through YouTrack itself.
- Let people actually reclaim space: search, sort by cleanup-worthiness,
  spot duplicates, delete in bulk with a confirmation step.

### Non-goals

- **Knowledge Base article attachments** — a separate REST subsystem from
  issue attachments, out of scope for v1 (§3).
- **Exhaustive cached-mode data.** Cached mode intentionally shows bounded
  top-N slices (heaviest/stalest attachments, top duplicate groups), not a
  complete inventory — see "Known limitations" below.
- **Per-project caching.** The cache is instance-wide only; a project
  filter always falls back to a live scan.

### Architecture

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
  — not the paginated public REST API (§12) — scoped to `ctx.currentUser`,
  and returns fresh numbers every time.
- **Cached**: the scheduled workflow rule (hourly, §15) runs the same scan
  as the system user and writes aggregates + a 90-day history + bounded
  top-N slices to `AppGlobalStorage.statsCache`. The widget reads that
  instead of re-scanning. A manual "Refresh now" (`global/refresh-cache`,
  POST) does the same computation on demand.

Bulk delete (§17) is the one feature that bypasses this app's own backend
entirely: the widget calls YouTrack's REST `DELETE` endpoint directly via
`host.fetchYouTrack`, riding the viewing user's own session, because HTTP
handlers in this framework only ever get read-only entity views (§17) —
there's no way to delete through our own backend at all.

### Key design decisions

Summary table — see the linked Appendix section for the full reasoning,
alternatives considered, and how each was verified.

| Decision | Why | Detail |
|---|---|---|
| Widget lives at `MAIN_MENU_ITEM`, not a per-project tab | The point is a cross-project view; a project-scoped tab can't show that | §11 |
| React + Ring UI + Vite, via the official Enhanced DX generator | Officially supported, ships typed backend routing + API client for free | §9 |
| Backend scans via the scripting API's `search()`, not paginated REST | No bulk/instance-wide REST endpoint exists; server-side entity access has none of that limit | §12 |
| Dual live/cached mode, auto-switches past 5,000 issues | Live mode doesn't scale to very large instances; cached mode's staleness is an acceptable tradeoff there | §3, §15 |
| Cached-mode cache stores bounded top-N slices, not the full attachment list | 4 MiB hard cap per extension-property value, measured empirically | §14 |
| Duplicate detection compares `base64Content` directly, not a hash | JVM-hosted runtime, no `crypto` module, and it's strictly more correct than hashing anyway | §15 |
| Bulk delete goes straight to YouTrack's REST API from the frontend | HTTP handlers only get read-only entities — this is a hard platform boundary, not a workaround | §17 |
| Cached mode gated admin-only, server-side, on both read and refresh | The scheduled job runs as YouTrack's unrestricted system user; the shared cache it writes could contain data beyond a given viewer's own permissions | §18 |
| Bulk delete gated admin-only, UI-side only | Policy restriction (bigger blast radius than one manual delete), not a new security boundary — YouTrack's own per-issue permissions and native delete-consent prompt already gate the actual REST call | §19 |
| Project attachment for the scheduled workflow is a required manual step | Confirmed empirically: a project added after install was not picked up automatically | §19 |
| `project` filter param validated against an allow-list pattern before use | It was being spliced unescaped into a `search()` query string — not a permission bypass, but unvalidated input reaching a query interpreter | §21 |
| Pure widget logic lives in `logic.ts`, separate from `app.tsx` | `app.tsx` calls `await YTApp.register()` at module scope, so it can only be imported inside the real widget iframe — never in a plain Node test | §22 |
| Backend tests import the real router/workflow files directly, with `@jetbrains/youtrack-scripting-api/*` aliased to local stubs in `vitest.config.ts` | That package only exists inside YouTrack's own runtime, not as an installable module — nothing to resolve without a stand-in | §22 |
| `ExtractRPCFromHandler` (`src/backend/types/utility.d.ts`) rewritten as small composed extractions rather than one compound conditional pattern | The generator-scaffolded original silently type-checked every API-derived type as `never` project-wide; nothing caught it because nothing ran `tsc` before §23 | §23 |
| `@jetbrains/youtrack-apps-tools` pin lifted to `0.1.3` (paired with `workflow-types@~2026.2.0`) | Re-tested rather than assumed still-broken when Dependabot proposed it; the ESM build bug that justified the original §9 pin no longer reproduces | §24 |

### API surface

All backend endpoints are `"global"`-scoped HTTP handlers under
`src/backend/router/global/`. None are project- or issue-scoped — see §16
for why request fields must never be literally named `projectId`/`issueId`
regardless of scope.

| Endpoint | Method | Auth | Purpose |
|---|---|---|---|
| `global/attachments-summary` | GET | Any authenticated user; results scoped to `ctx.currentUser`'s own visibility | Live-mode scan. Optional `project` query param (validated short name), omitted = all projects. |
| `global/stats-cache` | GET | Admin only (`ADMIN_READ_APP`) — others get an empty placeholder | Reads the shared cache blob. |
| `global/refresh-cache` | POST | Admin only (`ADMIN_UPDATE_APP`) — others get an empty placeholder, no recompute | Recomputes and overwrites the shared cache. Also the manual "Refresh now" action. |
| `global/permissions` | GET | Any authenticated user | Returns `{isAdmin: boolean}` so the frontend can gate cached-mode and bulk-delete UI without a round-trip through the other endpoints. |
| *(workflow rule, not an HTTP endpoint)* `Issue.onSchedule`, hourly | — | Runs as YouTrack's system user | Same computation as `refresh-cache`, on a timer, throttled to at most once per 55 minutes via a staleness check. |

**Cache data model** — `AppGlobalStorage.statsCache`, a single JSON string
(4 MiB hard cap, §14):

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

### Security model

- **Live mode is permission-scoped correctly by construction**: every scan
  calls `search(null, query, ctx.currentUser)`, and YouTrack's own
  `search()` API restricts results to what that user can see. No app-level
  logic re-implements or could accidentally bypass this.
- **Cached mode is scoped differently, deliberately**: the data in the
  shared cache was gathered by YouTrack's system workflow user (which per
  JetBrains' own docs has unrestricted permissions, non-configurable), not
  any real viewer — so reading or refreshing it is gated to admin-level
  users only, checked server-side via `User.hasPermission('ADMIN_READ_APP'
  | 'ADMIN_UPDATE_APP')` on every request to both endpoints (§18). This is
  a real security boundary: hiding the UI alone would not have stopped a
  direct API call from a non-admin.
- **Bulk delete relies on YouTrack's own permission model, not this app's**:
  delete calls go straight to YouTrack's REST API using the viewing user's
  own session (`host.fetchYouTrack`), so a user without delete rights on an
  issue can't bulk-delete through this app either — the same as a manual
  delete. On top of that, the feature is further restricted to admins at
  the UI layer only (§19) as a matter of this app's own policy (bulk,
  cross-project deletion is a bigger blast radius than one manual delete),
  not because the underlying action was otherwise unsafe. YouTrack's own
  native consent prompt for destructive `fetchYouTrack` calls (§17) is a
  second, independent safety net under both of these.
- **User-supplied input reaching a query interpreter is validated**: the
  `project` filter on `attachments-summary` is checked against an
  allow-list pattern before being folded into a `search()` query string
  (§21) — it can never carry arbitrary query syntax, regardless of what a
  caller sends.
- **No credentials ship in the app bundle.** Deploy tokens live only in a
  gitignored `.env`; the workflow rule's elevated access comes from the
  platform (system user), not a stored secret (§15 — an alternative that
  *would* have required shipping a token was considered and rejected for
  exactly this reason).

### Known limitations

- **Cache is instance-wide, not per-project** — a project filter always
  falls back to a live scan.
- **Cached mode's lists are bounded, not exhaustive** — top 50
  heaviest/stalest, top 20 duplicate groups. The live-mode table has no
  such limit.
- **Cached mode is admin-only** (§18) — non-admin users on very large
  instances always pay the full live-scan cost; they never get the
  instant cached load. A deliberate tradeoff, not an oversight.
- **New projects need a manual re-attach** (§19) for the scheduled
  workflow to ever fire for their issues — confirmed, not automatic. Live
  mode is unaffected.
- **Workflow execution budget at real scale is unverified** — tested
  against a local instance with a handful of issues; runtime on an
  instance with thousands of issues hasn't been measured.
- ~~No LICENSE file~~ **Resolved** — MIT, added in §20's follow-up.
- **8 `npm install` advisories remain, tracked and accepted** (§21) — all
  one CVE, all inside `eslint`'s own dependency tree (devDependency-only,
  never shipped), blocked on an upstream `@eslint/eslintrc` release that
  doesn't exist yet.

---

## Appendix: Chronological Build Log

The rest of this document is the unedited build history: platform facts as
they were discovered, decisions as they were made (including ones later
superseded — left in rather than deleted, with a note pointing to whatever
replaced them), and the empirical tests behind each one. The Overview above
is the distilled current-state result of everything below.

### 1. Goal

A YouTrack App that shows how much storage is consumed by issue attachments,
broken down by file type/category, and lets you search across attachments.

### 2. Platform facts (from YouTrack REST API / Apps docs)

- Attachment fields available: `name`, `size` (bytes), `mimeType`,
  `extension`, `author`, `created`/`updated`, `url`, `metaData` (image
  dimensions). All read-only except on upload.
- **No bulk/instance-wide attachment endpoint.** Must iterate:
  `GET /api/issues?query=...&fields=id,attachments(size,mimeType,name,extension)`
  with `$top`/`$skip` paging (default page size ~42, tunable via instance
  "max issues to export" setting).
- Articles (Knowledge Base) have their own separate endpoint
  (`/api/articles/{id}/attachments`) — **out of scope for v1** (see §3).
- YouTrack Apps are widget packages (manifest + JS/TS) embedded at
  extension points (e.g. `PROJECT_TAB`, `ADMINISTRATION_MENU_ITEM`).
  Widgets run client-side inside the YouTrack UI using an app-provided
  authenticated fetch helper (`host.fetchYouTrack(...)`) — no manual token
  handling needed, works the same on cloud or self-hosted.
- Apps can also ship **workflow scripts** that run server-side inside
  YouTrack (own scripting API, not REST) — used here for scheduled
  background computation.

### 3. Decisions made so far

| Topic | Decision |
|---|---|
| App shape | YouTrack App (embedded widget), not standalone web app or CLI |
| Extension point | ~~Project settings tab (`PROJECT_SETTINGS`)~~ **Superseded, see §12**: `MAIN_MENU_ITEM` — central left-sidebar entry, instance-wide, with an in-app project filter (defaults to all projects) rather than being scoped by extension point. |
| Scope | **Issue attachments only.** KB article attachments explicitly out of scope for v1 — revisit later since articles aren't project-scoped. |
| YouTrack hosting | Self-hosted instance |
| Data freshness | Dual-mode, auto-detected: small projects scan live on load; large projects (default threshold ~5,000 issues, configurable) use a scheduled workflow script that pre-computes and caches stats. User can pick mode manually too. |
| Feature set (v1) | Storage-by-type charts (bar/doughnut), searchable/filterable attachment table, growth-over-time charts (7d/30d/90d), bulk delete, PNG/PDF export |
| Categorization | Default ~8 categories: images, documents, archives, video, audio, spreadsheets, code, other — mapped from extension + MIME type. Full extension table TBD (§5 open item). |
| Tech stack | ~~Vue 3 + TypeScript + Vite~~ **Superseded, see §9**: React 18 + Ring UI + Vite, via the official `@jetbrains/create-youtrack-app` generator (Enhanced DX/TypeScript mode) |
| Project location | `~/projects/youtrack-attachment-insights` (WSL Ubuntu), git initialized |

### 4. Platform facts, round 2 (storage / deployment / permissions)

- **App storage options** (no documented size/quota limits found, needs
  live-testing to confirm practical ceilings):
  - `host.storage` — browser-local, per-user, shared across widgets in the
    app. Not suitable for our cache (needs to be shared across users).
  - **Extension properties** — server-side, attached to an entity
    (issue/article/project/user/etc). Could attach cache data to the
    **project** entity — natural fit for our per-project cache.
  - **App global storage** — server-side, app-level (not tied to an
    entity). Alternative/complement to extension properties for
    instance-wide settings (e.g. cache threshold config).
  - → Leaning: project stats cache via extension properties on the
    project entity; app-level settings (threshold, mode) via app global
    storage. To be confirmed once we're in the SDK and can check practical
    payload size limits.
- **Scaffolding**: official generator exists —
  `npm create @jetbrains/youtrack-app@latest`. Use this instead of hand-rolling
  the manifest/build setup.
- **Deployment**: manual ZIP upload (needs Update Project or Low-level Admin
  Write permission) or CLI deploy using a permanent token for an account
  with Update Project permission. No JetBrains Marketplace install for us
  since that requires the instance to reach the internet and this is a
  personal/internal tool — manual/CLI deploy is the path.
- **Workflow script execution budget**: JetBrains docs don't publish hard
  numbers. Treat as **empirical** — validate against your actual
  self-hosted instance during prototyping (§26 step 5) rather than assuming
  numbers from docs. A defensive pattern (e.g. round-robin scheduling across
  projects rather than scanning everything on every run) is likely
  warranted regardless of the exact limit.

### 5. Decisions, round 3 (search / delete / history)

| Topic | Decision |
|---|---|
| Search/filter fields | Filename (substring/fuzzy), file type/category, uploader, date range, size range, and which issue it's attached to. Filter index needs to carry all of these per attachment row. |
| Bulk delete | **Kept in v1**, with dry-run preview (shows exactly what will be deleted) + explicit confirmation step before committing. |
| Growth history retention | 90 days rolling, daily snapshots, oldest auto-pruned past 90 days. 7d/30d/90d toggle in UI. |

### 6. Differentiating features (v1)

Beyond the baseline dashboard/search/delete feature set, three additions,
roughly in order of cost:

- **Per-uploader attribution view** — "who's driving storage growth,"
  grouped by attachment `author`. Cheap: the field is already fetched with
  every attachment, this is just a groupby/aggregation on data we already
  have. Works in both live and cached mode.

- **Staleness-ranked cleanup list** — a dedicated view ranking attachments
  by `size × time-since-issue-last-activity` (using issue `updated`
  timestamp, already fetched alongside attachments) instead of a flat
  table. Gives the planned bulk-delete feature an actual starting point
  ("review these first") rather than requiring manual sort/hunt. Cheap:
  computed client-side from existing data, no new API calls. Works in both
  modes.

- **Duplicate detection (content hash)** — find identical files re-uploaded
  across different issues. **Cost problem**: the REST API does not expose
  a content hash for attachments, so detecting true duplicates means
  downloading attachment bytes to hash them (e.g. SHA-256). Not viable in
  live mode (would mean downloading every attachment's content on every
  dashboard load, from the browser). Decisions:
  - **Cached-mode-only feature**: hashing happens inside the background
    workflow script (server-side, already the place where the expensive
    scan happens), not in the browser widget.
  - **Two-phase to bound cost**: first pass groups attachments by cheap
    signal (`size` + `name`, or `size` + `mimeType`) as duplicate
    *candidates*; only candidate-group files get downloaded and hashed to
    confirm true duplicates. Avoids hashing the entire attachment corpus.
  - Needs validation during prototyping: whether YouTrack's workflow
    script API can fetch attachment content server-side directly, or
    whether it has to go through the same REST download URL (affects
    feasibility/cost inside the script execution budget — see §7 below).
  - Not available in live mode at all — UI needs to communicate that
    clearly (e.g. duplicate tab disabled/greyed out with an explanation
    when in live mode).

### 7. Still open (lower priority — resolve during implementation, not blocking scaffolding)

- **Cache storage mechanism**: extension properties (project entity) vs app
  global storage — needs live-testing against the actual self-hosted
  instance to confirm practical payload size limits before locking in the
  schema (see §4).
- **Workflow script execution budget**: no hard numbers in docs; validate
  empirically once prototyping against the real instance (§26 step 5).

### 8. Visual direction (v1)

Starting point was a moodboard the user shared: dark, near-black cards,
generous rounded corners, gradient-filled donut/area charts, vibrant
multi-hue accents, sparkline-style small multiples. Mocked up a translation
of that direction and got sign-off on it:
[mockup](https://claude.ai/code/artifact/abc134ea-e11f-4f21-8f64-31ea5f5f9474)
(toggleable dark/light).

**Kept from the moodboard**: dark-first near-black surface, rounded cards,
hairline borders, a hero stat tile with a ring accent + sparkline trend.

**Deliberately changed, and why**:
- **Gradient/glow fills → flat validated colors.** Decorative gradients
  don't read as data-accurate at a glance. Uses a colorblind-safe 8-hue
  categorical palette, one hue per attachment category (images, documents,
  archives, video, audio, spreadsheets, code, other), validated for
  contrast in both light and dark.
- **Wall of donuts → one ring + a horizontal bar chart.** Multiple donuts
  are hard to compare against each other — exactly the wrong shape for
  "storage split by type." Bars sort/compare cleanly; the ring is reserved
  for exactly one stat tile ("largest category"), not repeated per metric.
- **Filenames/IDs render in monospace** (nod to the filesystem/YouTrack
  subject, keeps size columns aligned); everything else uses the system UI
  font stack rather than a custom webfont, so the widget feels native
  sitting inside YouTrack's own iframe/chrome rather than like a foreign
  popup.

**Token system** (see mockup source for full values): light surface
`#fcfcfb` / dark `#1a1a19`, page plane `#f9f9f7` / `#0d0d0d`, brand accent =
categorical slot 1 blue (`#2a78d6` light / `#3987e5` dark) doubling as the
sequential hue for the growth chart. Full categorical/status palette
matches the dataviz reference palette. Theme resolves from
`prefers-color-scheme` by default with an explicit in-widget toggle
override (no YouTrack Host API theme signal exists to piggyback on — see
§4).

Layout concept: stat row (hero total + 2 compact tiles) → two-column charts
row (category bar chart | growth area chart with 7/30/90d filter pills) →
searchable/filterable attachments table, previewing the staleness badge and
per-uploader avatar features from §6.

### 9. Scaffolding (done)

Ran the official generator, `@jetbrains/create-youtrack-app`, which turned
out to use a different stack than originally planned in §3 — corrected
here rather than hand-rolling Vue tooling from scratch:

- **Stack is React 18 + Ring UI (JetBrains' own design system) + Vite**,
  not Vue. Chosen over hand-rolling Vue tooling: officially supported,
  Apache-2.0 licensed, and the generator's "Enhanced DX" TypeScript mode
  also wires up typed backend HTTP handlers (file-based routing under
  `src/backend/router/`), Zod request/response validation, a type-safe
  generated API client, and sample workflow-script patterns — all
  directly useful for the cached/workflow-script mode planned in §3/§15.
- **Extension point is `PROJECT_SETTINGS`**, not `PROJECT_TAB` as
  originally assumed from a web search result — the generator's own valid
  extension-point list doesn't include `PROJECT_TAB` at all. Corrected in
  §3.
- App lives at `app/` (sibling to this doc). Generated via the CLI's
  non-interactive args path (`init enhanced-dx --appName ... --cwd .`),
  then a second `widget --key attachment-insights --extension-point
  PROJECT_SETTINGS ...` call added our real widget; the generator's
  default demo widget (`enhanced-dx`, `MAIN_MENU_ITEM`) was deleted
  (directory + manifest entry) since we only want the one widget.
- Generator's example backend files (`src/backend/router/*/demo`,
  `global/echo`, `issue/details`) and the `enableFeature`
  settings-schema placeholder / `customNote` extension property they used
  were initially left in place as "harmless reference." They weren't
  harmless enough to leave for a 1.0 release — removed in the §21
  pre-release cleanup once nothing else in the app depended on them.
  **The workflow/ai-tools/sla samples were not harmless even at the
  time** — `vite.config.backend.ts`'s `youtrackBackendBundles([...])`
  auto-bundles *everything* under `src/backend/workflows/`, `ai-tools/`,
  and `sla/` into live, deployed workflow rules on upload. The sample
  `issue-state.ts` defines an `Issue.stateMachine` rule requiring a
  `State` field with `Open`/`In Progress`/`Resolved` values — this is what
  forced adding those states to the Demo project after the first upload
  (found via live testing, not anticipated). **Fix**: deleted all four
  workflow samples (`issue-state.ts`, `apply-template.ts`,
  `notify-on-change.ts`, `weekly-digest.ts`), deleted `ai-tools/` and
  `sla/` entirely (unrelated to this app), removed their now-dangling
  entries from `youtrackBackendBundles([...])`, and re-uploaded. Kept
  `src/backend/requirements.ts` (generic empty placeholder, no rules of
  its own) and the empty `src/backend/workflows/` directory — that's where
  the real background cache/duplicate-detection job (§15) went.

**Environment gotchas hit and fixed** (for future reference — these will
resurface on a fresh machine if skipped):
- **Node v21 (non-LTS) broke the build** with an ESM/CJS interop error
  loading `@jetbrains/youtrack-apps-tools`'s backend Vite plugin bundle
  (`SyntaxError: Named export 'youtrackApiGenerator' not found`, from
  Node's `cjs-module-lexer` failing to detect named exports in that
  package's dist output). Several transitive deps also explicitly declare
  `engines: "18 || 20 || >=22"` — Node 21 pointedly excluded. **Fix**:
  installed Node 20 LTS via `nvm` and added `app/.nvmrc` (`20`) so this
  doesn't recur silently.
- ~~**`@jetbrains/youtrack-apps-tools@^0.1.0` resolves to `0.1.3`**, which
  both (a) has a peer-dependency conflict with the generator's own pinned
  `@jetbrains/youtrack-workflow-types@~2026.1.0` (0.1.3 wants
  `>=2026.2.0`), and (b) has the broken ESM build above — reproduced even
  after bumping the workflow-types pin to satisfy the peer requirement, so
  it's not just a peer-resolution artifact. **Fix**: pinned
  `@jetbrains/youtrack-apps-tools` to the exact working version `0.1.1`
  (compatible peer range `>=2026.1.0`, no ESM issue) in
  `app/package.json`.~~ **Re-tested and resolved, see §24**: bumped to
  `0.1.3` (paired with `workflow-types@~2026.2.0` to satisfy the peer
  requirement) once Dependabot flagged it; the ESM bug no longer
  reproduces.
- `npm install` reports 14 high-severity advisories — **triaged in §21**,
  not left unexamined.

Verified: `npm run lint:fix` clean, `npm run build` succeeds end-to-end
(backend bundle, frontend bundle, manifest validation all pass).

### 10. Local YouTrack instance (done)

Docker Compose set up at `local-youtrack/docker-compose.yml`, sibling to
`app/`:
- Image `jetbrains/youtrack:2026.2.17765` (current at time of writing).
- Named volumes (`youtrack-data`/`conf`/`logs`/`backups`) rather than host
  bind mounts — sidesteps the container's non-root `13001:13001` user
  needing matching host-directory permissions, which is fiddlier under
  WSL.
- **Host port 8090** (not the image's default-suggested 8080 — that port
  is already used by an unrelated local project's container on this
  machine). `youtrack.baseUrl` env var set to match:
  `http://localhost:8090`.
- Confirmed running and responding (`HTTP 200` from `curl
  http://localhost:8090`).
- `app/.env`'s `YOUTRACK_HOST` updated to `http://localhost:8090` to match
  (`YOUTRACK_TOKEN` now a real local permanent token — see §12).

### 11. Widget location: central sidebar, not project tab

After first hands-on use, decided the `PROJECT_SETTINGS` tab (§3/§9)
wasn't the right home: the whole point is a cross-project view ("storage
taken by attachment... across projects"), and a per-project settings tab
can't show that without navigating into each project separately.

- **Switched extension point to `MAIN_MENU_ITEM`** — a central left-sidebar
  entry, instance-wide rather than nested inside one project's settings.
  Since no real feature UI existed yet (still the generator's demo stub),
  this was a one-line `manifest.json` change (`extensionPoint`), not a
  regeneration — the widget's frontend files don't depend on which
  extension point they're mounted at.
- **Decided against running both** a global sidebar widget and a
  project-settings-tab widget (the generator supports multiple widgets
  per app). Single dashboard with an in-app project filter (default: all
  projects; can narrow to one) covers both the cross-project and
  single-project use cases without maintaining two separate widget UIs.
  Revisit only if a genuine need for a *project-embedded* view emerges
  later — easy to add back, since it's just another `widget add` call.
- Rebuilt and re-uploaded; app now appears in the central sidebar rather
  than under any project's Settings.

### 12. Live data-path prototype (done) — corrects §2's REST-only assumption

Built the first real backend endpoint and wired the widget to it, scoped
strictly to "prove the data path end-to-end," not final UI. Surfaced a
platform fact that changes the plan for the better, plus a real bundler bug.

**Backend can bypass the REST API entirely.** §2 assumed the only option
was paginated `GET /api/issues?...` calls (no bulk endpoint, ~42/page).
That's true for a *browser-side* widget calling REST directly, but backend
HTTP handlers run server-side inside YouTrack itself and get direct access
to `@jetbrains/youtrack-scripting-api/entities` and `/search` — the same
API workflow scripts use:
- `search(folder, query, user)` from the `search` module returns a `Set<Issue>`
  matching a query, `folder: null` meaning instance-wide ("Everything"),
  respecting the calling user's permissions. No `$top`/`$skip` paging
  concerns — it's in-process entity access, not a REST round-trip.
- `Issue.attachments` is a `Set<IssueAttachment>` directly on the entity;
  `IssueAttachment`/`PersistentFile` expose `size`, `mimeType`, `extension`,
  `name`, `author`, `created` directly — no separate REST call per issue.
- **Resolves the §6 duplicate-detection open question**: `IssueAttachment`
  also exposes `content` (`ArrayBuffer`/`Uint8Array`) and `base64Content`
  directly — attachment bytes are available server-side with no REST
  download round-trip at all. Hashing for duplicate detection can happen
  in-process during the same scan.
- Practical implication: the "live mode" scan doesn't need the widget to
  hold or send a token — it calls our own backend endpoint, which does the
  real work server-side. Project scoping is just a `project: <shortName>`
  clause folded into the search query string (simpler and more debuggable
  than trying to pass a `Project` entity as the search `folder` — the
  published type declares `folder: WatchFolder | null`, and `Project`
  doesn't extend `WatchFolder` despite the official JSDoc example passing
  a project there; sidestepped rather than fighting the type).
- Built `global/attachments-summary` (`src/backend/router/global/attachments-summary/GET.ts`):
  optional `projectId` query param (short name; omitted = all projects),
  returns total size/count, issue count, and a per-category breakdown.
  Confirmed against Demo project's real data via direct curl to
  `<host>/api/extensionEndpoints/attachment-insights/global/attachments-summary`
  (the documented external-call URL pattern:
  `<host>/api/extensionEndpoints/<app>/<scope-bundle>/<endpoint-path>`).

**Real bundler bug found and worked around**: the backend router-bundling
plugin (`youtrackRouter()`, assembles per-scope bundles like `dist/global.js`
from all `src/backend/router/<scope>/**/*.ts` files) does not do a normal
module bundle — inspecting the built output showed it carries forward
top-level `function` declarations but **silently drops top-level `const`
data** (lookup objects/arrays), even within the same file, causing a
`ReferenceError` at runtime with no build-time warning. **Rule for all
future backend router handler files**: any lookup table/data must be
declared *inside* a function body, never at module scope. (First hit this
trying to share `src/common/attachment-category.ts` across backend and
frontend — the import itself wasn't the problem, module-scope `const` was;
the shared file was deleted since the categorization logic now lives
inlined in the endpoint and the frontend doesn't need its own copy, since
it just renders whatever the backend already categorized.)

Confirmed working end-to-end: widget in the central sidebar (§11) calls
`api.global['attachments-summary'].GET({})` on mount and renders a raw
table — real numbers back from local Demo project (2 attachments, 1 issue,
~573 KB, both categorized as `images`).

### 13. Live-mode dashboard (done)

Built the real dashboard, replacing the raw-table prototype from §12, using
the visual direction from §8 (dark/light tokens, categorical palette,
horizontal bar chart over donuts, monospace filenames):

- **Stat row**: total storage, issues-with-attachments count, largest
  category. (No growth/delta sparkline yet — that needs history snapshots,
  which only exist once cached mode ships, §15.)
- **Storage bar chart**, toggleable **by type** or **by uploader** — the
  uploader grouping is the per-uploader-attribution differentiator (§6),
  computed client-side from the same attachment list the backend already
  returns (no extra endpoint needed).
- **Attachment table**: search (filename/issue/uploader), category filter
  pills, sort by size / "cleanup candidates" (the staleness-ranking
  differentiator, §6 — `size × days-since-issue-last-activity`, computed
  client-side from `issueUpdated`) / newest. Stale badge past 90 days.
- **Project filter** dropdown, populated via `host.fetchYouTrack('admin/projects?...')`
  directly (simple enough not to need a dedicated backend endpoint).
- One layout fix after first real-browser look: the mockup's `max-width:
  1100px` (sized for a centered artifact card) was fighting the actual
  available space — `MAIN_MENU_ITEM` gives a full page, not a card, so the
  widget now fills it (`width: 100%` + padding, no max-width cap).

### 14. Cache-limits probe (done) — locks in the §7 cache schema

Tested the two open unknowns from §7 empirically rather than guessing from
docs (which don't publish either number):

- **Extension-property payload limit: found, hard number.** Wrote a scratch
  endpoint that stored increasing string sizes in an `AppGlobalStorage`
  extension property (`entityType: "AppGlobalStorage"` in
  `entity-extensions.json` — not in the generator CLI's own validated
  target list or the `apps.d.ts` type union, but works and is exactly what
  the generated `ctx.globalStorage.extensionProperties` type is built
  from). Result: **1,000 KB write succeeded; 5,000 KB failed** with
  `ByteIterable length is greater than max allowed size of 4194304 bytes` —
  a clean, precise **4 MiB (4,194,304 byte) hard cap per property**. A
  failed write does *not* clobber the previously stored value (confirmed:
  read-back after the failed 5000 KB write still returned the last
  successful 1000 KB value) — safe to attempt a write speculatively.
  Scratch endpoints and test property removed after the finding.
- **Workflow script execution budget: still unverified.** No cheap way to
  test this without an actual scheduled rule running against a real
  cron trigger over time — deferred to when the real background job is
  built (§15), where it'll surface naturally rather than needing a
  separate synthetic test.

**Cache schema decision, informed by the 4 MiB finding**: aggregates and
history are cheap and safe to store directly (category totals: 8 small
numbers; 90 days of daily snapshots at that size: tens of KB, nowhere near
the cap). The **full per-attachment row list is the risk** — thousands of
attachments as JSON rows (name, issue, uploader, size, timestamps) could
plausibly exceed 4 MiB on a large instance. Decision: cached mode stores
aggregates + growth history + **curated bounded slices** (e.g. top-N
heaviest, oldest, stalest), not the complete attachment list. The full
searchable table either stays live in cached-mode-with-a-custom-query
(scoped, bounded results) or the per-project-scan re-runs on demand rather
than being fully pre-cached — exact split to be decided when building §15.

### 15. Cached mode (done)

Built the scheduled workflow + manual refresh + frontend integration, using
the bounded-slice schema locked in at §14.

**Platform discovery: workflow rules can write to `ctx.globalStorage`,
undocumented.** `globalStorage` doesn't appear anywhere in
`@jetbrains/youtrack-workflow-types` — only in our own generator's
HTTP-handler-specific `Ctx` type. Reasoned through an alternative (workflow
rule makes an outbound HTTP call to our own already-working `refresh-cache`
endpoint via the `http` module's `Connection`/`bearerAuth`) but that would
mean shipping a live permanent token inside the deployed app bundle —
rejected as a real credential-exposure risk, not just inelegant. Tested the
direct route empirically instead: a throwaway scheduled rule tried
`(ctx as any).globalStorage.extensionProperties.statsCache = ...` and it
**worked** — confirmed by reading the value back via the existing `GET
stats-cache` endpoint a minute later. Same pattern as the `AppGlobalStorage`
entityType finding in §14: the real capability exceeds what the type
package documents. Cast through `any` with a comment explaining why, since
there's no typed alternative.

**`Issue.onSchedule` fires per matching issue, not once globally** — a
real gotcha worth flagging for future workflow-rule work. `search`
determines which issues the *rule* fires for, and `action` runs once per
match on every cron tick (confirmed via the JetBrains docs' own example:
"Log IDs of major issues every 5 seconds" logs once per matching issue).
There's no "just run this once on a schedule" primitive. Used `search: ''`
(matches all issues) as a generic tick source, with the `action` doing a
cheap staleness check first (reads the cache's `computedAt`, no-ops if
under 55 minutes old) so the expensive full scan only actually runs once
per effective interval regardless of how many issues exist. In a large
instance this means the *cheap* no-op path runs once per issue per tick —
untested at scale locally (only 1 issue in Demo project), flagged as the
still-open part of the workflow-execution-budget question.

**Verified empirically** (temporarily set cron to every minute and the
staleness threshold to 0, to force real execution without waiting an
hour): the scheduled rule successfully ran the *full* compute-and-cache
logic (not just a trivial probe) and produced a fresh `computedAt`,
confirming the scheduled path works end-to-end before reverting both back
to their real values (hourly cron, 55-minute throttle).

**Built**:
- `entity-extensions.json`: `AppGlobalStorage.statsCache` (JSON string).
- `global/refresh-cache` (POST): full scan (same `search`/categorize logic
  as `attachments-summary`, duplicated per the §12 bundler constraint) →
  computes aggregates + top-50-heaviest + top-50-stalest (by
  `size × staleness`) → writes to `statsCache` → returns the result. Doubles
  as the manual "Refresh now" trigger.
- `global/stats-cache` (GET): reads and returns the cached blob; returns a
  zeroed placeholder (`computedAt: 0`) if nothing's been cached yet, so the
  frontend can distinguish "no cache" from "empty instance."
- `src/backend/workflows/refresh-attachment-cache.ts`: the scheduled rule
  described above.
- **Frontend**: `Live`/`Cached` toggle (only shown once a cache exists),
  auto-selects `cached` when `projectId` is unset ("all projects") and the
  cache's `issueCount` exceeds 5,000 (the threshold from §3); a specific
  project filter always forces `live` (cache is instance-wide only, per
  §14's schema decision). Cache banner shows staleness ("updated Xm ago")
  and a manual refresh button. Table/chart components made source-agnostic
  (`DisplayData` shape) so they render identically whether fed live-scan
  results or the cached bounded-slice union — cached mode's uploader
  breakdown and table are honestly captioned as "top tracked attachments,
  not the full corpus."
- Refactored `app.tsx` into smaller components (`Header`, `CacheBanner`,
  `StatRow`, `StorageChart`, `AttachmentsTable`) partway through — not
  optional polish, ESLint's cyclomatic-complexity rule (max 15) failed the
  build on the single-component version at a complexity of 30.

**Growth-history snapshots** (90-day rolling, §5) added as a `history:
HistoryPoint[]` field inside the same `statsCache` blob rather than a
separate extension property — at 90 daily points of `{date, totalSize,
totalCount}` the whole thing is still tens of KB, nowhere near the 4 MiB
cap (§14), so no reason to split it. `upsertHistory()` (duplicated across
`refresh-cache/POST.ts` and the workflow script, same bundler constraint
as everything else here) replaces today's entry rather than appending —
safe to call from both the hourly schedule and manual refresh without
creating duplicate same-day points — and prunes anything older than 90
days. Verified via repeated manual refreshes today: history stayed at one
entry, not one-per-call. Frontend: `GrowthChart`, a hand-rolled SVG
area+line chart (7d/30d/90d range pills) shown only in cached mode — needs
`app.tsx` refactored further (`CachedModeExtras` wrapper) to keep
`AppComponent`'s complexity under the same ESLint cap.

**Duplicate detection** (cached-mode-only, §6) implemented as planned —
content comparison rather than a real hash. Reconsidered the §6 plan's
"SHA-256" framing once actually implementing it: YouTrack's workflow/app
JS runtime is JVM-hosted (confirmed indirectly — the §14 storage-limit
error message, "ByteIterable length is greater than max allowed size," is
Java/Xodus terminology), not Node.js, so Node's `crypto` module isn't
available, and a from-scratch JS hash implementation would need its own
lookup tables — right back into the module-scope-`const`-gets-dropped
bundler bug (§12) for no real benefit. `IssueAttachment.base64Content` is
already a direct string; comparing it for exact equality within a
same-size bucket is strictly *more* correct than hashing (zero collision
risk) and needs no library at all. Two-phase cost control as planned:
group by exact `size` first (cheap, already have it from the main scan),
only touch `.base64Content` — the expensive part, since it pulls full
attachment bytes — for attachments that land in a size-bucket with more
than one member. Verified for real, not just against an empty case:
downloaded an existing test attachment via the REST API, re-uploaded its
exact bytes as a new attachment on the same issue, refreshed the cache,
and confirmed the pair was correctly grouped (`wastedBytes` computed
correctly) while the third, differently-sized attachment was correctly
left out. Response bounded to the top 20 groups by `wastedBytes`. Left the
test duplicate attachment on Demo project as a visible example in the UI.

### 16. Real bug found by actual use: `projectId` is a magic field name

User-reported: switching the project filter dropdown to "Demo project" in
the browser showed "Error: Unknown error." Every prior test of the project
filter went through direct curl against the backend endpoint, or the
"All projects" default — the frontend API client's project-filtered path
had never actually been exercised end-to-end before a real person clicked
the dropdown.

Root cause, found by reading `@jetbrains/youtrack-apps-tools/dx/api`'s
`routeApiCall` source directly: the generated client treats a request
object containing a **`projectId`** key as a signal to rewrite the call
onto a project-scoped URL (`admin/projects/{id}/extensionEndpoints/...`),
*regardless of the handler's actual declared scope*. This is correct and
intentional for genuinely `"project"`-scoped handlers (matches the
documented URL pattern from §3) — but `global/attachments-summary` is
`"global"`-scoped, so the client silently rewrote every project-filtered
request onto the wrong URL. Same reserved-name trap exists for `issueId`.
The resulting failure wasn't a proper `Error` instance, which is why the
UI's generic catch-all fallback ("Unknown error") fired instead of
anything more specific.

**Fix**: renamed the field from `projectId` to `project` in
`AttachmentsSummaryReq`, `ctx.request.getParameter(...)`, and the
frontend's call site. Verified via curl with the new parameter name.
**Lesson for any future endpoint**: never name a request field `projectId`
or `issueId` unless the handler is genuinely scoped to that entity — the
API client's magic routing isn't optional or configurable per-call.

### 17. Bulk delete (done) — a platform constraint that changed the design

Started by trying the obvious approach: a backend HTTP handler that finds
the attachment via the scripting API (`Issue.findById(...)`) and removes
it from `issue.attachments` (a `Set<IssueAttachment>`, which exposes a
generic `.delete(element)` per the `Set<T>` interface — same collection
type used everywhere else in this codebase). Tested against a disposable
attachment before touching anything real, per the pattern all session:

```
{"error": "...invokeMember (remove) on jetbrains.youtrack.scripts.wrappers.
ImmutableIterableWrapper@... failed due to: Unknown identifier: remove"}
```

**Real constraint, not a fluke**: entities fetched inside an HTTP handler
are read-only, full stop. Tested the obvious follow-up hypothesis too —
that an *issue-scoped* handler (`ctx.issue`, provided directly by the
framework rather than looked up via `Issue.findById`) might carry a real
edit transaction the way a workflow rule's triggering entity does. Same
error. So this isn't about global vs. issue scope; it's that HTTP
handlers, regardless of scope, never get a mutable entity — only workflow
rules (which fire in response to an actual edit and commit as part of
that transaction) do. Genuinely different from every other backend
capability discovered this session (`ctx.globalStorage`, `IssueAttachment.content`,
the `AppGlobalStorage` entityType) — those were all *undocumented but
real*; this is a *hard boundary* the types just don't bother stating.

**Fix, and arguably the more correct design anyway**: skip the backend
entirely. Delete via the plain REST API
(`DELETE /api/issues/{issueId}/attachments/{id}`), called directly from
the frontend with `host.fetchYouTrack` — the same helper already used for
the project-filter dropdown. This rides the *viewing user's own YouTrack
session*, not an app-level credential, so YouTrack's own permission model
applies exactly as it would for a manual delete: a user without delete
rights on an issue can't bulk-delete through this app either. Confirmed
via a real REST `DELETE` call against a disposable test attachment before
building any UI around it (file removed, the other two on that issue
untouched).

One field mismatch to route around: the REST API's attachment `id` (e.g.
`"12-2"`) isn't the same identifier the scripting-api entities expose
(which don't cleanly expose a REST-shaped id at all), so `AttachmentRow`
can't carry a ready-to-use id from the backend scan. The frontend resolves
it at delete time instead: group selected rows by issue, fetch
`issues/{issueId}/attachments?fields=id,name,created` once per issue,
match by `name`+`created`, then `DELETE` each match.

**Unexpected bonus discovered during testing**: YouTrack itself gates
outbound `DELETE` calls apps make via `fetchYouTrack` behind its own
native consent prompt ("...attempting to make a DELETE request to the
'issues' endpoint, which can result in undesired data loss... Allow once
/ Allow and don't ask again / Deny request") — a platform-level safety
net that exists independently of our own dry-run confirmation panel.
Two layers of confirmation before anything destructive happens, only one
of which we built ourselves.

**UI**: checkbox per row + "select all visible," a selection bar
("N selected · Clear · Delete selected…"), then a dry-run panel listing
every file/issue/size that will be deleted with an explicit danger-styled
confirm button. On success, triggers a full data refresh (live re-fetch,
or cache recompute if in cached mode) so the dashboard reflects the
deletion immediately rather than until the next hourly cache cycle.
Verified with a full real run: uploaded a disposable test attachment,
selected it, confirmed, clicked through YouTrack's own consent prompt,
and watched total storage/attachment count drop and the file disappear
from a filtered search — not just that the button didn't error.

Scoped to the main attachments table only for v1; the duplicates panel
doesn't get its own delete-this-copy action yet (a natural fast-follow,
not built here).

### 18. Permission scoping fix + workflow-activation clarification (done)

Prompted by a direct question: does the app actually respect the viewing
user's own YouTrack permissions everywhere, and is the cache-refresh
workflow automatically active on install?

**Finding 1 — live mode was already correct.** `attachments-summary/GET.ts`
calls `search(null, '', ctx.currentUser)`, and YouTrack's own `search()`
API scopes results to whatever the passed-in user can see. Nothing to fix.

**Finding 2 — cached mode wasn't.** The scheduled `Issue.onSchedule` rule
(§15) that recomputes the shared cache runs as YouTrack's system "workflow
user," which per JetBrains' own docs
(devportal/on-schedule-rules.html) "is granted a full set of permissions
[that] cannot be modified." Manual "Refresh now," by contrast, scans with
the clicking user's own permissions (same `ctx.currentUser` pattern as live
mode). Both write to the same shared `statsCache` extension property, so
the cache any given viewer reads could contain data an unprivileged system
scan gathered — a real gap, not a theoretical one.

The system-user privilege on scheduled rules isn't something an app can
change (it's how `Issue.onSchedule` works, full stop), so the fix has to be
on the consumption side: who's allowed to read or trigger the shared cache,
not how the scheduled scan itself runs. Went with the more thorough of two
options rather than just disclosing the gap in the UI: gate both
`global/stats-cache` (GET) and `global/refresh-cache` (POST) behind an
admin-level permission check, enforced server-side (not just hiding a
button — hiding a button doesn't stop a direct API call).

Found the mechanism in `@jetbrains/youtrack-workflow-types`:
`User.hasPermission(permissionKey: string, project: Project): boolean`
(`@since 2025.3`) — "if omitted, checks if the user has the global role."
Its permission-key list ([devportal/app-permissions.html](https://www.jetbrains.com/help/youtrack/devportal/app-permissions.html))
has a small "System" category — `ADMIN_READ_APP` / `ADMIN_UPDATE_APP` — that
maps directly to Administration → Apps access, which is exactly the
"admin-level" boundary wanted here. Used `ADMIN_READ_APP` for the GET
(reading the cache) and `ADMIN_UPDATE_APP` for the POST (recomputing it).
One type/runtime mismatch worth flagging for future work in this codebase:
`ctx.currentUser` is typed against the generated REST-ish `@/api/youtrack-types`
User (a plain data shape, no `hasPermission` declared), not the scripting-api
`User` class that actually documents the method — same pattern as the
`globalStorage.extensionProperties` gap from earlier (§9/§14): real at
runtime, just not reflected in the type the generator hands you. Called it
through a narrow local cast (`ctx.currentUser as unknown as {hasPermission...}`)
rather than widening the type everywhere.

Non-admin callers get back the same zeroed placeholder shape already used
for "no cache computed yet" — no new response shape, no new error path.
That turned out to cascade for free on the frontend: `cacheAvailable` in
`app.tsx` is derived from `cache.computedAt > 0`, and every cached-mode UI
element (the Live/Cached toggle, the cache banner, the Refresh button, the
growth chart, duplicates panel) is already gated behind `canUseCached` →
`cacheAvailable`. Denying at the backend was enough; no frontend changes
were needed at all.

Verified with a real non-admin account, not just by reading the code: used
the admin token to create a fresh user (`POST /api/users`, no project
roles granted), then drove two separate logged-in Playwright sessions
against the local instance. Admin: Cached toggle visible, switching to it
shows real cached data (growth chart, duplicate group, "Refresh now"
works). Non-admin: no Cached toggle at all, Live mode correctly shows 0
attachments (no read access to Demo project — confirming live-mode scoping
still works unchanged). Banned the test account afterward rather than
leaving it live (`POST /api/users/{id}` with `banned: true` — direct
`DELETE` on a user came back `400 Bad Request`, so ban is the cleanup path
that actually works here).

One consequence worth naming rather than glossing over: cached mode's
performance benefit (§15 — avoiding a full re-scan on every visit past the
5,000-issue auto-threshold) is now an admin-only benefit. A non-admin user
on a very large instance is always in live mode and pays the full scan
cost every time. That's the correct trade for the security fix — showing
a non-admin a fast dashboard populated by an unrestricted system scan
would be the bug, not the feature — but it is a real, deliberate cost.

**Finding 3 — workflow activation couldn't be confirmed as automatic.**
Checked whether the app (and its scheduled rule) attaches itself to
project(s) automatically on install, since `Issue.onSchedule`'s `search`
property only fires the rule's action for issues matching that search
scope — an app attached to zero projects may mean the scheduled job never
fires at all. Administration → Apps → Attachment Insights showed "Projects
1" on the local instance, and `GET /api/admin/projects` confirmed there's
exactly one project on it (Demo project) — so "1" is consistent with
either "attached automatically" or "attached incidentally while testing
earlier this session," and there was never an observed zero-project state
to disambiguate the two. Rather than assume the optimistic answer, documented
the manual attach-to-a-project step in the README as a required
post-install check (README → "Installing" → step 2, and a new
"Turning on cached mode" callout) instead of promising automatic behavior
that couldn't be verified.

### 19. Workflow-activation confirmed manual + bulk delete gated admin-only (done)

Two follow-ups to §18, both prompted directly: settle the "is project
attachment automatic" question definitively instead of leaving it
hedged, and extend admin-only gating to bulk delete.

**Workflow activation — now confirmed, not just suspected.** §18's finding
was inconclusive because the local instance only ever had one project, so
"Projects 1" was consistent with either "attached automatically" or
"attached incidentally during testing." Resolved by creating a genuinely
new, never-touched-by-the-app project on the same instance after install
(`POST /api/admin/projects`, a `SECOND` project), adding an issue and a
real attachment to it, then checking the app's **Projects** tab again:
still showed **"Projects 1"** — just Demo project — with Second Project
completely absent, despite having live issues and attachments of its own.
Confirms project attachment is **not** automatic. The fix a real admin
needs to take: **Administration → Apps → Attachment Insights → Projects
tab → Manage projects** — a dialog listing every project on the instance
as a checkbox, plus a "Select all projects" shortcut — check the ones
cached mode should cover, **Save**. Verified the full loop: attached
Second Project this way, tab count updated to "Projects 2" immediately,
UI confirmed with a "Successfully updated usages" toast. README updated
to state this as a confirmed requirement rather than a hedge (Installing
step 3, Known limitations).

Worth noting what this setting does *not* affect: `search(null, '', user)`
in both live mode and manual refresh scans every project the calling user
can see, completely independent of which projects the app is attached to.
Project attachment only gates whether `Issue.onSchedule`'s trigger ever
fires for a given project's issue events (per JetBrains docs, referenced
in §18) — it's purely about waking up the *scheduled* job, not about scan
scope. A project left unattached still shows up correctly in live mode
and in a manual refresh; it just won't contribute a wakeup to the hourly
cron-driven cache recompute (whether the *existing* cache still reflects
its data if some other attached project's issue happens to trigger a
recompute in the same hour is a separate, unverified question — the
recompute itself always scans everything once triggered, so in practice a
stale-but-present cache entry for an unattached project's data probably
still updates opportunistically; not worth over-specifying without
testing it directly).

**Bulk delete, now admin-only too.** Bulk delete (§17) was deliberately
built to ride the viewing user's own YouTrack session — REST `DELETE`
calls via `host.fetchYouTrack`, so YouTrack's own per-issue permission
model already applies. That's still true and still the right foundation.
The new ask was an *additional*, coarser restriction on top: only
admin-level users get to use the bulk-delete feature *at all*, regardless
of whether they'd technically have delete rights on some issue — since
this tool can select and delete across every project on the instance in
one action, that's a meaningfully bigger blast radius than a single
manual delete, and worth treating as an elevated capability in its own
right rather than inheriting scope from whatever permissions the viewer
happens to hold.

Cached mode's admin gate (§18) had a free ride on the frontend: hiding it
required no new UI-state, because `cacheAvailable` already collapsed to
"nothing to show" for non-admins once the backend started withholding
cache data. Bulk delete has no equivalent signal to piggyback on — its
delete calls go straight to YouTrack's core REST API, never through this
app's own backend, so there's nothing backend-side to gate. Needed an
explicit, dedicated way for the frontend to learn the viewer's admin
status: a new minimal endpoint, `global/permissions` (GET), returning
`{isAdmin: boolean}` via the same `ctx.currentUser.hasPermission
('ADMIN_READ_APP')` check introduced in §18. `AppComponent` fetches it
once on mount (alongside the existing unconditional project-list and
stats-cache fetches) and threads `isAdmin` down to `AttachmentsTable`,
which now hides the selection checkboxes (header + per-row), the
selection bar, and the confirm-and-delete panel entirely when `false` —
same "hide, don't disable" pattern as the cached-mode toggle. Defaults to
`false` until the fetch resolves, so there's no flash of delete
affordances before the permission check lands.

Deliberately **not** layering a server-side block on the delete calls
themselves, unlike stats-cache/refresh-cache in §18: there's no backend
of ours in that path to add a check to (the calls go straight to
YouTrack's `issues/{id}/attachments/{id}` REST endpoint via the viewing
user's own session), and YouTrack's own permission model plus its native
destructive-action consent prompt (§17) already gate the underlying
action regardless of what this app's UI shows or hides. The UI-level gate
here is a *policy* restriction on top of that (limiting the feature to
admins as a matter of this app's own design, not a security boundary
being newly introduced) — meaningfully different from §18, where hiding
the button without a backend check would have left a real, exploitable
data-exposure gap.

### 20. Pre-1.0 hardening pass: security review, dead-code cleanup, doc restructure (done)

Prompted directly, four asks together: restructure this doc toward
best-practice conventions, do a security review of the code, check for
stale/unused code, and assess what else is worth doing before a 1.0
release. The doc restructure is this file itself (an Overview added above,
this chronological log demoted to an appendix under it — same section
numbers, so nothing that links to `§N` needed to change). The rest:

**Security review — one real finding, fixed.** `global/attachments-summary`
built its search query as `` `project: ${project}` ``, splicing the raw
`project` request parameter into a YQL string with no validation. Not a
permission bypass — `search()` still scopes strictly to `ctx.currentUser`'s
own visibility regardless of query content, so a malicious value couldn't
expose data the caller wasn't already allowed to see — but it's unvalidated
input reaching a query interpreter through what the endpoint documents as
a plain project-short-name filter, which could produce unintended query
semantics or an uncaught parse exception. **Fix**: validate `project`
against `/^[A-Za-z][A-Za-z0-9]{0,23}$/` (YouTrack project short names are
alphanumeric, matching real ones) before it's used; anything else is
treated as no filter. Kept function-local per the standing bundler
constraint (§12), not module-scope. Verified the legitimate path still
works via Playwright (`Second Project` filter still returns the right 1
attachment / 31 B).

Also hardened, lower severity: `stats-cache/GET.ts`'s
`JSON.parse(raw) as StatsCache` had no `try/catch`, unlike the equivalent
parse in the workflow script and in `refresh-cache/POST.ts`'s history read
— a corrupted cache blob would have thrown an unhandled exception instead
of falling back to the same "nothing cached yet" placeholder used when
`raw` is absent. Now it does.

Reviewed and found acceptable as-is: all frontend rendering goes through
JSX text interpolation (no `dangerouslySetInnerHTML` anywhere, so
attachment names/authors can't carry XSS regardless of what a user names a
file); no secrets anywhere in the repository or its git history (`app/.env`
has always been gitignored, verified by searching all history, not just
the current tree); the admin-permission checks added in §18/§19 fail
closed (an exception calling `hasPermission` — e.g. if the method were ever
unavailable — aborts the handler before any `response.json()` call, rather
than defaulting to "allow").

**Stale/unused code — all generator scaffolding, never part of this app's
actual design, removed:**
- Four example backend endpoints nobody called:
  `router/project/demo/GET.ts`, `router/global/echo/POST.ts`,
  `router/global/demo/GET.ts` (which also hardcoded a stale
  `version: '1.0.0'` in its response — never true, and doubly wrong now),
  `router/issue/details/GET.ts`. Removing them also shrank the built
  `dist/global.js` bundle and dropped two now-pointless per-scope bundles
  (`dist/project.js`, `dist/issue.js`) entirely.
- `customNote`, an `Issue` extension property that existed only to feed
  the deleted `issue/details` example — removed from
  `entity-extensions.json` along with it.
- `enableFeature`, a placeholder app setting in `settings.json` that
  nothing ever read (`AppSettings.enableFeature` had zero references
  outside its own generated type) — removed.
- Four unused exports in `src/common/utils/logger.ts`
  (`createComponentLogger`, `createHookLogger`, `createBackendLogger`, the
  default `logger` instance, and the `ContextualLogger` type) — only
  `createApiLogger` is actually wired in (`src/api/index.ts`). Trimmed to
  just what's used.
- `manifest.json`'s `vendor.url` was still the generator's
  `https://example.com` placeholder — pointed at the real repo instead.
- `app/.env.example`'s `YOUTRACK_HOST` used port `8088`; every real
  instruction in `README.md` and `local-youtrack/docker-compose.yml` uses
  `8090` — fixed to match, so copy-pasting the example doesn't silently
  point at the wrong port.

Verified the cleanup didn't break anything: full rebuild + lint clean,
`youtrack-app validate dist` passed, and a real end-to-end Playwright pass
against the local instance (widget loads, project filter still works with
the newly-validated `project` param, Administration → Apps → Attachment
Insights → Settings tab still renders with no orphaned-setting error).

**What's still open before a real 1.0.0** — handed to the user rather than
guessed at, since each involves a judgment call this doc shouldn't make
unilaterally: LICENSE choice (**resolved**: MIT, added — see
[`LICENSE`](LICENSE)); whether `0.1.0` → `1.0.0` should happen now or
after more real-instance usage (**resolved, see §25**: released as
`1.0.0` at explicit direction, as a maturity marker rather than a claim
that the workflow-execution-budget question below has a real answer
yet); the still-unverified workflow-execution-budget-at-scale question
(§7/§15, long-standing, not new); and the 14 `npm install` advisories
noted but never triaged back in §9 (**triaged, see §21**: 6 fixed, 8
accepted as a documented, currently-unfixable upstream gap).

### 21. npm audit triage (done) — real fix for 6 of 14, rest is a confirmed upstream gap

The 14 advisories flagged back in §9 were never actually 14 distinct
vulnerabilities — npm audit counts every dependency *path* that transitively
touches a vulnerable package, and all 14 traced back to exactly one CVE
(`brace-expansion` DoS via unbounded expansion length,
[GHSA-mh99-v99m-4gvg](https://github.com/advisories/GHSA-mh99-v99m-4gvg)),
reachable through two separate root causes. Traced both with `npm ls
brace-expansion` rather than guessing from the advisory's confusingly wide
version ranges.

**Root cause 1 (fixed): `ts-to-zod → @oclif/core → ejs@3.1.10 → jake →
filelist → minimatch@5.1.9`.** `ejs`'s own `package.json` lists `jake` as a
runtime `dependency`, but it's only actually used by `ejs`'s own `npm test`
script — dead weight for every consumer, including us. `ejs@6.0.1` (latest)
drops it entirely. Added a package.json `overrides` entry forcing
`ejs` to `^6.0.1` throughout the tree. **This is a real fix, not a
workaround**: verified the whole chain (and 6 of the 14 advisory paths)
disappeared from `npm audit`, confirmed the Zod-schema-generation step
(the actual thing that depends on this chain, via
`@jetbrains/youtrack-apps-tools` → `ts-to-zod` → `@oclif/core`) still
produces byte-identical output (`git diff` on the generated
`api.zod.ts` — empty), and ran a full rebuild + lint + Playwright pass
against the local instance to confirm nothing else broke.

**Root cause 2 (accepted, not fixed): `@eslint/eslintrc@3.3.6 →
minimatch@3.1.5 → brace-expansion@1.1.18`.** `@eslint/eslintrc` (the
`FlatCompat` shim `eslint.config.mjs` genuinely depends on, to load
`@jetbrains/eslint-config` — not a candidate for removal) is *already on
its latest release*, and that release itself pins `minimatch: ^3.1.5`.
Confirmed there's no fixed brace-expansion release compatible with that
old API: the patched line only starts at `5.0.8`, and minimatch's own
brace-expansion consumption changed incompatibly somewhere before that
point — tried forcing `brace-expansion` to `^5.0.9` globally first (the
obvious naive fix) and it broke `eslint` outright (`TypeError: expand is
not a function`, since `@eslint/config-array`'s dependency chain shares
the same hoisted `minimatch@3.1.5`). Reverted that attempt immediately;
the `overrides` entry that shipped is the narrower `ejs` one only.

**Why this is safe to accept as a tracked, unfixed gap rather than force
something riskier**: every affected path is `eslint`/`ts-to-zod`
build-and-lint tooling — devDependencies, never bundled into the shipped
widget or backend (`dist/`). The vulnerability itself is a DoS triggered
by *processing a maliciously crafted brace-expansion pattern* — something
that would require an attacker-controlled glob/brace string to reach this
code, which never happens here: the only inputs this tooling ever
processes are this repository's own source files and its own
`eslint.config.mjs`, both fully trusted. No fix will be pursued further
until `@eslint/eslintrc` itself ships a release with an updated
`minimatch` pin — re-check on future `npm install` / dependency bumps
rather than revisiting proactively.

### 22. Test coverage, refreshed screenshots, Dependabot (done)

Three more suggestions from a "what else would you improve before 1.0"
review, all done together.

**Automated tests, first time this project has had any**
(`"test": "echo 'no tests'"` until now). Added Vitest — Vite's own test
runner, zero new build-tool surface. The harder part wasn't the runner,
it was that almost nothing in this codebase was importable in a plain
Node test process:

- `app.tsx` calls `await YTApp.register()` at module scope, so importing
  it at all — even just to grab a helper function — only works inside the
  actual YouTrack widget iframe. **Fix**: extracted every pure,
  side-effect-free function (`formatBytes`, `formatDate`,
  `formatRelativeTime`, `categoryVar`, `dedupeRows`, `rowKey`, `sortRows`,
  `filterRows`, `resolveEffectiveMode`, `computeDisplay`) into a new
  `src/widgets/attachment-insights/logic.ts`, with its own locally-declared
  types rather than importing app.tsx's API-derived ones — TypeScript's
  structural typing means app.tsx's richer types are still accepted
  wherever these functions are called, no casting needed. `app.tsx` now
  imports from `logic.ts` instead of declaring these itself. Verified
  behavior didn't shift: full rebuild, lint, and a real Playwright pass
  produced byte-identical widget output before and after.
- The backend router files import `@jetbrains/youtrack-scripting-api/*`,
  which isn't an installable npm package at all — it only exists inside
  YouTrack's own JVM-hosted runtime (confirmed: not present in
  `node_modules`, and `vite.config.backend.ts` marks it `external` rather
  than resolving it). Importing these files directly in a test would fail
  on module resolution. **Fix**: `vitest.config.ts` aliases both
  `.../entities` and `.../search` to tiny local stubs
  (`test/stubs/`) — just enough surface for these files to load without
  throwing (`Issue.onSchedule(...)` specifically has to not throw, since
  `refresh-attachment-cache.ts` calls it at module scope to register its
  rule). Deliberately a *separate* config from `vite.config.ts`/
  `vite.config.backend.ts`, not merged — those carry YouTrack-specific
  plugins (widget-entry discovery, the backend router bundler with its
  documented drops-top-level-`const` surprise) that have no business
  running during a unit-test pass.
- `categorize()`/`allCategories()` (in all three of their duplicated
  locations — see §12) and `upsertHistory()` (both locations — see §15)
  just got an `export` keyword added, nothing else. Tested by importing
  each real file directly (not a shared reference copy — sharing one
  would reintroduce the exact bundler bug that caused the duplication in
  the first place) and asserting all copies agree on the same inputs, in
  addition to testing the actual categorization/history behavior. This
  makes the standing "the three copies could silently drift apart" risk
  (noted as a known footgun, not previously mitigated) into something a
  failing test catches instead of something a user notices.

Wired into `npm run build` itself (right after lint, before the frontend
build) rather than as a separate script someone has to remember to run —
since `build` is what both `npm run update` (every local deploy) and CI
already call, this gates both without touching the CI workflow beyond a
job-name rename.

**One real bug found by writing these tests, not hypothetically**:
`resolveEffectiveMode('cached', /* canUseCached */ false, /* autoWantsCached */ true)`
returned `'cached'`, not the `'live'` fallback the test expected. Not a
bug reachable through the actual UI today — `app.tsx` already only ever
sets `autoWantsCached` true when `canUseCached` is also true, so the two
never disagree in practice — but `resolveEffectiveMode` itself didn't
enforce that, it just trusted the caller. Fixed by checking
`canUseCached` in the fallback branch too, not just the explicit-override
branch. Purely defensive — doesn't change any current real-world
behavior (reconfirmed via the same rebuild/lint/Playwright check) — but
the function no longer depends on an invariant upheld somewhere else
that nothing enforces if it's ever reused or the caller changes. Exactly
the kind of thing a manual click-through would never surface, since the
UI can't currently produce the inconsistent state.

**Screenshots refreshed.** Both `docs/screenshots/*.png` predated bulk
delete and admin-gating (§17–19) — no selection checkboxes, only one
project in the dropdown. Re-captured both against the local instance in
its current state. Turned up a small loose end while doing it: the
duplicate-attachment example used for the "Possible duplicates" panel no
longer existed (deleted at some point during earlier bulk-delete
verification testing this session) — recreated it (downloaded
`First attachment.png`'s real bytes via REST, re-uploaded them as
`Duplicate copy.png` on the same issue) so the cached-mode screenshot
still demonstrates that feature. The growth chart also has real
multi-day data now instead of "not enough history yet," purely as a
side effect of the local instance having accumulated a few days of
cache history over the course of this project.

**Dependabot added** (`.github/dependabot.yml`) — weekly checks for both
the `app/` npm tree and the GitHub Actions used in `.github/workflows/`.
Every PR it opens still has to pass `npm run build` (lint + test +
manifest validation) in CI before it's mergeable, same as any other
change — nothing here bypasses that. Deliberately not configured to
ignore updates for the deliberately-pinned
`@jetbrains/youtrack-apps-tools` / `@jetbrains/youtrack-workflow-types`
(§9): a Dependabot PR bumping either of those is exactly the signal to
go re-test whether the upstream bug that caused the pin is fixed, not
something to suppress.

### 23. A real type-checking gate, and a real generator bug it found

Follow-up to §22's "no `tsc` gate exists" observation — that was flagged
as worth fixing, not yet fixed. Fixed here, and it wasn't just adding a
script: running `tsc` for the first time this project has ever run it
surfaced ~80 real errors, traced to two independent, previously-invisible
bugs, plus a couple of smaller gaps.

**Why nothing ever caught this**: ESLint's TypeScript rules here are
`tseslint.configs.recommended` — the syntax-only variant, not
`recommendedTypeChecked`. Vite (`build:frontend`/`build:backend`) and
Vitest both transpile via esbuild, which strips types without checking
them. No step in `npm run build`, `npm run lint`, or `npm run test` had
ever actually run the TypeScript compiler. The code has always worked
correctly at runtime — none of this was a functional bug — but the type
safety this whole architecture is nominally built around (a generated,
typed API client, per §9) had silently provided none of its supposed
guarantees from `tsc`'s perspective. Any IDE with a live TS language
server would have shown this as a wall of red squiggles in `app.tsx`; it
just never blocked a build or got noticed.

**Bug 1: `HostAPI` — two independently-declared, incompatible types for
the same real object.** `src/api/index.ts` passes `host` (typed via this
project's own `@types/globals.d.ts`, where `HostAPI = PluginEndpointAPILayer`,
using ring-ui-built's `RequestParams`) into
`@jetbrains/youtrack-apps-tools/dx/api`'s `createApi`, whose own
(unexported, so it can't be imported and reconciled directly) `HostAPI`
type declares `fetchApp`'s `query` as bare `unknown` rather than
`Record<string, unknown> | undefined`. Two packages, two authors, two
`HostAPI` types for what's the same object at runtime — structurally
incompatible from `tsc`'s point of view. **Fix**: cast at the call site
to `Parameters<typeof createApiBase>[0]` — pulls the exact type the call
actually needs without having to name or duplicate the internal type.

**Bug 2, the bigger one: `ExtractRPCFromHandler` (`src/backend/types/utility.d.ts`,
static/hand-owned since scaffolding — see §9, never regenerated) fixed
its handler-scope type parameter to bare `string`** (e.g.
`CtxPost<Body, Res, Query, string>`) instead of inferring it. Every real
handler instantiates that parameter with a literal scope (`"global"`,
`"project"`, etc.), and under `strictFunctionTypes`, a function accepting
the narrower `Extract<Ctx, {scope: "global"}> & {...}` isn't assignable
to a function type expecting the wider `Extract<Ctx, {scope: string}> &
{...}` — contravariant parameter checking. So the whole conditional type
fell through to its `never` branch for every single handler in the
codebase, which is why `SummaryData`, `AttachmentRow`, `StatsCacheData`,
and everything derived from them throughout `app.tsx` type-checked as
`never`. This is a bug in the generator's own scaffolded contract, not
something this project introduced — every app built from this same
generator template almost certainly has the identical dormant bug,
equally invisible for the identical reason (nothing runs `tsc`).

Fixing the scope parameter (inferring it instead of fixing it to
`string`) got the top-level match working, but `Query`/`Res` extraction
*through* the `CtxGet`/`CtxPost` aliases stayed unreliable — `Query`
specifically kept resolving to `never` even once the outer match
succeeded (silently, in most cases: `Promise<never>.then(realCallback)`
doesn't error, since `never` is assignable everywhere — the only reason
this was visible at all is the handful of call sites passing a literal
`{}` argument directly). Rather than keep fighting one large compound
pattern (four simultaneous `infer`s, through a type-alias reference,
through an intersection, through a nested `Extract` conditional — a lot
for TS's inference engine to resolve in one shot), rewrote it as small,
single-purpose, isolated extractions instead:

```ts
type CtxOf<T> = T extends (ctx: infer C) => void ? C : never;
type QueryOf<C> = C extends {request: {query: infer Q}} ? Q : never;
type ResOf<C> = C extends {response: {json: (object: infer R) => void}} ? R : never;
type BodyOf<C> = C extends {request: {json: () => infer B}} ? B : never;
type HasBody<C> = [BodyOf<C>] extends [never] ? false : true;
```

`ExtractRPCFromHandler<T>` now just composes these. Went from ~80 errors
to 0 immediately once decomposed this way. Not fully sure *why* the
compound version failed where the decomposed version succeeds — plausible
enough (TS's candidate-inference algorithm juggling four `infer`
positions simultaneously across a type-alias reference and an
intersection is a lot to ask in one conditional check) without being
certain it's the precise mechanism, and chasing the exact internals
further wasn't worth it once a working, more readable alternative existed
and was verified.

**Two smaller gaps closed alongside**: `tsconfig.app.json`'s `types`
array was missing `vite/client`, so `import.meta.env` had no type
declaration at all (`Property 'env' does not exist on type 'ImportMeta'`).
And `vite.config.ts`'s two custom plugin objects
(`watchStaticJsonPlugin`, `cleanAssetsPlugin`) used `this.addWatchFile`/
`this.meta` inside their `buildStart()` hooks without being typed as
Vite's `Plugin`, so `this` resolved to the plain object literal's own
inferred shape rather than Rollup's `PluginContext` — fixed by annotating
both factories' return type as `Plugin`.

**Wired in for real**: `npm run typecheck` (`tsc -b --noEmit`), inserted
into `npm run build` right after `build:backend` (needs the generated
`api.d.ts`/`app.d.ts`/etc. to exist first) and before `lint`/`test` —
fails fast, cheapest check first. Same as `test` in §22, this gates both
every local deploy (`npm run update`) and CI without a separate workflow
change, since both just call `npm run build`. `*.tsbuildinfo` (the
incremental-build cache `tsc -b` writes) added to `.gitignore`.

Verified with the same rigor as everything else in this doc: full
rebuild, lint, 96 tests, frontend build, manifest validation, upload, and
a real Playwright pass against the local instance — all unaffected,
confirming none of this changed runtime behavior, only made the type
system actually tell the truth.

### 24. Dependabot's first batch: 11 PRs, reviewed and resolved individually

`.github/dependabot.yml` (§22) opened 11 PRs within about a minute of
being added — every dependency across `app/`'s npm tree and
`.github/workflows/` that had a newer version available. Reviewed each
on its own merits rather than batch-accepting or batch-ignoring.

**Merged directly (6)** — CI green, clean diffs, no code changes needed:
`actions/checkout` and `actions/setup-node` (4→7, official GitHub
actions), `core-js` (3.38.0→3.49.0), `@types/node` (24.13.3→26.1.2),
`globals` (15.15.0→17.8.0), `eslint-plugin-react-refresh`
(0.4.26→0.5.3). The last four are major-version jumps by number, but
all are either type declarations or eslint config data with no runtime
surface of their own — CI passing was sufficient confidence, no
separate manual verification needed beyond what the pipeline already
checks. Merged one at a time (`gh pr merge --squash`), not in a batch:
they all touch `package-lock.json`, so later PRs routinely became
unmergeable after an earlier one landed. GitHub's Dependabot rebases
automatically on conflict, but not always immediately — PR #11 needed
an explicit `@dependabot rebase` comment to unstick it after four
sequential merges ahead of it.

**Handled manually, not via the PRs as opened (2)**: `@jetbrains/youtrack-apps-tools`
(#7, 0.1.1→0.1.3) and `@jetbrains/youtrack-workflow-types` (#5,
2026.1.1→2026.2.0) are exactly the two packages §9 pinned deliberately,
and exactly the scenario the dependabot.yml comment anticipated — "a
bump proposal is the signal to go re-test, not something to suppress."
Bumping apps-tools alone reliably fails `npm ci` outright (peer conflict:
0.1.3 wants `workflow-types >=2026.2.0`, we were pinned to `~2026.1.0`),
which is why Dependabot's one-PR-per-package model couldn't land either
half alone — confirmed via #7's own CI log. Paired the two locally
instead: `npm install` with both bumped together resolves cleanly, and
critically, the actual reason for the original pin — a broken ESM build
in 0.1.3 — **no longer reproduces**. Verified thoroughly, not just
"install succeeded": full pipeline (`clean`, `build:backend`,
`typecheck`, `lint`, `test`, `build:frontend`, manifest validation) and
a real deploy + Playwright smoke test against the local instance, all
passing and behaviorally identical to before. Committed directly
(`1d8d9dd`) rather than merging either PR, then closed both #5 and #7
with a comment pointing here — merging them as-opened would have
either failed outright (#7 alone) or left #7 permanently unmergeable
(#5 alone, without its pair). Bonus: `workflow-types@~2026.2.0` now
matches the local test instance's actual version
(`jetbrains/youtrack:2026.2.17765`) instead of trailing a full minor
version behind it. §9 updated to reflect this as resolved rather than
an open pin to keep re-litigating.

**Closed, not merged (3)** — each needs real follow-up work, not just
accepting a version bump:
- `vite-plugin-static-copy` (#3, 2.3.2→4.1.1): v4 changed src/dest path
  resolution; our own `{src: "../manifest.json", dest: "."}` copy
  target now fails with `cp returned EINVAL (src and dest cannot be the
  same)`. Needs our own `vite.config.ts` fixed, not just the dependency
  bumped.
- `eslint-plugin-react-hooks` (#4, 5.2.0→7.1.1): v7 adds
  `react-hooks/purity` and `react-hooks/set-state-in-effect`, both of
  which flag real, existing patterns in `app.tsx` (`Date.now()` inside
  what the rule considers a pure computation; `setLoading(false)` called
  synchronously inside a `useEffect` body). Legitimate modern React
  guidance, but adopting it means actually restructuring those effects —
  a deliberate follow-up, not a routine bump.
- `@vitejs/plugin-react` (#10, 4.7.0→6.0.4): v6 requires `vite ^8.0.0`;
  we're on `vite ^6.0.1`, and `@jetbrains/youtrack-apps-tools` itself
  (even at 0.1.3) only declares peer support for `vite ^5.0.0 || ^6.0.0`
  — this would mean a vite 8 migration the app's own toolchain doesn't
  claim to support yet.

All three closed with a comment explaining why, so a future look isn't
starting from zero. `npm audit` stayed at 8 (§21's accepted
`@eslint/eslintrc` chain) — none of the merged bumps touched it either
way.

### 25. Releasing 1.0.0

Bumped `app/package.json` and `app/manifest.json` from `0.1.0` to
`1.0.0`, at explicit direction rather than because some previously-open
question got resolved. Worth being precise about what that does and
doesn't claim, since §20 deliberately held off on this exact bump for a
stated reason: **`1.0.0` here is a maturity/API-stability marker — "all
planned v1 features are built, hardened, and the app's surface is
settled" — not a claim that every open item is closed out.**
Specifically still true after this release, same as before it:

- **Workflow execution budget at real scale is still unverified**
  (§7/§15) — only ever tested against a tiny local instance, not a
  real multi-thousand-issue one. Nothing about this release changes
  that; it's still the most significant unknown for a large instance.
- The `@eslint/eslintrc` advisory chain (§21) is still open, still
  low-risk and dev-tooling-only, still waiting on an upstream release.
- Real-instance usage (as opposed to a local Docker one) still hasn't
  happened yet; whatever surfaces from that is still ahead of this
  release, not behind it.

None of that blocks calling this `1.0.0` — the feature set has been
stable for a while, this pre-release pass added real hardening (security
review, dead-code removal, a real type-checking gate that found and
fixed two dormant bugs, 96 tests, a triaged dependency tree), and
"wait for perfect confidence at scale" isn't a bar `0.1.0` → `1.0.0` is
meant to clear — that's what "known limitations" sections are for. Tagged
`v1.0.0`, which the existing CI release job (`.github/workflows/ci.yml`,
unchanged — set up back when `0.1.0` shipped) picks up automatically:
builds, packs, and publishes a GitHub Release with the zip attached.

### 26. Next steps

1. ~~Complete first-run setup~~ **Done**.
2. ~~Create a test project~~ **Done** — "Demo project."
3. ~~Deploy scaffold widget, confirm it's reachable~~ **Done** — confirmed
   visible in the central sidebar (§11).
4. ~~Prototype the REST/data scan (live mode), raw breakdown~~ **Done** (§12).
5. ~~Check extension-property payload limits~~ **Done** (§14) — 4 MiB hard
   cap found.
6. ~~Build out live-mode UI~~ **Done** (§13).
7. ~~Add cached mode~~ **Done** (§15) — workflow script, manual refresh,
   threshold auto-detect, mode picker all working. Workflow execution
   budget at real scale (thousands of issues) still unverified — only
   tested against a 1-issue local instance.
8. ~~Growth-history snapshots~~ **Done** (§15) — 90-day rolling, shown as
   an SVG growth chart in cached mode.
9. ~~Duplicate detection~~ **Done** (§15) — content comparison (not a real
   hash — see §15 for why), two-phase cost bound, verified against a real
   uploaded duplicate.
10. ~~Bulk delete~~ **Done** (§17) — selection checkboxes, dry-run
    confirmation, then a real delete, implemented entirely client-side via
    the REST API after discovering the backend can't mutate entities at
    all (§17).
11. ~~Gate cached mode behind admin permissions~~ **Done** (§18) — the
    scheduled cache-refresh job runs with unrestricted system-user
    permissions, so reading or triggering the shared cache is now
    server-side gated to `ADMIN_READ_APP`/`ADMIN_UPDATE_APP`, verified
    against a real non-admin account.
12. ~~Document workflow-activation requirements~~ **Done** (§18, confirmed
    definitively in §19) — added a "Turning on cached mode" step to the
    README; a second test project proved attachment isn't automatic, so
    this is now stated as a confirmed requirement rather than a hedge.
13. ~~Gate bulk delete behind admin permissions~~ **Done** (§19) — a new
    `global/permissions` endpoint exposes the viewer's admin status to the
    frontend, which now hides selection checkboxes, the selection bar,
    and the delete-confirm panel entirely for non-admins.
14. ~~Pre-1.0 hardening pass~~ **Done** (§20) — security review (one real
    finding, fixed), dead generator-scaffold code removed, this doc
    restructured.
15. ~~Add a LICENSE~~ **Done** — MIT, added post-§20.
16. ~~Triage the `npm install` advisories~~ **Done** (§21) — 6 of 14 fixed
    for real (a genuinely dead `jake` dependency pulled in via `ejs`,
    fixed with a scoped `overrides` entry); the remaining 8 all trace to
    one upstream package (`@eslint/eslintrc`, already on its latest
    release) with no fix available yet — accepted as a documented,
    low-risk, dev-tooling-only gap rather than forcing a break (confirmed
    by testing: the naive global fix broke `eslint` outright).
17. ~~Add automated tests~~ **Done** (§22) — Vitest, 96 tests covering
    every pure function in the frontend and every duplicated
    categorize()/upsertHistory() copy on the backend (cross-checked
    against each other, not just individually correct). Found and fixed
    one real (if currently unreachable) defensive-programming gap in
    `resolveEffectiveMode` in the process.
18. ~~Refresh README screenshots~~ **Done** (§22) — both were pre-bulk-delete,
    pre-admin-gating; recaptured against the local instance's current
    state.
19. ~~Add Dependabot~~ **Done** (§22) — weekly checks on `app/`'s npm tree
    and the GitHub Actions workflow, gated by the same CI build/lint/test
    every other change goes through.
20. ~~Add a real type-checking gate~~ **Done** (§23) — `tsc -b --noEmit`,
    wired into `npm run build`. Running it for the first time surfaced
    ~80 real errors from two independent bugs (an unexported-type
    mismatch for `HostAPI`, and a generator-scaffolded utility type that
    fixed a handler-scope parameter to `string` instead of inferring it) —
    both fixed; every API-derived type in `app.tsx` had been silently
    type-checking as `never` since the project's first commit.
21. ~~Review and resolve Dependabot's first batch~~ **Done** (§24) — 11
    PRs, reviewed individually: 6 merged directly, 2 handled manually
    (the `youtrack-apps-tools`/`workflow-types` pair from §9, re-tested
    and confirmed fixed rather than assumed), 3 closed with an
    explanation since each needs real follow-up work, not just a version
    bump.
22. ~~Release `1.0.0`~~ **Done** (§25) — a maturity marker, not a claim
    that every open item is resolved; see §25 for exactly what is and
    isn't covered by that.

All planned v1 features are built, hardened, and released as `1.0.0`.
Remaining open items, none blocking further use, carried forward
unchanged by the version bump (§25): workflow execution budget at real
scale (§7/§15, still only tested against a tiny local instance), the
still-open `@eslint/eslintrc` advisory chain from §21 (nothing to do but
wait for an upstream release), and whatever surfaces from actual use on a
real instance rather than a local Docker one.
