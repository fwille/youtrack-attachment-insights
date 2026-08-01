# 7. Scheduled workflow requires manual project attachment

Status: Accepted (finding, not a choice)
Date: 2026-07-31

## Context

`Issue.onSchedule`'s `search` property gates which issues' events fire
the rule's action — an app attached to zero projects might mean the
scheduled cache-refresh job never fires at all. Needed to know whether
project attachment happens automatically on install, since that
directly determines whether cached mode works out of the box.

## Finding

Not automatic — confirmed empirically, not assumed. Created a project
on the instance *after* the app was already installed, added an issue
and a real attachment to it, then checked the app's Projects tab: it
still showed only the original project, with the new one completely
absent despite having live issues and attachments of its own.

The fix an admin needs to take: **Administration → Apps → Attachment
Insights → Projects tab → Manage projects** — a dialog listing every
project on the instance as a checkbox (plus a "Select all projects"
shortcut) — check the project(s) cached mode should cover, **Save**.
Verified the full loop: attaching a project this way updates the tab's
count immediately.

## Consequences

Documented as a required manual step in `README.md`'s installation
instructions rather than assuming automatic behavior. Live mode and
manual "Refresh now" are unaffected by this setting — `search(null, '',
user)` scans every project the calling user can see, completely
independent of which projects the app is attached to. Project
attachment only gates whether the *scheduled* job's trigger ever fires
for a given project's issue events. A newly created project needs this
step repeated for the scheduled job to ever pick up its issues.
