import {describe, expect, it} from 'vitest';
import * as refreshCache from '@/backend/router/global/refresh-cache/POST';
import * as scheduledRefresh from '@/backend/workflows/refresh-attachment-cache';

// upsertHistory() is duplicated across these two files for the same reason
// as categorize() (see categorize.test.ts) — tested the same way: real
// implementations, cross-checked against each other.
const implementations = {
  'refresh-cache/POST.ts': refreshCache,
  'refresh-attachment-cache.ts (workflow)': scheduledRefresh,
};

const MS_PER_DAY = 86400000;
const isoDate = (msAgo: number) => new Date(Date.now() - msAgo).toISOString().slice(0, 10);
const today = isoDate(0);
const yesterday = isoDate(MS_PER_DAY);
const wayInThePast = '1970-01-02'; // always > 90 days old, whenever this test runs

describe.each(Object.entries(implementations))('upsertHistory() in %s', (_label, impl) => {
  it('appends a new date to an empty history', () => {
    const result = impl.upsertHistory([], {date: today, totalSize: 100, totalCount: 1});
    expect(result).toEqual([{date: today, totalSize: 100, totalCount: 1}]);
  });

  it('replaces an existing entry for the same date rather than appending a duplicate', () => {
    const existing = [{date: today, totalSize: 100, totalCount: 1}];
    const result = impl.upsertHistory(existing, {date: today, totalSize: 200, totalCount: 2});
    expect(result).toEqual([{date: today, totalSize: 200, totalCount: 2}]);
  });

  it('keeps entries for other dates untouched', () => {
    const existing = [{date: yesterday, totalSize: 50, totalCount: 1}];
    const result = impl.upsertHistory(existing, {date: today, totalSize: 100, totalCount: 2});
    expect(result).toEqual([
      {date: yesterday, totalSize: 50, totalCount: 1},
      {date: today, totalSize: 100, totalCount: 2},
    ]);
  });

  it('sorts by date ascending regardless of insertion order', () => {
    const existing = [{date: today, totalSize: 100, totalCount: 1}];
    const result = impl.upsertHistory(existing, {date: yesterday, totalSize: 50, totalCount: 1});
    expect(result.map((h) => h.date)).toEqual([yesterday, today]);
  });

  it('prunes entries older than the 90-day retention window', () => {
    const existing = [{date: wayInThePast, totalSize: 1, totalCount: 1}];
    const result = impl.upsertHistory(existing, {date: today, totalSize: 100, totalCount: 1});
    expect(result).toEqual([{date: today, totalSize: 100, totalCount: 1}]);
  });
});

describe('cross-file consistency', () => {
  it('both copies produce identical output for the same inputs', () => {
    const existing = [
      {date: wayInThePast, totalSize: 1, totalCount: 1},
      {date: yesterday, totalSize: 50, totalCount: 2},
    ];
    const entry = {date: today, totalSize: 100, totalCount: 3};
    expect(refreshCache.upsertHistory(existing, entry))
      .toEqual(scheduledRefresh.upsertHistory(existing, entry));
  });
});
