// Pure, side-effect-free logic used by the widget UI, deliberately kept out
// of app.tsx: that file calls `await YTApp.register()` at module scope, so
// it can only ever be imported from inside the actual YouTrack widget
// iframe runtime, never in a plain Node test. Everything here has no such
// dependency and is exercised directly in test/frontend/logic.test.ts.
//
// Types below are declared locally (structurally identical to app.tsx's
// API-derived types) rather than imported from app.tsx, for the same
// reason — importing anything from app.tsx would pull in the YTApp call.
// TypeScript's structural typing means app.tsx's richer, API-derived types
// are still assignable into these without any casting at the call sites.

export type AttachmentRow = {
  issueId: string;
  issueUrl: string;
  issueSummary: string;
  issueUpdated: number;
  name: string;
  category: string;
  size: number;
  mimeType: string;
  author: string;
  created: number;
};

export type CategoryTotal = {
  category: string;
  count: number;
  totalSize: number;
};

export type SortKey = 'size' | 'staleness' | 'date';
export type ModeOverride = 'auto' | 'live' | 'cached';

export type DisplayData = {
  totalSize: number;
  totalCount: number;
  issueCount: number;
  categories: CategoryTotal[];
  attachments: AttachmentRow[];
};

type CacheLike = {
  totalSize: number;
  totalCount: number;
  issueCount: number;
  categories: CategoryTotal[];
  topHeaviest: AttachmentRow[];
  topStalest: AttachmentRow[];
} | null;

type SummaryLike = DisplayData | null;

const BYTES_PER_UNIT = 1024;
const ISO_DATE_PREFIX_LENGTH = 10;
const MS_PER_MINUTE = 60000;
const MINUTES_PER_HOUR = 60;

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

export function formatBytes(bytes: number): string {
  if (bytes === 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(BYTES_PER_UNIT)), units.length - 1);
  const value = bytes / Math.pow(BYTES_PER_UNIT, exponent);
  return `${exponent === 0 ? value : value.toFixed(1)} ${units[exponent]}`;
}

export function formatDate(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, ISO_DATE_PREFIX_LENGTH);
}

export function formatRelativeTime(timestamp: number, now: number = Date.now()): string {
  const minutesAgo = Math.floor((now - timestamp) / MS_PER_MINUTE);
  if (minutesAgo < 1) {
    return 'just now';
  }
  if (minutesAgo < MINUTES_PER_HOUR) {
    return `${minutesAgo}m ago`;
  }
  const hoursAgo = Math.floor(minutesAgo / MINUTES_PER_HOUR);
  return `${hoursAgo}h ago`;
}

export function categoryVar(category: string): string {
  return `var(${CATEGORY_VAR[category] ?? '--cat-other'})`;
}

export function dedupeRows(rows: AttachmentRow[]): AttachmentRow[] {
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

export function rowKey(row: AttachmentRow): string {
  return `${row.issueId}|${row.name}|${row.created}`;
}

export function sortRows(list: Array<AttachmentRow & {staleDays: number}>, sortKey: SortKey): void {
  if (sortKey === 'size') {
    list.sort((a, b) => b.size - a.size);
  } else if (sortKey === 'date') {
    list.sort((a, b) => b.created - a.created);
  } else {
    list.sort((a, b) => (b.size * b.staleDays) - (a.size * a.staleDays));
  }
}

export function filterRows(
  attachments: AttachmentRow[], search: string, categoryFilter: string | null,
): AttachmentRow[] {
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

export function resolveEffectiveMode(
  modeOverride: ModeOverride, canUseCached: boolean, autoWantsCached: boolean,
): 'live' | 'cached' {
  if (modeOverride === 'cached' && canUseCached) {
    return 'cached';
  }
  if (modeOverride === 'live') {
    return 'live';
  }
  // `canUseCached` is checked again here, even though the only current
  // caller (AppComponent) already only ever sets `autoWantsCached` true
  // when `canUseCached` is true — this function shouldn't rely on a
  // precondition upheld elsewhere. Caught by test/frontend/logic.test.ts
  // exercising a combination the real UI can't currently produce.
  return canUseCached && autoWantsCached ? 'cached' : 'live';
}

export function computeDisplay(
  effectiveMode: 'live' | 'cached', cache: CacheLike, data: SummaryLike,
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
