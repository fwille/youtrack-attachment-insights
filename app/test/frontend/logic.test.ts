import {describe, expect, it} from 'vitest';
import {
  categoryVar, computeDisplay, dedupeRows, filterRows, formatBytes, formatDate,
  formatRelativeTime, resolveEffectiveMode, rowKey, sortRows,
  type AttachmentRow,
} from '@/widgets/attachment-insights/logic';

function row(overrides: Partial<AttachmentRow> = {}): AttachmentRow {
  return {
    issueId: 'DEMO-1',
    issueUrl: 'https://example.com/issue/DEMO-1',
    issueSummary: 'Test issue',
    issueUpdated: 0,
    name: 'file.png',
    category: 'images',
    size: 1024,
    mimeType: 'image/png',
    author: 'admin',
    created: 0,
    ...overrides,
  };
}

describe('formatBytes', () => {
  it('formats zero bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
  });

  it('does not add a decimal point for whole bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
  });

  it('formats KB/MB/GB with one decimal place', () => {
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
  });

  it('clamps to the largest unit (TB) instead of overflowing', () => {
    expect(formatBytes(1024 ** 5)).toBe('1024.0 TB');
  });
});

describe('formatDate', () => {
  it('formats a timestamp as an ISO date (YYYY-MM-DD)', () => {
    expect(formatDate(Date.UTC(2026, 0, 15))).toBe('2026-01-15');
  });
});

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);

  it('reports "just now" for under a minute', () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe('just now');
  });

  it('reports minutes for under an hour', () => {
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe('5m ago');
  });

  it('reports hours past an hour', () => {
    expect(formatRelativeTime(now - 3 * 60 * 60_000, now)).toBe('3h ago');
  });
});

describe('categoryVar', () => {
  it('maps a known category to its CSS variable', () => {
    expect(categoryVar('images')).toBe('var(--cat-images)');
  });

  it('falls back to "other" for an unknown category', () => {
    expect(categoryVar('made-up-category')).toBe('var(--cat-other)');
  });
});

describe('dedupeRows', () => {
  it('keeps only the first occurrence of each issueId|name|created key', () => {
    const a = row({issueId: 'DEMO-1', name: 'a.png', created: 1});
    const dup = row({issueId: 'DEMO-1', name: 'a.png', created: 1, size: 999});
    const b = row({issueId: 'DEMO-2', name: 'b.png', created: 2});
    expect(dedupeRows([a, dup, b])).toEqual([a, b]);
  });
});

describe('rowKey', () => {
  it('combines issueId, name, and created into a stable key', () => {
    expect(rowKey(row({issueId: 'DEMO-1', name: 'a.png', created: 42}))).toBe('DEMO-1|a.png|42');
  });
});

describe('sortRows', () => {
  const withStale = (r: AttachmentRow, staleDays: number) => ({...r, staleDays});

  it('sorts by size descending for "size"', () => {
    const list = [withStale(row({size: 10}), 0), withStale(row({size: 30}), 0), withStale(row({size: 20}), 0)];
    sortRows(list, 'size');
    expect(list.map((r) => r.size)).toEqual([30, 20, 10]);
  });

  it('sorts by created descending for "date"', () => {
    const list = [withStale(row({created: 1}), 0), withStale(row({created: 3}), 0), withStale(row({created: 2}), 0)];
    sortRows(list, 'date');
    expect(list.map((r) => r.created)).toEqual([3, 2, 1]);
  });

  it('sorts by size × staleDays descending for "staleness"', () => {
    const smallOld = withStale(row({size: 10}), 100);
    const bigNew = withStale(row({size: 100}), 1);
    const list = [bigNew, smallOld];
    sortRows(list, 'staleness');
    // smallOld: 10*100=1000, bigNew: 100*1=100 — smallOld should sort first.
    expect(list).toEqual([smallOld, bigNew]);
  });
});

describe('filterRows', () => {
  const rows = [
    row({name: 'invoice.pdf', issueId: 'DEMO-1', author: 'alice', category: 'documents'}),
    row({name: 'screenshot.png', issueId: 'DEMO-2', author: 'bob', category: 'images'}),
  ];

  it('matches by filename (case-insensitive)', () => {
    expect(filterRows(rows, 'INVOICE', null)).toEqual([rows[0]]);
  });

  it('matches by issue id', () => {
    expect(filterRows(rows, 'demo-2', null)).toEqual([rows[1]]);
  });

  it('matches by uploader', () => {
    expect(filterRows(rows, 'alice', null)).toEqual([rows[0]]);
  });

  it('filters by category', () => {
    expect(filterRows(rows, '', 'images')).toEqual([rows[1]]);
  });

  it('combines search and category filter', () => {
    expect(filterRows(rows, 'screenshot', 'documents')).toEqual([]);
  });

  it('returns everything when search is blank and no category filter', () => {
    expect(filterRows(rows, '  ', null)).toEqual(rows);
  });
});

describe('resolveEffectiveMode', () => {
  it('honors an explicit "cached" override when cached mode is available', () => {
    expect(resolveEffectiveMode('cached', true, false)).toBe('cached');
  });

  it('falls back to live if "cached" is requested but unavailable', () => {
    expect(resolveEffectiveMode('cached', false, true)).toBe('live');
  });

  it('honors an explicit "live" override even when auto-cached would apply', () => {
    expect(resolveEffectiveMode('live', true, true)).toBe('live');
  });

  it('auto-selects cached when nothing is overridden and the threshold is exceeded', () => {
    expect(resolveEffectiveMode('auto', true, true)).toBe('cached');
  });

  it('auto-selects live when nothing is overridden and under threshold', () => {
    expect(resolveEffectiveMode('auto', true, false)).toBe('live');
  });
});

describe('computeDisplay', () => {
  const cache = {
    totalSize: 100, totalCount: 2, issueCount: 1,
    categories: [{category: 'images', count: 2, totalSize: 100}],
    topHeaviest: [row({name: 'a.png'})],
    topStalest: [row({name: 'a.png'}), row({name: 'b.png', issueId: 'DEMO-2'})],
  };
  const data = {
    totalSize: 50, totalCount: 1, issueCount: 1,
    categories: [{category: 'documents', count: 1, totalSize: 50}],
    attachments: [row({name: 'c.pdf', category: 'documents'})],
  };

  it('returns live data as-is when effectiveMode is "live"', () => {
    expect(computeDisplay('live', cache, data)).toBe(data);
  });

  it('returns null when effectiveMode is "live" and there is no data yet', () => {
    expect(computeDisplay('live', cache, null)).toBeNull();
  });

  it('builds display data from the cache, de-duplicating heaviest/stalest overlap', () => {
    const result = computeDisplay('cached', cache, data);
    expect(result?.totalSize).toBe(100);
    expect(result?.attachments).toHaveLength(2); // a.png appears in both lists, counted once
  });

  it('falls back to live data if effectiveMode is "cached" but there is no cache', () => {
    expect(computeDisplay('cached', null, data)).toBe(data);
  });
});
