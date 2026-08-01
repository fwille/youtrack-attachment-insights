# Architecture Decision Records

Short, standalone records of specific decisions worth preserving with
their reasoning — not a build log. See [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md)
for the current-state overview these decisions feed into, and
[`../../CHANGELOG.md`](../../CHANGELOG.md) for release-by-release history.

| # | Title |
|---|---|
| [0001](0001-widget-extension-point.md) | Widget lives at MAIN_MENU_ITEM, not a project tab |
| [0002](0002-backend-scans-via-scripting-api.md) | Backend scans via the scripting API's search(), not paginated REST |
| [0003](0003-http-handlers-are-read-only.md) | HTTP handlers are read-only; destructive actions go through the frontend |
| [0004](0004-cached-mode-data-model.md) | Cached-mode data model: bounded slices, content comparison for duplicates |
| [0005](0005-cached-mode-admin-gating.md) | Cached mode gated admin-only, server-side |
| [0006](0006-bulk-delete-admin-gating.md) | Bulk delete gated admin-only, at the UI layer |
| [0007](0007-workflow-project-attachment-manual.md) | Scheduled workflow requires manual project attachment |
| [0008](0008-pinned-dependency-versions.md) | Pinned dependency versions, re-tested rather than assumed stale |
| [0009](0009-reserved-api-field-names.md) | Never name a request field `projectId`/`issueId` unless genuinely scoped |
| [0010](0010-input-validation-and-accepted-risk.md) | Validate input reaching a query interpreter; accept documented, low-risk gaps explicitly |
| [0011](0011-type-checking-gate.md) | A real type-checking gate, and the generator bug it found |
