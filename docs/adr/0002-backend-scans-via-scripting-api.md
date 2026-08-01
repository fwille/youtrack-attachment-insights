# 2. Backend scans via the scripting API's search(), not paginated REST

Status: Accepted
Date: 2026-07-30

## Context

The public REST API has no bulk or instance-wide attachment endpoint —
scanning attachments across an instance would mean paginated
`GET /api/issues?...` calls (~42 issues/page) driven from the browser.

## Decision

Backend HTTP handlers run server-side inside YouTrack itself and can use
`@jetbrains/youtrack-scripting-api`'s `search()`/`entities` directly —
the same API workflow scripts use, not the public REST API.
`search(folder, query, user)` returns matching issues respecting the
calling user's permissions, with no pagination concerns at all (it's
in-process entity access, not a REST round-trip). `IssueAttachment` also
exposes `content`/`base64Content` directly, so duplicate detection (see
ADR 4) needs no separate REST download round-trip either.

## Consequences

All backend data scanning goes through this scripting API. Live mode's
scan and the cached-mode scheduled job share the same approach; project
scoping is a `project: <shortName>` clause folded into the search query
string rather than passing a `Project` entity as the search `folder`
(the published type doesn't actually support that despite the official
example implying otherwise).

**A real, hard-won constraint follows from using this API from backend
router handler files**: the backend router-bundling plugin
(`youtrackRouter()`) does not do a normal module bundle. It preserves
top-level `function` declarations but silently drops top-level `const`
data (lookup tables, arrays) — even within the same file — causing a
`ReferenceError` at runtime with no build-time warning. Every lookup
table or data structure in a backend router handler file must be
declared *inside* a function body, never at module scope. This is why
`categorize()`'s extension/MIME lookup tables, for example, are
duplicated verbatim across the three files that need them (see
`app/src/backend/router/global/attachments-summary/GET.ts`,
`refresh-cache/POST.ts`, and `app/src/backend/workflows/refresh-attachment-cache.ts`)
rather than shared via a common import — sharing one would silently
break at runtime.
