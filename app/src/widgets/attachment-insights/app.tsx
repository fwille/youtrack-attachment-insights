import React, {memo, useEffect, useMemo, useState} from 'react';
import LoaderInline from '@jetbrains/ring-ui-built/components/loader-inline/loader-inline';
import {createApi} from '@/api';

const host = await YTApp.register();
const api = createApi(host);

type SummaryData = Awaited<ReturnType<typeof api.global['attachments-summary']['GET']>>;
type AttachmentRow = SummaryData['attachments'][number];

type ProjectOption = {
  id: string;
  name: string;
  shortName: string;
};

type SortKey = 'size' | 'staleness' | 'date';
type GroupMode = 'type' | 'uploader';

const MS_PER_DAY = 86400000;
const STALE_THRESHOLD_DAYS = 90;
const TOP_UPLOADERS = 8;
const ISO_DATE_PREFIX_LENGTH = 10;
const BYTES_PER_UNIT = 1024;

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

function categoryVar(category: string): string {
  return `var(${CATEGORY_VAR[category] ?? '--cat-other'})`;
}

const AppComponent: React.FunctionComponent = () => {
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectId, setProjectId] = useState<string>('');
  const [data, setData] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('size');
  const [groupMode, setGroupMode] = useState<GroupMode>('type');

  useEffect(() => {
    host.fetchYouTrack('admin/projects?fields=id,name,shortName', {method: 'GET'})
      .then((result) => setProjects(result as ProjectOption[]))
      .catch(() => setProjects([]));
  }, []);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api.global['attachments-summary'].GET(projectId ? {projectId} : {})
      .then(setData)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unknown error'))
      .finally(() => setLoading(false));
  }, [projectId]);

  const maxTypeSize = useMemo(
    () => Math.max(1, ...(data?.categories.map((c) => c.totalSize) ?? [])),
    [data],
  );

  const uploaderTotals = useMemo(() => {
    if (!data) {
      return [];
    }
    const totals = new Map<string, number>();
    data.attachments.forEach((a) => {
      totals.set(a.author, (totals.get(a.author) ?? 0) + a.size);
    });
    return Array.from(totals.entries())
      .map(([author, totalSize]) => ({author, totalSize}))
      .sort((a, b) => b.totalSize - a.totalSize)
      .slice(0, TOP_UPLOADERS);
  }, [data]);

  const maxUploaderSize = useMemo(
    () => Math.max(1, ...uploaderTotals.map((u) => u.totalSize)),
    [uploaderTotals],
  );

  const largestCategory = useMemo(() => {
    if (!data || data.categories.length === 0) {
      return null;
    }
    return data.categories.reduce((max, c) => (c.totalSize > max.totalSize ? c : max), data.categories[0]);
  }, [data]);

  const rows = useMemo(() => {
    if (!data) {
      return [];
    }
    let list: AttachmentRow[] = data.attachments;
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

    const now = Date.now();
    const scored = list.map((a) => ({
      ...a,
      staleDays: Math.max(0, Math.floor((now - a.issueUpdated) / MS_PER_DAY)),
    }));

    if (sortKey === 'size') {
      scored.sort((a, b) => b.size - a.size);
    } else if (sortKey === 'date') {
      scored.sort((a, b) => b.created - a.created);
    } else {
      scored.sort((a, b) => (b.size * b.staleDays) - (a.size * a.staleDays));
    }
    return scored;
  }, [data, search, categoryFilter, sortKey]);

  if (loading && !data) {
    return <div className="widget"><LoaderInline/></div>;
  }

  if (error) {
    return <div className="widget">Error: {error}</div>;
  }

  if (!data) {
    return null;
  }

  return (
    <div className="widget">
      <div className="ai-header">
        <h2>Attachment Insights</h2>
        <select
          className="ai-project-select"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.shortName}>{p.name}</option>
          ))}
        </select>
      </div>

      <div className="ai-stat-row">
        <div className="ai-card ai-stat">
          <span className="ai-stat-label">Total attachment storage</span>
          <span className="ai-stat-value">{formatBytes(data.totalSize)}</span>
          <span className="ai-stat-sub">{data.totalCount} attachments</span>
        </div>
        <div className="ai-card ai-stat">
          <span className="ai-stat-label">Issues with attachments</span>
          <span className="ai-stat-value">{data.issueCount}</span>
        </div>
        <div className="ai-card ai-stat">
          <span className="ai-stat-label">Largest category</span>
          <span className="ai-stat-value">
            {largestCategory ? (CATEGORY_LABELS[largestCategory.category] ?? largestCategory.category) : '—'}
          </span>
          <span className="ai-stat-sub">{largestCategory ? formatBytes(largestCategory.totalSize) : ''}</span>
        </div>
      </div>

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
          {groupMode === 'type' && data.categories.map((c) => (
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
      </div>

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
          {data.categories.filter((c) => c.count > 0).map((c) => (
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

        {rows.length === 0 ? (
          <div className="ai-empty">No attachments match.</div>
        ) : (
          <table className="ai-table">
            <thead>
              <tr>
                <th>File</th>
                <th>Issue</th>
                <th>Uploader</th>
                <th className="ai-num">Size</th>
                <th>Uploaded</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.issueId}-${row.name}-${row.created}`}>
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
                    <div>{row.issueId}</div>
                    {row.staleDays > STALE_THRESHOLD_DAYS && (
                      <div className="ai-stale-badge">Stale · {row.staleDays}d</div>
                    )}
                  </td>
                  <td>{row.author}</td>
                  <td className="ai-num">{formatBytes(row.size)}</td>
                  <td className="ai-muted">{formatDate(row.created)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

export const App = memo(AppComponent);
