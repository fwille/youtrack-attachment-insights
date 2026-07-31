# Attachment Insights for YouTrack

A YouTrack App that shows how much storage your issue attachments are
consuming, broken down by file type, and lets you search across them —
across all projects, in one place.

Lives in YouTrack's central left sidebar (not tucked into a single
project's settings), because the point is to answer "what's eating our
storage" across the whole instance, not one project at a time.

## Screenshots

**Live mode** — scans on demand, good for smaller instances or a single
project:

![Live mode: stat tiles, storage-by-type chart, searchable attachment table](docs/screenshots/live-mode.png)

**Cached mode** — a scheduled background job pre-computes stats hourly,
kicks in automatically for large instances (or toggle it manually).
Adds growth-over-time and possible-duplicates panels. Admin-only — see
below:

![Cached mode: cache status banner, growth chart, duplicate detection, storage breakdown](docs/screenshots/cached-mode.png)

## Features

- **Storage by type** — images, documents, archives, video, audio,
  spreadsheets, code, other — as a sortable bar chart, or flip it to
  **storage by uploader** to see who's driving growth.
- **Search & filter** — by filename, issue, or uploader; filter by
  category; sort by size, newest, or "cleanup candidates"
  (`size × days since the issue was last touched` — surfaces old, heavy,
  forgotten attachments first).
- **Project filter** — view a single project or all of them at once.
- **Cached mode** for large instances — a scheduled workflow rule
  recomputes stats hourly so the dashboard loads instantly instead of
  re-scanning everything on every visit. Kicks in automatically past
  5,000 issues, or toggle it by hand. Honest about its tradeoff: it shows
  the top tracked attachments (heaviest + stalest), not the literal full
  corpus — the banner and chart captions say so. **Admin-only**: the
  scheduled job that populates the cache runs with unrestricted
  permissions, so reading or refreshing the shared cache requires
  admin-level access (`ADMIN_READ_APP`/`ADMIN_UPDATE_APP`) — everyone else
  always sees live mode. See `DESIGN.md` §18 for why.
