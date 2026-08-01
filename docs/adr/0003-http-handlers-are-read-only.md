# 3. HTTP handlers are read-only; destructive actions go through the frontend

Status: Accepted
Date: 2026-07-30

## Context

Wanted a backend endpoint to delete attachments via the scripting API
(`issue.attachments.delete(...)`, using the `Set<T>` interface's generic
`.delete(element)`). Tested against a disposable attachment first; it
failed with `ImmutableIterableWrapper ... Unknown identifier: remove`.
Tested the follow-up hypothesis that an *issue-scoped* handler (`ctx.issue`,
provided directly rather than looked up via `Issue.findById`) might carry
a real edit transaction — same error.

## Decision

Entities fetched inside an HTTP handler — any scope, including
issue-scoped — are read-only, full stop. Only workflow rules that fire in
response to a real edit and commit as part of that transaction get a
mutable entity. This is a hard platform boundary, not a workaround-able
limitation, and it's genuinely different from other backend capabilities
that turned out to be *undocumented but real* (`ctx.globalStorage`,
`IssueAttachment.content`) — this one the types simply don't state at
all.

Bulk delete instead calls YouTrack's plain REST API
(`DELETE /api/issues/{issueId}/attachments/{id}`) directly from the
frontend via `host.fetchYouTrack`, riding the viewing user's own session
— the same helper already used for the project-filter dropdown.

## Consequences

This is arguably the more correct design anyway: deletion respects the
viewing user's own YouTrack permissions exactly as a manual delete
would, with no elevated app-level credential involved — a user without
delete rights on an issue can't bulk-delete through this app either.
YouTrack's own native consent prompt for destructive `fetchYouTrack`
calls is a second, independent safety net on top of this app's own
dry-run confirmation panel.

One mismatch to route around: the REST API's attachment `id` isn't the
same identifier the scripting-api entities expose. The frontend resolves
it at delete time — group selected rows by issue, fetch
`issues/{issueId}/attachments?fields=id,name,created` once per issue,
match by `name`+`created`, then `DELETE` each match.

See also ADR 6 (bulk delete additionally gated admin-only, as a policy
decision on top of this permission model, not a replacement for it).
