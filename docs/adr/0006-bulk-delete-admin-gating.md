# 6. Bulk delete gated admin-only, at the UI layer

Status: Accepted
Date: 2026-07-31

## Context

Bulk delete already rides the viewing user's own YouTrack session (ADR
3), so per-issue delete permissions already apply — a user without
delete rights on an issue can't bulk-delete through this app either.
That's still the right foundation. The additional ask: bulk, cross-project
deletion is a meaningfully bigger blast radius than a single manual
delete, and worth treating as an elevated capability in its own right
rather than inheriting scope from whatever permissions the viewer
happens to hold.

Cached mode's admin gate (ADR 5) had a free ride on the frontend —
hiding it required no new UI state, since the cache-availability signal
already collapsed to "nothing to show" for non-admins. Bulk delete has
no equivalent signal: its delete calls go straight to YouTrack's core
REST API, never through this app's own backend, so there's nothing
backend-side to gate.

## Decision

Added a dedicated `global/permissions` (GET) endpoint returning
`{isAdmin: boolean}`, using the same `hasPermission('ADMIN_READ_APP')`
check as ADR 5. The frontend fetches it once on mount and hides the
selection checkboxes, selection bar, and delete-confirm panel entirely
when `false` — same "hide, don't disable" pattern as the cached-mode
toggle, defaulting to hidden until the check resolves.

Deliberately **not** layering a server-side block on the delete calls
themselves: there's no backend of ours in that request path to add a
check to.

## Consequences

This is a policy restriction, not a new security boundary. YouTrack's
own permission model plus its native destructive-action consent prompt
(ADR 3) already gate the underlying action regardless of what this
app's UI shows or hides — meaningfully different from ADR 5, where
hiding the button without a backend check would have left a real,
exploitable data-exposure gap.
