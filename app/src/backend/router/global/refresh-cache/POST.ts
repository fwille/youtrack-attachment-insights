import { Issue } from '@jetbrains/youtrack-scripting-api/entities';
import { search } from '@jetbrains/youtrack-scripting-api/search';

// Same constraint as attachments-summary/GET.ts: the backend router-bundling
// plugin drops top-level `const` data, so all lookup tables here are
// function-local, never module-scope.
type AttachmentCategory =
  | 'images' | 'documents' | 'archives' | 'video' | 'audio' | 'spreadsheets' | 'code' | 'other';

function categorize(extension: string | undefined, mimeType: string | undefined): AttachmentCategory {
  const extensionMap: Record<string, AttachmentCategory> = {
    png: 'images', jpg: 'images', jpeg: 'images', gif: 'images', bmp: 'images',
    svg: 'images', webp: 'images', ico: 'images', tiff: 'images', tif: 'images', heic: 'images',

    pdf: 'documents', doc: 'documents', docx: 'documents', txt: 'documents',
    rtf: 'documents', odt: 'documents', md: 'documents', pages: 'documents',

    zip: 'archives', tar: 'archives', gz: 'archives', tgz: 'archives',
    rar: 'archives', '7z': 'archives', bz2: 'archives', xz: 'archives',

    mp4: 'video', mov: 'video', avi: 'video', mkv: 'video', webm: 'video',
    wmv: 'video', flv: 'video', m4v: 'video',

    mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
    aac: 'audio', wma: 'audio',

    xls: 'spreadsheets', xlsx: 'spreadsheets', csv: 'spreadsheets',
    ods: 'spreadsheets', numbers: 'spreadsheets',

    js: 'code', ts: 'code', tsx: 'code', jsx: 'code', json: 'code',
    java: 'code', py: 'code', rb: 'code', go: 'code', rs: 'code',
    c: 'code', cpp: 'code', h: 'code', hpp: 'code', cs: 'code', php: 'code',
    html: 'code', css: 'code', scss: 'code', xml: 'code', yml: 'code',
    yaml: 'code', sh: 'code', sql: 'code', log: 'code',
  };

  const mimePrefixMap: Array<[string, AttachmentCategory]> = [
    ['image/', 'images'],
    ['video/', 'video'],
    ['audio/', 'audio'],
    ['text/', 'documents'],
  ];

  const ext = (extension ?? '').replace(/^\./, '').toLowerCase();
  if (ext && extensionMap[ext]) {
    return extensionMap[ext];
  }

  const mime = (mimeType ?? '').toLowerCase();
  for (const [prefix, category] of mimePrefixMap) {
    if (mime.startsWith(prefix)) {
      return category;
    }
  }

  return 'other';
}

function allCategories(): AttachmentCategory[] {
  return ['images', 'documents', 'archives', 'video', 'audio', 'spreadsheets', 'code', 'other'];
}

/**
 * @zod-to-schema
 */
export type CategoryTotal = {
  category: string;
  count: number;
  totalSize: number;
};

/**
 * @zod-to-schema
 */
export type AttachmentRow = {
  issueId: string;
  issueSummary: string;
  issueUpdated: number;
  name: string;
  category: string;
  size: number;
  mimeType: string;
  author: string;
  created: number;
};

/**
 * @zod-to-schema
 */
export type HistoryPoint = {
  date: string;
  totalSize: number;
  totalCount: number;
};

/**
 * @zod-to-schema
 */
export type StatsCache = {
  computedAt: number;
  totalSize: number;
  totalCount: number;
  issueCount: number;
  categories: CategoryTotal[];
  topHeaviest: AttachmentRow[];
  topStalest: AttachmentRow[];
  history: HistoryPoint[];
};

function upsertHistory(existing: HistoryPoint[], entry: HistoryPoint): HistoryPoint[] {
  const isoDateLength = 10;
  const retentionDays = 90;
  const msPerDay = 86400000;
  const withoutToday = existing.filter((h) => h.date !== entry.date);
  const updated = [...withoutToday, entry].sort((a, b) => a.date.localeCompare(b.date));
  const cutoffDate = new Date(Date.now() - retentionDays * msPerDay).toISOString().slice(0, isoDateLength);
  return updated.filter((h) => h.date >= cutoffDate);
}

export default function handle(ctx: CtxPost<Record<string, never>, StatsCache, never, "global">): void {
  const topLimit = 50;
  const computedAt = Date.now();

  let existingHistory: HistoryPoint[] = [];
  const existingRaw = ctx.globalStorage.extensionProperties.statsCache as string | undefined;
  if (existingRaw) {
    try {
      const existing = JSON.parse(existingRaw) as { history?: HistoryPoint[] };
      existingHistory = existing.history ?? [];
    } catch {
      existingHistory = [];
    }
  }

  const issues = search(null, '', ctx.currentUser);

  const totals = new Map<AttachmentCategory, { count: number; totalSize: number }>();
  const allRows: Array<AttachmentRow & { staleDays: number }> = [];
  let totalSize = 0;
  let totalCount = 0;
  let issueCount = 0;

  issues.forEach((issue: Issue) => {
    if (issue.attachments.isEmpty()) {
      return;
    }
    issueCount += 1;
    issue.attachments.forEach((attachment) => {
      const category = categorize(attachment.extension, attachment.mimeType);
      const bucket = totals.get(category) ?? { count: 0, totalSize: 0 };
      bucket.count += 1;
      bucket.totalSize += attachment.size;
      totals.set(category, bucket);
      totalCount += 1;
      totalSize += attachment.size;

      const msPerDay = 86400000;
      const staleDays = Math.max(0, Math.floor((computedAt - issue.updated) / msPerDay));

      allRows.push({
        issueId: issue.id,
        issueSummary: issue.summary,
        issueUpdated: issue.updated,
        name: attachment.name,
        category,
        size: attachment.size,
        mimeType: attachment.mimeType,
        author: attachment.author?.fullName || attachment.author?.login || 'Unknown',
        created: attachment.created,
        staleDays,
      });
    });
  });

  const categories: CategoryTotal[] = allCategories().map((category) => {
    const bucket = totals.get(category) ?? { count: 0, totalSize: 0 };
    return { category, count: bucket.count, totalSize: bucket.totalSize };
  });

  const topHeaviest = [...allRows]
    .sort((a, b) => b.size - a.size)
    .slice(0, topLimit)
    .map(({ staleDays: _staleDays, ...row }) => row);

  const topStalest = [...allRows]
    .sort((a, b) => (b.size * b.staleDays) - (a.size * a.staleDays))
    .slice(0, topLimit)
    .map(({ staleDays: _staleDays, ...row }) => row);

  const isoDateLength = 10;
  const today = new Date(computedAt).toISOString().slice(0, isoDateLength);
  const history = upsertHistory(existingHistory, { date: today, totalSize, totalCount });

  const cache: StatsCache = {
    computedAt, totalSize, totalCount, issueCount, categories, topHeaviest, topStalest, history,
  };

  ctx.globalStorage.extensionProperties.statsCache = JSON.stringify(cache);
  ctx.response.json(cache);
}

export type Handle = typeof handle;
