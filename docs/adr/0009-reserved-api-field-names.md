# 9. Never name a request field `projectId` or `issueId` unless genuinely scoped to that entity

Status: Accepted (platform gotcha, not really a choice)
Date: 2026-07-30

## Context

A real bug, found by actual use: switching the project filter dropdown
in the browser showed a generic "Error: Unknown error." Every prior
test of the project filter had gone through direct curl against the
backend endpoint or the "All projects" default — the frontend API
client's project-filtered path had never actually been exercised
end-to-end before a real person clicked the dropdown.

Root cause, found by reading the generated API client's own source:
`routeApiCall` treats a request object containing a **`projectId`** key
as a signal to rewrite the call onto a project-scoped URL
(`admin/projects/{id}/extensionEndpoints/...`), *regardless of the
handler's actual declared scope*. This is correct and intentional for
genuinely `"project"`-scoped handlers — but the affected endpoint here
is `"global"`-scoped, so the client silently rewrote every
project-filtered request onto the wrong URL. The same reserved-name
trap exists for `issueId`.

## Decision

Renamed the field from `projectId` to `project` (no special meaning) in
the request type, the handler's parameter read, and the frontend's call
site.

## Consequences

This is a client-library-wide behavior baked into the generated API
client, not something configurable per-call. Applies to any future
endpoint in this codebase: never name a request field `projectId` or
`issueId` unless the handler is genuinely scoped to that entity.
