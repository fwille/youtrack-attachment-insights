import React, {memo, useEffect, useMemo, useState} from 'react';
import LoaderInline from '@jetbrains/ring-ui-built/components/loader-inline/loader-inline';
import {createApi} from '@/api';

const host = await YTApp.register();
const api = createApi(host);

type SummaryData = Awaited<ReturnType<typeof api.global['attachments-summary']['GET']>>;
type StatsCacheData = Awaited<ReturnType<typeof api.global['stats-cache']['GET']>>;
type AttachmentRow = SummaryData['attachments'][number];
type CategoryTotal = SummaryData['categories'][number];
type HistoryPoint = StatsCacheData['history'][number];
type DuplicateGroup = StatsCacheData['duplicates'][number];

type ProjectOption = {
  id: string;
  name: string;
  shortName: string;
};

type SortKey = 'size' | 'staleness' | 'date';
type GroupMode = 'type' | 'uploader';
type ModeOverride = 'auto' | 'live' | 'cached';

const MS_PER_DAY = 86400000;
const MS_PER_MINUTE = 60000;
const MINUTES_PER_HOUR = 60;
const STALE_THRESHOLD_DAYS = 90;
const TOP_UPLOADERS = 8;
const ISO_DATE_PREFIX_LENGTH = 10;
const BYTES_PER_UNIT = 1024;
const CACHE_ISSUE_THRESHOLD = 5000;

const CATEGORY_LABELS: Record<string, string> = {
  images: 'Images',
  documents: 'Documents',
  archives: 'Archives',
  video: 'Video',
  audio: 'Audio',
  spreadsheets: 'Spreadsheets',
  code: 'Code',
  other: 'Other',
};

const CATEGORY_VAR: Record<string, string> = {
  images: '--cat-images',
  documents: '--cat-documents',
  archives: '--cat-archives',
  video: '--cat-video',
  audio: '--cat-audio',
  spreadsheets: '--cat-spreadsheets',
  code: '--cat-code',
  other: '--cat-other',
};

const UPLOADER_PALETTE = [
  '--cat-images', '--cat-documents', '--cat-archives', '--cat-video',
  '--cat-audio', '--cat-spreadsheets', '--cat-code', '--cat-other',
];

function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(BYTES_PER_UNIT)), units.length - 1);
  const value = bytes / Math.pow(BYTES_PER_UNIT, exponent);
  return `${exponent === 0 ? value : value.toFixed(1)} ${units[exponent]}`;
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, ISO_DATE_PREFIX_LENGTH);
}

function formatRelativeTime(timestamp: number): string {
  const minutesAgo = Math.floor((Date.now() - timestamp) / MS_PER_MINUTE);
  if (minutesAgo < 1) {
    return 'just now';
  }
  if (minutesAgo < MINUTES_PER_HOUR) {
    return `${minutesAgo}m ago`;
  }
  const hoursAgo = Math.floor(minutesAgo / MINUTES_PER_HOUR);
  return `${hoursAgo}h ago`;
}

function categoryVar(category: string): string {
  return `var(${CATEGORY_VAR[category] ?? '--cat-other'})`;
}

