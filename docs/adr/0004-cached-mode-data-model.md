# 4. Cached-mode data model: bounded slices, content comparison for duplicates

Status: Accepted
Date: 2026-07-30

## Context

Extension-property storage (`AppGlobalStorage.statsCache`, used for the
cached-mode blob) has a hard cap per value. A full per-attachment row
list — thousands of rows as JSON, each with name/issue/uploader/size/
timestamps — could plausibly exceed it on a large instance.

Separately, wanted duplicate detection: find attachments that are
byte-for-byte identical, even across different issues. The REST API
exposes no content hash, and YouTrack's app/workflow JS runtime is
JVM-hosted (not Node — confirmed indirectly via a Java/Xodus-flavored
error message elsewhere in this project), so Node's `crypto` module
isn't available. A hand-rolled hash implementation would also need its
own lookup tables, running back into the module-scope-`const`-gets-dropped
bundler constraint (ADR 2) for no real benefit.

## Decision

**Payload size**: measured the cap empirically rather than guessing —
a 1,000 KB write to an `AppGlobalStorage` extension property succeeds;
5,000 KB fails with `ByteIterable length is greater than max allowed
size of 4194304 bytes`. A clean 4 MiB (4,194,304 byte) hard cap. A
failed write does not clobber the previously stored value, so a write
can be attempted speculatively.

Cached mode therefore stores aggregates + 90-day growth history +
curated **bounded top-N slices** — top 50 heaviest attachments, top 50
stalest (by `size × days-since-issue-last-activity`), top 20 duplicate
groups (by reclaimable bytes) — never the complete attachment list. The
full searchable table stays live-scanned rather than fully pre-cached.

**Duplicate detection**: compare `IssueAttachment.base64Content` directly
for exact string equality within same-size buckets, rather than hashing.
Strictly more correct than a hash (zero collision risk) and needs no
library. Two-phase to bound cost: group by the cheap `size` signal
first (already available from the main scan); only pull and compare
`.base64Content` — the expensive part — for attachments that land in a
size-bucket with more than one member.

## Consequences

Cached mode is honestly bounded, not exhaustive, and the UI captions
this explicitly ("top tracked attachments," not "all attachments").
Duplicate detection and growth history are cached-mode-only features —
not available in live mode, since they depend on data the scheduled job
accumulates over time or content bytes not worth pulling on every live
page load.