- **Growth over time** — 90-day rolling daily snapshots, 7d/30d/90d
  toggle. Cached mode only (it's the thing computing the snapshots).
- **Duplicate detection** — finds attachments that are byte-for-byte
  identical, even across different issues, and shows how much space
  de-duplicating them would reclaim. Cached mode only.
- **Manual refresh** — force a recompute without waiting for the hourly
  schedule.
- **Bulk delete** — select attachments in the table, confirm in a dry-run
  panel that lists exactly what will be removed, then delete for real via
  the same REST call a manual delete would use (so YouTrack's own
  permission model and destructive-action consent prompt still apply).
  **Admin-only** by policy, on top of that — not just each issue's own
  delete permission — since this tool can select across every project at
  once. See `DESIGN.md` §17 and §19.

## How it works, briefly

Two data modes, picked automatically (or manually):

- **Live**: the widget calls the app's backend, which scans matching
  issues and their attachments server-side (via YouTrack's own scripting
  API, not the paginated public REST API) and returns fresh numbers every
  time. Simple, always accurate, fine for smaller instances.
- **Cached**: a scheduled workflow rule (hourly) does that same scan in
  the background and stores the results — aggregates, a 90-day history,
  and bounded top-N lists (heaviest/stalest attachments, likely
  duplicates) — in the app's global storage. The widget just reads that
  instantly instead of re-scanning. Switches on automatically once an
  instance has more than 5,000 issues. Because the scheduled scan runs as
  YouTrack's system "workflow user" (unrestricted permissions, by design —
  see [on-schedule rules](https://www.jetbrains.com/help/youtrack/devportal/on-schedule-rules.html)),
  reading or refreshing the shared cache is restricted to users with
  admin-level access; everyone else transparently stays on live mode.

The full design history — including the platform quirks and bugs
discovered while building this (an undocumented API capability, a
backend-bundler bug, a reserved-field-name trap in the generated API
client, a hard 4 MiB storage cap) — is in [`DESIGN.md`](DESIGN.md), written
up as it happened rather than after the fact.

## Installing it on your own YouTrack instance

**Prerequisites**

- A self-hosted YouTrack instance you can install apps on (needs
  **Update Project** or **Low-level Admin Write** permission to upload).
- **Node.js 20 LTS — not 21, not any other odd-numbered ("Current")
  release.** This isn't a soft preference: Node 21 breaks this build with
  a real error (an ESM/CJS interop bug in a bundled dependency — see
  "Troubleshooting" below and `DESIGN.md` §9). 20 is what's pinned in
  `app/.nvmrc` and what's actually been tested; 22 LTS is very likely
  fine too (same reasoning — it's LTS, not "Current" — but hasn't been
  verified against this project specifically, so 20 is the safe default).
  **Step 1 below makes sure you're actually on the pinned version**
  before anything else runs.
- [nvm](https://github.com/nvm-sh/nvm) (or another Node version manager)
  to pick up that pin automatically. Don't have one? Install Node 20 LTS
  directly from [nodejs.org](https://nodejs.org/) instead and skip the
  `nvm` lines below.
- A **permanent token** for your YouTrack account: profile → **Account
  Security** → **New Token**. See
  [managing permanent tokens](https://www.jetbrains.com/help/youtrack/server/manage-permanent-token.html).

**Steps**

```bash
cd app

# 1. Get on the right Node version FIRST — do not skip this.
nvm install       # installs the version pinned in .nvmrc (20) if missing
nvm use           # switches to it
node -v           # sanity check: should print v20.x, never v21.x

# 2. Install dependencies
npm install

# 3. Create app/.env (copy app/.env.example) with:
#   YOUTRACK_HOST=https://your-youtrack-instance.example.com
#   YOUTRACK_TOKEN=perm:your-token-here

# 4. Build and deploy
npm run build
npm run upload-local
```

That builds and uploads the app in one go. Once it's uploaded:

1. In YouTrack, go to **Administration → Apps**, find "Attachment
   Insights," and make sure it's enabled.
2. **Attachment Insights** should now appear as its own entry in the
   central left sidebar for everyone on the instance.
3. **Turning on cached mode (admin-only, required manual step):** the
   scheduled hourly job that powers cached mode (growth chart, duplicate
   detection, instant load on large instances) only fires for projects
   the app is attached to — and attachment is **not** automatic. Confirmed
   directly: a project created after this app was installed did not show
   up under the app's project list, even with issues and attachments
   already in it (see `DESIGN.md` §19). To fix: open
   **Administration → Apps → Attachment Insights**, open the **Projects**
   tab, click **Manage projects**, and check the project(s) you want
   covered (or **Select all projects**), then **Save**. Repeat this
   whenever a new project is created that cached mode should include.
   Skip this if you only ever plan to use live mode — live mode scans
   every project the viewing user can see regardless of this setting, and
   is available to every user, not just admins.
4. Cached mode also needs its first data point before the growth chart or
   duplicate detection have anything to show, and is only visible to
   admin-level users (see "Features" above for why). As an admin, either
   wait for the first hourly run, or open the widget, switch to
   **Cached**, and click **Refresh now**.

Re-deploying after a code change is just `npm run update` (build +
upload) from `app/`.

### Alternative: upload via the UI instead of the CLI

If you'd rather not put a permanent token in `.env` on the build machine,
or the machine doing the building can't reach the YouTrack instance over
the network (e.g. it's behind a firewall, or you want to hand the app to
someone else to install), you don't need to build anything yourself:

**Download the latest pre-built zip from
[Releases](https://github.com/fwille/youtrack-attachment-insights/releases/latest)**,
or build it from source instead:

```bash
cd app
nvm install && nvm use   # same Node-version step as above — still applies
npm install
npm run build
npm run pack              # produces app/attachment-insights.zip
```

Then in YouTrack: **Administration → Apps → Add app… → Upload ZIP file…**
and select `attachment-insights.zip`. Uploading again later (after
rebuilding) updates the existing installation in place rather than
creating a duplicate — confirmed by testing this path directly.

### Trying it locally first

There's a ready-to-go local YouTrack instance for testing changes before
they touch a real instance:

```bash
cd local-youtrack
docker compose up -d
```

Starts YouTrack at `http://localhost:8090` (change the port in
`docker-compose.yml` if it's taken). First visit walks you through a
setup wizard — you'll need a wizard token, which you can read from inside
the container:

```bash
docker exec attachment-insights-youtrack \
  cat /opt/youtrack/conf/internal/services/configurationWizard/wizard_token.txt
```

After setup, generate a permanent token from the local instance the same
way as above, point `app/.env` at `http://localhost:8090`, and
`npm run update`.

## Development

See [`app/README.md`](app/README.md) for the generator's full reference
on the project structure, available npm scripts, hot-reload/watch-mode
setup, and how the file-based backend routing works. The short version:

```bash
npm run watch      # rebuild + auto-upload on file changes (no hot reload)
npm run dev        # same, but with instant frontend hot reload
npm run typecheck  # tsc -b --noEmit (also runs as part of `npm run build`)
npm run lint       # ESLint (also runs as part of `npm run build`)
npm run test       # Vitest — pure logic + backend categorization/history (also runs as part of `npm run build`)
npm run test:watch
```

## Troubleshooting

### `SyntaxError: Named export 'youtrackApiGenerator' not found` / `Cannot use import statement outside a module`

You're on Node 21 (or some other non-LTS "Current" release). Run `node -v`
to confirm — if it doesn't print `v20.x`, that's the problem, not
anything specific to your setup. Fix:

```bash
cd app
nvm install
nvm use
node -v   # confirm v20.x now

# If node_modules was already installed under the wrong Node version,
# reinstall clean rather than rebuilding on top of it:
rm -rf node_modules package-lock.json
npm install

npm run build
```

This isn't a one-off fluke — Node's release model alternates LTS
(even-numbered: 18, 20, 22...) and "Current" (odd-numbered: 19, 21, 23...)
releases. Current releases exist for early access to upcoming features,
get roughly six months of support, and aren't meant as a build target.
ESM/CJS interop specifically — which is what breaks here — is one of the
parts of Node that has changed the most across recent versions, so this
class of bug shows up disproportionately on non-LTS releases. Some of
this project's own dependencies declare `engines: "18 || 20 || >=22"` in
their `package.json`, pointedly excluding 21.

### `401 Unauthorized` on upload

- Check `app/.env` has the right `YOUTRACK_HOST` and a non-expired
  `YOUTRACK_TOKEN`.
- Confirm the token's account has **Update Project** or **Low-level
  Admin Write** permission.

### Widget doesn't show up in the sidebar after upload

Check **Administration → Apps → Attachment Insights** is enabled. If
you've since changed the app icon and the sidebar still shows the old
one, that's very likely browser cache (the icon URL has no
cache-busting parameter) — hard-refresh (Ctrl+Shift+R) rather than a
normal reload.

## Known limitations

- **Cache is instance-wide, not per-project.** Selecting a specific
  project in the filter always falls back to a live scan, even in
  "cached" mode — the cache only has data for "everything."
- **Cached mode's lists are bounded**, not exhaustive: top 50
  heaviest/stalest attachments, top 20 duplicate groups. Fine for finding
  the worst offenders; not a complete inventory. The searchable table in
  live mode has no such limit.
- **Workflow execution cost at real scale is unverified.** Tested against
  a local instance with a handful of issues; the scheduled job's actual
  runtime on an instance with thousands of issues hasn't been measured.
- **Cached mode is admin-only**, and non-admin users on very large
  instances therefore always pay the full live-scan cost on every visit
  rather than getting the instant cached load — a deliberate trade for
  not exposing a shared, unrestricted-scan cache to every user. See
  "Features" above.
- **New projects are not automatically covered by cached mode** — the app
  has to be manually re-attached to each project via **Manage projects**
  (confirmed, not just suspected — see "Installing" step 3 and
  `DESIGN.md` §19). Live mode is unaffected; it always scans everything
  the viewing user can see.
- **Bulk delete is admin-only**, even for a user who has delete
  permission on the specific issue — see "Features" above.
- Duplicate detection compares full attachment content (not a
  cryptographic hash — see `DESIGN.md` §15 for why), gated behind a
  same-size check first to bound cost, but a project with many
  coincidentally-same-size attachments will do more work than one
  without.

## License

[MIT](LICENSE)