function dedupeRows(rows: AttachmentRow[]): AttachmentRow[] {
  const seen = new Set<string>();
  const result: AttachmentRow[] = [];
  rows.forEach((row) => {
    const key = `${row.issueId}|${row.name}|${row.created}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(row);
    }
  });
  return result;
}

const StorageChart: React.FunctionComponent<{
  categories: CategoryTotal[];
  attachments: AttachmentRow[];
  cachedNote: boolean;
}> = ({categories, attachments, cachedNote}) => {
  const [groupMode, setGroupMode] = useState<GroupMode>('type');

  const maxTypeSize = useMemo(
    () => Math.max(1, ...categories.map((c) => c.totalSize)),
    [categories],
  );

  const uploaderTotals = useMemo(() => {
    const totals = new Map<string, number>();
    attachments.forEach((a) => {
      totals.set(a.author, (totals.get(a.author) ?? 0) + a.size);
    });
    return Array.from(totals.entries())
      .map(([author, totalSize]) => ({author, totalSize}))
      .sort((a, b) => b.totalSize - a.totalSize)
      .slice(0, TOP_UPLOADERS);
  }, [attachments]);

  const maxUploaderSize = useMemo(
    () => Math.max(1, ...uploaderTotals.map((u) => u.totalSize)),
    [uploaderTotals],
  );

  return (
    <div className="ai-card ai-chart-card">
      <div className="ai-chart-head">
        <h2>Storage by {groupMode}</h2>
        <div className="ai-pill-row" role="group" aria-label="Group by">
          <button
            type="button"
            className="ai-pill"
            aria-pressed={groupMode === 'type'}
            onClick={() => setGroupMode('type')}
          >
            By type
          </button>
          <button
            type="button"
            className="ai-pill"
            aria-pressed={groupMode === 'uploader'}
            onClick={() => setGroupMode('uploader')}
          >
            By uploader
          </button>
        </div>
      </div>
      <div className="ai-bar-list">
        {groupMode === 'type' && categories.map((c) => (
          <div className="ai-bar-row" key={c.category}>
            <span className="ai-bar-name">
              <span className="ai-swatch" style={{background: categoryVar(c.category)}}/>
              {CATEGORY_LABELS[c.category] ?? c.category}
            </span>
            <div className="ai-bar-track">
              <div
                className="ai-bar-fill"
                style={{width: `${(c.totalSize / maxTypeSize) * 100}%`, background: categoryVar(c.category)}}
              />
            </div>
            <span className="ai-bar-value">{formatBytes(c.totalSize)}</span>
          </div>
        ))}
        {groupMode === 'uploader' && uploaderTotals.map((u, i) => (
          <div className="ai-bar-row" key={u.author}>
            <span className="ai-bar-name">
              <span
                className="ai-swatch"
                style={{background: `var(${UPLOADER_PALETTE[i % UPLOADER_PALETTE.length]})`}}
              />
              {u.author}
            </span>
            <div className="ai-bar-track">
              <div
                className="ai-bar-fill"
                style={{
                  width: `${(u.totalSize / maxUploaderSize) * 100}%`,
                  background: `var(${UPLOADER_PALETTE[i % UPLOADER_PALETTE.length]})`,
                }}
              />
            </div>
            <span className="ai-bar-value">{formatBytes(u.totalSize)}</span>
          </div>
        ))}
        {groupMode === 'uploader' && uploaderTotals.length === 0 && (
          <div className="ai-empty">No attachments</div>
        )}
      </div>
      {cachedNote && (
        <div className="ai-muted" style={{marginTop: '8px'}}>
          Based on the top tracked attachments in the cache, not the full corpus.
        </div>
      )}
    </div>
  );
};

function sortRows(list: Array<AttachmentRow & {staleDays: number}>, sortKey: SortKey): void {
  if (sortKey === 'size') {
    list.sort((a, b) => b.size - a.size);
  } else if (sortKey === 'date') {
    list.sort((a, b) => b.created - a.created);
  } else {
    list.sort((a, b) => (b.size * b.staleDays) - (a.size * a.staleDays));
  }
}

function filterRows(attachments: AttachmentRow[], search: string, categoryFilter: string | null): AttachmentRow[] {
  let list = attachments;
  const trimmedSearch = search.trim().toLowerCase();
  if (trimmedSearch) {
    list = list.filter((a) =>
      a.name.toLowerCase().includes(trimmedSearch) ||
      a.issueId.toLowerCase().includes(trimmedSearch) ||
      a.author.toLowerCase().includes(trimmedSearch));
  }
  if (categoryFilter) {
    list = list.filter((a) => a.category === categoryFilter);
  }
  return list;
}

function rowKey(row: AttachmentRow): string {
  return `${row.issueId}|${row.name}|${row.created}`;
}

type RemoteAttachment = {id: string; name: string; created: number};

type DeleteOutcome = {
  succeeded: AttachmentRow[];
  failed: Array<{row: AttachmentRow; reason: string}>;
};

// Deletion has to happen client-side via the REST API using the viewing
// user's own session (host.fetchYouTrack), not through our backend: HTTP
// handlers only get read-only entity views (confirmed empirically — see
// DESIGN.md — issue.attachments.delete() throws "Unknown identifier:
// remove" even in an issue-scoped handler). This is arguably the more
// correct permission model anyway: a user without delete rights on an
// issue can't bulk-delete through this app either, since it rides their
// own session rather than an elevated app-level credential.
async function deleteAttachments(selected: AttachmentRow[]): Promise<DeleteOutcome> {
  const succeeded: AttachmentRow[] = [];
  const failed: Array<{row: AttachmentRow; reason: string}> = [];

  const byIssue = new Map<string, AttachmentRow[]>();
  selected.forEach((row) => {
    const list = byIssue.get(row.issueId) ?? [];
    list.push(row);
    byIssue.set(row.issueId, list);
  });

  for (const [issueId, rowsForIssue] of byIssue) {
    let remote: RemoteAttachment[];
    try {
      remote = await host.fetchYouTrack(
        `issues/${issueId}/attachments?fields=id,name,created`,
        {method: 'GET'},
      ) as RemoteAttachment[];
    } catch {
      rowsForIssue.forEach((row) => failed.push({row, reason: 'Could not list attachments on this issue'}));
      continue;
    }

    for (const row of rowsForIssue) {
      const match = remote.find((r) => r.name === row.name && r.created === row.created);
      if (!match) {
        failed.push({row, reason: 'Not found (already deleted?)'});
        continue;
      }
      try {
        await host.fetchYouTrack(`issues/${issueId}/attachments/${match.id}`, {method: 'DELETE'});
        succeeded.push(row);
      } catch {
        failed.push({row, reason: 'Delete request failed'});
      }
    }
  }

  return {succeeded, failed};
}

const DeleteConfirmPanel: React.FunctionComponent<{
  rows: AttachmentRow[];
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({rows, deleting, onCancel, onConfirm}) => {
  const totalSize = rows.reduce((sum, r) => sum + r.size, 0);

  return (
    <div className="ai-confirm-panel">
      <div className="ai-confirm-head">
        <strong>Delete {rows.length} attachment{rows.length === 1 ? '' : 's'}?</strong>
        <span className="ai-muted">{formatBytes(totalSize)} total — this cannot be undone.</span>
      </div>
      <ul className="ai-confirm-list">
        {rows.map((row) => (
          <li key={rowKey(row)}>
            <span className="ai-file-name">{row.name}</span> — {row.issueId} · {formatBytes(row.size)}
          </li>
        ))}
      </ul>
      <div className="ai-confirm-actions">
        <button type="button" className="ai-pill" onClick={onCancel} disabled={deleting}>
          Cancel
        </button>
        <button type="button" className="ai-btn-danger" onClick={onConfirm} disabled={deleting}>
          {deleting ? 'Deleting…' : `Delete ${rows.length} attachment${rows.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
};

const AttachmentsTable: React.FunctionComponent<{
  categories: CategoryTotal[];
  attachments: AttachmentRow[];
  onDataChanged: () => void;
  isAdmin: boolean;
}> = ({categories, attachments, onDataChanged, isAdmin}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('size');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const rows = useMemo(() => {
    const filtered = filterRows(attachments, search, categoryFilter);
    const now = Date.now();
    const scored = filtered.map((a) => ({
      ...a,
      staleDays: Math.max(0, Math.floor((now - a.issueUpdated) / MS_PER_DAY)),
    }));
    sortRows(scored, sortKey);
    return scored;
  }, [attachments, search, categoryFilter, sortKey]);

  const toggleRow = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const toggleAllVisible = () => {
    const visibleKeys = rows.map(rowKey);
    const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => selected.has(k));
    setSelected((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleKeys.forEach((k) => next.delete(k));
      } else {
        visibleKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const selectedRows = attachments.filter((a) => selected.has(rowKey(a)));

  const runDelete = async () => {
    setDeleting(true);
    const outcome = await deleteAttachments(selectedRows);
    setDeleting(false);
    setConfirming(false);
    setSelected(new Set());
    const parts = [`Deleted ${outcome.succeeded.length}`];
    if (outcome.failed.length > 0) {
      parts.push(`${outcome.failed.length} failed`);
    }
    setResult(parts.join(', '));
    if (outcome.succeeded.length > 0) {
      onDataChanged();
    }
  };

  return (
    <div className="ai-card ai-table-card">
      <div className="ai-table-head">
        <input
          className="ai-search"
          placeholder="Search by filename, issue, or uploader…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="ai-sort-select"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
        >
          <option value="size">Sort: Largest first</option>
          <option value="staleness">Sort: Cleanup candidates</option>
          <option value="date">Sort: Newest first</option>
        </select>
      </div>
      <div className="ai-filter-pills" role="group" aria-label="Category filter">
        <button
          type="button"
          className="ai-pill"
          aria-pressed={categoryFilter === null}
          onClick={() => setCategoryFilter(null)}
        >
          All types
        </button>
        {categories.filter((c) => c.count > 0).map((c) => (
          <button
            key={c.category}
            type="button"
            className="ai-pill"
            aria-pressed={categoryFilter === c.category}
            onClick={() => setCategoryFilter(c.category)}
          >
            {CATEGORY_LABELS[c.category] ?? c.category}
          </button>
        ))}
      </div>

      {isAdmin && selected.size > 0 && (
        <div className="ai-selection-bar">
          <span>{selected.size} selected</span>
          <div className="ai-selection-actions">
            <button type="button" className="ai-pill" onClick={() => setSelected(new Set())}>
              Clear
            </button>
            <button type="button" className="ai-btn-danger" onClick={() => setConfirming(true)}>
              Delete selected…
            </button>
          </div>
        </div>
      )}

      {isAdmin && confirming && (
        <DeleteConfirmPanel
          rows={selectedRows}
          deleting={deleting}
          onCancel={() => setConfirming(false)}
          onConfirm={runDelete}
        />
      )}

      {result && !confirming && (
        <div className="ai-muted" style={{marginBottom: '8px'}}>
          {result}{' '}
          <button type="button" className="ai-issue-link" style={{border: 'none', background: 'none'}} onClick={() => setResult(null)}>
            dismiss
          </button>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="ai-empty">No attachments match.</div>
      ) : (
        <table className="ai-table">
          <thead>
            <tr>
              {isAdmin && (
                <th className="ai-select-col">
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && rows.every((r) => selected.has(rowKey(r)))}
                    onChange={toggleAllVisible}
                    aria-label="Select all visible"
                  />
                </th>
              )}
              <th>File</th>
              <th>Issue</th>
              <th>Uploader</th>
              <th className="ai-num">Size</th>
              <th>Uploaded</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const key = rowKey(row);
              return (
                <tr key={key}>
                  {isAdmin && (
                    <td className="ai-select-col">
                      <input
                        type="checkbox"
                        checked={selected.has(key)}
                        onChange={() => toggleRow(key)}
                        aria-label={`Select ${row.name}`}
                      />
                    </td>
                  )}
                  <td>
                    <div className="ai-file-cell">
                      <span className="ai-swatch" style={{background: categoryVar(row.category)}}/>
                      <div>
                        <div className="ai-file-name">{row.name}</div>
                        <div className="ai-muted">
                          {(CATEGORY_LABELS[row.category] ?? row.category)} · {formatBytes(row.size)}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <a className="ai-issue-link" href={row.issueUrl} target="_blank" rel="noopener noreferrer">
                      {row.issueId}
                    </a>
                    {row.staleDays > STALE_THRESHOLD_DAYS && (
                      <div className="ai-stale-badge">Stale · {row.staleDays}d</div>
                    )}
                  </td>
                  <td>{row.author}</td>
                  <td className="ai-num">{formatBytes(row.size)}</td>
                  <td className="ai-muted">{formatDate(row.created)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};

type RangeKey = '7d' | '30d' | '90d';

const RANGE_DAYS: Record<RangeKey, number> = {'7d': 7, '30d': 30, '90d': 90};

const GrowthChart: React.FunctionComponent<{history: HistoryPoint[]}> = ({history}) => {
  const [range, setRange] = useState<RangeKey>('30d');
  const points = useMemo(() => history.slice(-RANGE_DAYS[range]), [history, range]);

  const chartWidth = 420;
  const chartHeight = 120;

  const {linePath, areaPath} = useMemo(() => {
    if (points.length < 2) {
      return {linePath: '', areaPath: ''};
    }
    const maxSize = Math.max(1, ...points.map((p) => p.totalSize));
    const stepX = chartWidth / (points.length - 1);
    const coords = points.map((p, i) => [i * stepX, chartHeight - (p.totalSize / maxSize) * chartHeight]);
    const line = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
    const area = `${line} L${chartWidth},${chartHeight} L0,${chartHeight} Z`;
    return {linePath: line, areaPath: area};
  }, [points]);

  return (
    <div className="ai-card ai-chart-card">
      <div className="ai-chart-head">
        <h2>Growth over time</h2>
        <div className="ai-pill-row" role="group" aria-label="Time range">
          {(Object.keys(RANGE_DAYS) as RangeKey[]).map((r) => (
            <button
              key={r}
              type="button"
              className="ai-pill"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      {points.length < 2 ? (
        <div className="ai-empty">Not enough history yet for this range.</div>
      ) : (
        <>
          <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="ai-growth-svg" preserveAspectRatio="none">
            <path d={areaPath} className="ai-growth-area"/>
            <path d={linePath} className="ai-growth-line" fill="none"/>
          </svg>
          <div className="ai-growth-labels">
            <span>{points[0].date}</span>
            <span>{points[points.length - 1].date} · {formatBytes(points[points.length - 1].totalSize)}</span>
          </div>
        </>
      )}
    </div>
  );
};

function resolveEffectiveMode(
  modeOverride: ModeOverride, canUseCached: boolean, autoWantsCached: boolean,
): 'live' | 'cached' {
  if (modeOverride === 'cached' && canUseCached) {
    return 'cached';
  }
  if (modeOverride === 'live') {
    return 'live';
  }
  return autoWantsCached ? 'cached' : 'live';
}

const Header: React.FunctionComponent<{
  projects: ProjectOption[];
  projectId: string;
  onProjectChange: (projectId: string) => void;
  canUseCached: boolean;
  effectiveMode: 'live' | 'cached';
  onModeChange: (mode: 'live' | 'cached') => void;
}> = ({projects, projectId, onProjectChange, canUseCached, effectiveMode, onModeChange}) => (
  <div className="ai-header">
    <h2>Attachment Insights</h2>
    <div className="ai-header-controls">
      {canUseCached && (
        <div className="ai-pill-row" role="group" aria-label="Data mode">
          <button
            type="button"
            className="ai-pill"
            aria-pressed={effectiveMode === 'live'}
            onClick={() => onModeChange('live')}
          >
            Live
          </button>
          <button
            type="button"
            className="ai-pill"
            aria-pressed={effectiveMode === 'cached'}
            onClick={() => onModeChange('cached')}
          >
            Cached
          </button>
        </div>
      )}
      <select
        className="ai-project-select"
        value={projectId}
        onChange={(e) => onProjectChange(e.target.value)}
      >
        <option value="">All projects</option>
        {projects.map((p) => (
          <option key={p.id} value={p.shortName}>{p.name}</option>
        ))}
      </select>
    </div>
  </div>
);

type DisplayData = {
  totalSize: number;
  totalCount: number;
  issueCount: number;
  categories: CategoryTotal[];
  attachments: AttachmentRow[];
};

function computeDisplay(
  effectiveMode: 'live' | 'cached', cache: StatsCacheData | null, data: SummaryData | null,
): DisplayData | null {
  if (effectiveMode === 'cached' && cache) {
    return {
      totalSize: cache.totalSize,
      totalCount: cache.totalCount,
      issueCount: cache.issueCount,
      categories: cache.categories,
      attachments: dedupeRows([...cache.topHeaviest, ...cache.topStalest]),
    };
  }
  return data;
}

const StatRow: React.FunctionComponent<{display: DisplayData}> = ({display}) => {
  const largestCategory = useMemo(() => {
    if (display.categories.length === 0) {
      return null;
    }
    return display.categories.reduce((max, c) => (c.totalSize > max.totalSize ? c : max), display.categories[0]);
  }, [display.categories]);

  return (
    <div className="ai-stat-row">
      <div className="ai-card ai-stat">
        <span className="ai-stat-label">Total attachment storage</span>
        <span className="ai-stat-value">{formatBytes(display.totalSize)}</span>
        <span className="ai-stat-sub">{display.totalCount} attachments</span>
      </div>
      <div className="ai-card ai-stat">
        <span className="ai-stat-label">Issues with attachments</span>
        <span className="ai-stat-value">{display.issueCount}</span>
      </div>
      <div className="ai-card ai-stat">
        <span className="ai-stat-label">Largest category</span>
        <span className="ai-stat-value">
          {largestCategory ? (CATEGORY_LABELS[largestCategory.category] ?? largestCategory.category) : '—'}
        </span>
        <span className="ai-stat-sub">{largestCategory ? formatBytes(largestCategory.totalSize) : ''}</span>
      </div>
    </div>
  );
};

const CacheBanner: React.FunctionComponent<{
  cache: StatsCacheData;
  attachmentCount: number;
  refreshing: boolean;
  onRefresh: () => void;
}> = ({cache, attachmentCount, refreshing, onRefresh}) => (
  <div className="ai-cache-banner">
    <span>
      Cached · updated {formatRelativeTime(cache.computedAt)} · {cache.issueCount} issues scanned ·
      showing top {attachmentCount} tracked attachments (heaviest + stalest)
    </span>
    <button type="button" className="ai-pill" onClick={onRefresh} disabled={refreshing}>
      {refreshing ? 'Refreshing…' : 'Refresh now'}
    </button>
  </div>
);

const DuplicatesPanel: React.FunctionComponent<{groups: DuplicateGroup[]}> = ({groups}) => {
  if (groups.length === 0) {
    return null;
  }
  const totalWasted = groups.reduce((sum, g) => sum + g.wastedBytes, 0);

  return (
    <div className="ai-card ai-table-card">
      <div className="ai-chart-head">
        <h2>Possible duplicates</h2>
        <span className="ai-muted">{groups.length} groups · {formatBytes(totalWasted)} reclaimable</span>
      </div>
      <div className="ai-dup-list">
        {groups.map((g) => (
          <div className="ai-dup-group" key={`${g.size}-${g.count}`}>
            <div className="ai-muted">
              {g.count} copies · {formatBytes(g.size)} each · {formatBytes(g.wastedBytes)} wasted
            </div>
            <ul className="ai-dup-items">
              {g.attachments.map((a) => (
                <li key={`${a.issueId}-${a.name}-${a.created}`}>
                  <span className="ai-file-name">{a.name}</span> —{' '}
                  <a className="ai-issue-link" href={a.issueUrl} target="_blank" rel="noopener noreferrer">
                    {a.issueId}
                  </a>{' '}
                  · {a.author}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
};

const CachedModeExtras: React.FunctionComponent<{
  cache: StatsCacheData;
  attachmentCount: number;
  refreshing: boolean;
  onRefresh: () => void;
}> = ({cache, attachmentCount, refreshing, onRefresh}) => (
  <>
    <CacheBanner cache={cache} attachmentCount={attachmentCount} refreshing={refreshing} onRefresh={onRefresh}/>
    {cache.history.length > 0 && <GrowthChart history={cache.history}/>}
    <DuplicatesPanel groups={cache.duplicates}/>
  </>
);

const AppComponent: React.FunctionComponent = () => {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectId, setProjectId] = useState<string>('');
  const [data, setData] = useState<SummaryData | null>(null);
  const [cache, setCache] = useState<StatsCacheData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modeOverride, setModeOverride] = useState<ModeOverride>('auto');
  const [refreshToken, setRefreshToken] = useState(0);
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    host.fetchYouTrack('admin/projects?fields=id,name,shortName', {method: 'GET'})
      .then((result) => setProjects(result as ProjectOption[]))
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    api.global['stats-cache'].GET({}).then(setCache).catch(() => setCache(null));
  }, []);

  useEffect(() => {
    // Bulk delete is admin-only by policy (not just by each issue's own
    // delete permission — see DESIGN.md §19): unlike cached mode, its
    // delete calls go straight to YouTrack's REST API via the viewer's own
    // session, not through this app's backend, so there's nothing else to
    // gate it against. Defaults to false (hidden) until this resolves.
    api.global.permissions.GET({}).then((r) => setIsAdmin(r.isAdmin)).catch(() => setIsAdmin(false));
  }, []);

  const cacheAvailable = Boolean(cache) && (cache?.computedAt ?? 0) > 0;
  const canUseCached = projectId === '' && cacheAvailable;
  const autoWantsCached = canUseCached && (cache?.issueCount ?? 0) > CACHE_ISSUE_THRESHOLD;
  const effectiveMode = resolveEffectiveMode(modeOverride, canUseCached, autoWantsCached);

  useEffect(() => {
    if (effectiveMode !== 'live') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    api.global['attachments-summary'].GET(projectId ? {project: projectId} : {})
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unknown error'))
      .finally(() => setLoading(false));
  }, [projectId, effectiveMode, refreshToken]);

  const refreshCache = () => {
    setRefreshing(true);
    api.global['refresh-cache'].POST({})
      .then(setCache)
      .catch(() => undefined)
      .finally(() => setRefreshing(false));
  };

  const handleDataChanged = () => {
    setRefreshToken((t) => t + 1);
    if (effectiveMode === 'cached') {
      refreshCache();
    }
  };

  const display = useMemo(
    () => computeDisplay(effectiveMode, cache, data),
    [effectiveMode, cache, data],
  );

  if (loading && !display) {
    return <div className="widget"><LoaderInline/></div>;
  }

  if (error && effectiveMode === 'live') {
    return <div className="widget">Error: {error}</div>;
  }

  if (!display) {
    return null;
  }

  return (
    <div className="widget">
      <Header
        projects={projects}
        projectId={projectId}
        onProjectChange={(id) => { setProjectId(id); setModeOverride('auto'); }}
        canUseCached={canUseCached}
        effectiveMode={effectiveMode}
        onModeChange={setModeOverride}
      />

      {effectiveMode === 'cached' && cache && (
        <CachedModeExtras
          cache={cache}
          attachmentCount={display.attachments.length}
          refreshing={refreshing}
          onRefresh={refreshCache}
        />
      )}

      <StatRow display={display}/>

      <StorageChart
        categories={display.categories}
        attachments={display.attachments}
        cachedNote={effectiveMode === 'cached'}
      />

      <AttachmentsTable
        categories={display.categories}
        attachments={display.attachments}
        onDataChanged={handleDataChanged}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export const App = memo(AppComponent);
