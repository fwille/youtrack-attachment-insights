# 5. Cached mode gated admin-only, server-side

Status: Accepted
Date: 2026-07-31

## Context

The scheduled workflow rule that populates the shared cache runs as
YouTrack's system "workflow user," which per JetBrains' own docs is
granted a full, non-configurable set of permissions. Manual "Refresh
now," by contrast, scans with the clicking user's own permissions (same
`ctx.currentUser` pattern as live mode). Both write to the same shared
`statsCache` extension property — so the cache any given viewer reads
could contain data an unprivileged system scan gathered that they
couldn't see themselves. A real gap, not a theoretical one.

The system-user privilege on scheduled rules isn't something an app can
change — it's inherent to how `Issue.onSchedule` works — so the fix has
to be on the consumption side: who's allowed to read or trigger the
shared cache, not how the scheduled scan itself runs.

## Decision

Gate both `global/stats-cache` (GET) and `global/refresh-cache` (POST)
behind `User.hasPermission('ADMIN_READ_APP' | 'ADMIN_UPDATE_APP')`,
checked server-side on every request — not just hidden in the UI, since
hiding a button doesn't stop a direct API call. Non-admin callers get
back the same zeroed placeholder shape already used for "no cache
computed yet."

## Consequences

That placeholder shape cascades for free on the frontend: `cacheAvailable`
is derived from `cache.computedAt > 0`, and every cached-mode UI element
(the Live/Cached toggle, cache banner, refresh button, growth chart,
duplicates panel) is already gated behind that — denying at the backend
was enough, no separate frontend admin-check was needed for this
feature (contrast with ADR 6, where bulk delete needed one).

Non-admins always see live mode; they never get cached mode's
performance benefit, even on very large instances. A deliberate,
real cost — the alternative (showing a non-admin a fast dashboard
populated by an unrestricted system scan) would be the actual bug.

Verified against a real non-admin account, not just by reading the
code: created a fresh user with no project roles, drove two separate
logged-in browser sessions, and confirmed the admin session sees cached
data while the non-admin session shows no cached-mode UI at all and
correct (permission-scoped) live-mode results.
