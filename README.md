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
Adds growth-over-time and possible-duplicates panels:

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
  corpus — the banner and chart captions say so.
- **Growth over time** — 90-day rolling daily snapshots, 7d/30d/90d
  toggle. Cached mode only (it's the thing computing the snapshots).
- **Duplicate detection** — finds attachments that are byte-for-byte
  identical, even across different issues, and shows how much space
  de-duplicating them would reclaim. Cached mode only.
- **Manual refresh** — force a recompute without waiting for the hourly
  schedule.

Not yet built: bulk delete. Every feature above is read-only; deleting
attachments is deliberately still on the roadmap rather than rushed in —
see `DESIGN.md` §17.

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
  instance has more than 5,000 issues.

The full design history — including the platform quirks and bugs
discovered while building this (an undocumented API capability, a
backend-bundler bug, a reserved-field-name trap in the generated API
client, a hard 4 MiB storage cap) — is in [`DESIGN.md`](DESIGN.md), written
up as it happened rather than after the fact.

## Installing it on your own YouTrack instance

**Prerequisites**

- A self-hosted YouTrack instance you can install apps on (needs
  **Update Project** or **Low-level Admin Write** permission to upload).
- [Node.js 20 LTS](https://nodejs.org/) (the app pins this via
  `app/.nvmrc` — a newer non-LTS Node has been observed to break the
  build, see `DESIGN.md` §9).
- A **permanent token** for your YouTrack account: profile → **Account
  Security** → **New Token**. See
  [managing permanent tokens](https://www.jetbrains.com/help/youtrack/server/manage-permanent-token.html).

**Steps**

```bash
cd app
npm install

# Create app/.env (copy app/.env.example) with:
#   YOUTRACK_HOST=https://your-youtrack-instance.example.com
#   YOUTRACK_TOKEN=perm:your-token-here

npm run build
npm run upload-local
```

That builds and uploads the app in one go. Once it's uploaded:

1. In YouTrack, go to **Administration → Apps**, find "Attachment
   Insights," and make sure it's enabled.
2. **Attachment Insights** should now appear as its own entry in the
   central left sidebar for everyone on the instance.
3. Optional but recommended: cached mode needs its first data point
   before the growth chart or duplicate detection have anything to show.
   Either wait for the first hourly run, or open the widget, switch to
   **Cached**, and click **Refresh now**.

Re-deploying after a code change is just `npm run update` (build +
upload) from `app/`.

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
npm run watch   # rebuild + auto-upload on file changes (no hot reload)
npm run dev     # same, but with instant frontend hot reload
npm run lint    # ESLint (also runs as part of `npm run build`)
```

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
- **No bulk delete yet** (see above).
- Duplicate detection compares full attachment content (not a
  cryptographic hash — see `DESIGN.md` §15 for why), gated behind a
  same-size check first to bound cost, but a project with many
  coincidentally-same-size attachments will do more work than one
  without.
