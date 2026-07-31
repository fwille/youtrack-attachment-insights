# YouTrack Attachment Insights — Design Doc

Status: **draft / grilling in progress**
Last updated: 2026-07-30

## 1. Goal

A YouTrack App that shows how much storage is consumed by issue attachments,
broken down by file type/category, and lets you search across attachments.

## 2. Platform facts (from YouTrack REST API / Apps docs)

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

## 3. Decisions made so far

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

## 4. Platform facts, round 2 (storage / deployment / permissions)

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
  self-hosted instance during prototyping (§20 step 5) rather than assuming
  numbers from docs. A defensive pattern (e.g. round-robin scheduling across
  projects rather than scanning everything on every run) is likely
  warranted regardless of the exact limit.

## 5. Decisions, round 3 (search / delete / history)

| Topic | Decision |
|---|---|
| Search/filter fields | Filename (substring/fuzzy), file type/category, uploader, date range, size range, and which issue it's attached to. Filter index needs to carry all of these per attachment row. |
| Bulk delete | **Kept in v1**, with dry-run preview (shows exactly what will be deleted) + explicit confirmation step before committing. |
| Growth history retention | 90 days rolling, daily snapshots, oldest auto-pruned past 90 days. 7d/30d/90d toggle in UI. |

## 6. Differentiating features (v1)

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

## 7. Still open (lower priority — resolve during implementation, not blocking scaffolding)

- **Cache storage mechanism**: extension properties (project entity) vs app
  global storage — needs live-testing against the actual self-hosted
  instance to confirm practical payload size limits before locking in the
  schema (see §4).
- **Workflow script execution budget**: no hard numbers in docs; validate
  empirically once prototyping against the real instance (§20 step 5).

## 8. Visual direction (v1)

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

## 9. Scaffolding (done)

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
- Generator's example backend files: the `src/backend/router/*/demo`
  HTTP-handler samples were left in place as harmless reference (never
  invoked unless called). **The workflow/ai-tools/sla samples were not
  harmless** — `vite.config.backend.ts`'s `youtrackBackendBundles([...])`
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
- **`@jetbrains/youtrack-apps-tools@^0.1.0` resolves to `0.1.3`**, which
  both (a) has a peer-dependency conflict with the generator's own pinned
  `@jetbrains/youtrack-workflow-types@~2026.1.0` (0.1.3 wants
  `>=2026.2.0`), and (b) has the broken ESM build above — reproduced even
  after bumping the workflow-types pin to satisfy the peer requirement, so
  it's not just a peer-resolution artifact. **Fix**: pinned
  `@jetbrains/youtrack-apps-tools` to the exact working version `0.1.1`
  (compatible peer range `>=2026.1.0`, no ESM issue) in `app/package.json`.
  Worth re-checking against a future `apps-tools` release — this looks
  like an upstream packaging bug, not something we should have to pin
  around long-term.
- `npm install` reports 14 high-severity advisories (not investigated —
  flagging for a deliberate look later rather than blind `npm audit fix
  --force`, which could reintroduce the peer/ESM issues just fixed).

Verified: `npm run lint:fix` clean, `npm run build` succeeds end-to-end
(backend bundle, frontend bundle, manifest validation all pass).

## 10. Local YouTrack instance (done)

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

## 11. Widget location: central sidebar, not project tab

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

## 12. Live data-path prototype (done) — corrects §2's REST-only assumption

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

## 13. Live-mode dashboard (done)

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

## 14. Cache-limits probe (done) — locks in the §7 cache schema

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

## 15. Cached mode (done)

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

## 16. Real bug found by actual use: `projectId` is a magic field name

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

## 17. Bulk delete (done) — a platform constraint that changed the design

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

## 18. Permission scoping fix + workflow-activation clarification (done)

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

## 19. Workflow-activation confirmed manual + bulk delete gated admin-only (done)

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

## 20. Next steps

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

All planned v1 features are now built. Remaining open items, none
blocking: workflow execution budget at real scale (§7/§15, still only
tested against a tiny local instance), CI (added post-v0.1.0 — see the
GitHub Actions workflow, not covered in this doc since it's
infrastructure rather than app design), and whatever surfaces from actual
use on a real instance rather than a local Docker one.
