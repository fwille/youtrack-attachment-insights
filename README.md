# Attachment Insights for YouTrack

A YouTrack App that shows how much storage your issue attachments are
consuming, broken down by file type, and lets you search across them —
across all projects, in one place. Lives in YouTrack's central left
sidebar, not tucked into a single project's settings.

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
  5,000 issues, or toggle it by hand. Shows the top tracked attachments
  (heaviest + stalest), not the literal full corpus. **Admin-only** —
  see [ADR 5](docs/adr/0005-cached-mode-admin-gating.md).
- **Growth over time** — 90-day rolling daily snapshots, 7d/30d/90d
  toggle. Cached mode only.
- **Duplicate detection** — finds attachments that are byte-for-byte
  identical, even across different issues, and shows how much space
  de-duplicating them would reclaim. Cached mode only.
- **Manual refresh** — force a recompute without waiting for the hourly
  schedule.
- **Bulk delete** — select attachments in the table, confirm in a dry-run
  panel, then delete for real via the same REST call a manual delete
  would use. **Admin-only** by policy — see
  [ADR 6](docs/adr/0006-bulk-delete-admin-gating.md).

## How it works, briefly

Two data modes, picked automatically (or manually): **live** scans
matching issues server-side on every request; **cached** does that same
scan hourly in the background and stores the results, so the dashboard
loads instantly instead of re-scanning. See
[`ARCHITECTURE.md`](ARCHITECTURE.md) for the full architecture, data
model, and security model, and [`docs/adr/`](docs/adr/README.md) for
the reasoning behind specific decisions (why live mode scans via the
scripting API instead of REST, why cached mode is admin-only, why bulk
delete goes straight to YouTrack's REST API, and so on).

## Installing it on your own YouTrack instance

**Prerequisites**

- A self-hosted YouTrack instance you can install apps on (needs
  **Update Project** or **Low-level Admin Write** permission to upload).
- **Node.js 20 LTS** — pinned in `app/.nvmrc`. Node 21 breaks this build
  (see [Troubleshooting](#syntaxerror-named-export-youtrackapigenerator-not-found--cannot-use-import-statement-outside-a-module)
  below); 22 LTS is likely fine but untested. Step 1 below gets you onto
  the pinned version automatically.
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
   Insights," and make sure it's enabled. It should now appear as its
   own entry in the central left sidebar for everyone on the instance.
2. **Turning on cached mode (admin-only, required manual step):**
   project attachment is not automatic — see
   [ADR 7](docs/adr/0007-workflow-project-attachment-manual.md). Open
   **Administration → Apps → Attachment Insights → Projects**, click
   **Manage projects**, check the project(s) you want covered (or
   **Select all projects**), then **Save**. Repeat whenever a new
   project is created. Skip this if you only ever plan to use live
   mode, which is unaffected and available to every user.
3. Cached mode also needs its first data point before the growth chart
   or duplicate detection have anything to show. As an admin, either
   wait for the first hourly run, or open the widget, switch to
   **Cached**, and click **Refresh now**.

Re-deploying after a code change is just `npm run update` (build +
upload) from `app/`.

### Alternative: upload via the UI instead of the CLI

If you'd rather not put a permanent token in `.env` on the build machine,
or the machine doing the building can't reach the YouTrack instance over
the network, you don't need to build anything yourself:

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
creating a duplicate.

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
npm run test       # Vitest (also runs as part of `npm run build`)
npm run test:watch
```

## Troubleshooting

### `SyntaxError: Named export 'youtrackApiGenerator' not found` / `Cannot use import statement outside a module`

You're on Node 21 (or some other non-LTS "Current" release). Run `node -v`
to confirm — if it doesn't print `v20.x`, that's the problem. Fix:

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

Not a one-off fluke: Node's release model alternates LTS (even-numbered:
18, 20, 22...) and "Current" (odd-numbered: 19, 21, 23...) releases, and
ESM/CJS interop — what breaks here — is one of the parts of Node that
changes most across non-LTS releases. Some of this project's own
dependencies declare `engines: "18 || 20 || >=22"`, pointedly excluding 21.

### `401 Unauthorized` on upload

- Check `app/.env` has the right `YOUTRACK_HOST` and a non-expired
  `YOUTRACK_TOKEN`.
- Confirm the token's account has **Update Project** or **Low-level
  Admin Write** permission.

### Widget doesn't show up in the sidebar after upload

Check **Administration → Apps → Attachment Insights** is enabled. If
you've since changed the app icon and the sidebar still shows the old
one, that's very likely browser cache — hard-refresh (Ctrl+Shift+R)
rather than a normal reload.

## Known limitations

See [`ARCHITECTURE.md` → Known limitations](ARCHITECTURE.md#known-limitations)
for the full list (cache boundedness, admin-only cached mode and bulk
delete, workflow execution budget, the accepted npm audit gap).

## License

[MIT](LICENSE)
