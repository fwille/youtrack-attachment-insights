# 1. Widget lives at MAIN_MENU_ITEM, not a project tab

Status: Accepted
Date: 2026-07-30

## Context

The widget needs a home in YouTrack's UI. The generator scaffold defaults
to `PROJECT_SETTINGS` (a tab nested inside one project's settings). But
the whole point of this app is a cross-project view — "what's eating our
attachment storage" across the whole instance, not one project at a
time. A per-project tab can't show that without navigating into each
project separately.

(An earlier assumption that `PROJECT_TAB` was the right extension point
was simply wrong — it doesn't exist in the generator's valid
extension-point list.)

## Decision

Use `MAIN_MENU_ITEM`: a single, central left-sidebar entry, instance-wide,
with an in-app project filter that defaults to "all projects." One
dashboard, not one widget per extension point.

Considered running both a global sidebar widget and a project-tab widget
in parallel (the generator supports multiple widgets per app) —
rejected, to avoid maintaining two separate UIs for overlapping use
cases. Easy to add a project-embedded view later if a genuine need for
one emerges; it's just another `widget add` call.

## Consequences

The widget is reachable from anywhere in the instance, not nested in any
project's settings. Since the widget's frontend code doesn't depend on
which extension point it's mounted at, switching extension points is a
one-line `manifest.json` change, not a regeneration.
