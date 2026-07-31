import { Issue, IssueAttachment } from '@jetbrains/youtrack-scripting-api/entities';
import { search } from '@jetbrains/youtrack-scripting-api/search';
import { requirements } from '../requirements';

// Same constraint as the HTTP handlers: this bundle (dist/refresh-attachment-cache.js,
// via youtrackBackendBundles) drops top-level `const` data, so everything
// stays function-local. Categorization logic is duplicated from
// global/refresh-cache/POST.ts rather than shared across files — see the
// design doc for why a cross-file import doesn't survive this bundler.
type AttachmentCategory =
  | 'images' | 'documents' | 'archives' | 'video' | 'audio' | 'spreadsheets' | 'code' | 'other';

// Exported so test/backend/*.test.ts can exercise the real implementation
// and cross-check it against the other duplicated copies of this logic —
// see the comment at the top of attachments-summary/GET.ts for why this is
// duplicated instead of shared via import.
export function categorize(extension: string | undefined, mimeType: string | undefined): AttachmentCategory {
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

export function allCategories(): AttachmentCategory[] {
  return ['images', 'documents', 'archives', 'video', 'audio', 'spreadsheets', 'code', 'other'];
}

type AttachmentRow = {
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

type HistoryPoint = {
  date: string;
  totalSize: number;
  totalCount: number;
};

export function upsertHistory(existing: HistoryPoint[], entry: HistoryPoint): HistoryPoint[] {
  const isoDateLength = 10;
  const retentionDays = 90;
  const msPerDay = 86400000;
  const withoutToday = existing.filter((h) => h.date !== entry.date);
  const updated = [...withoutToday, entry].sort((a, b) => a.date.localeCompare(b.date));
  const cutoffDate = new Date(Date.now() - retentionDays * msPerDay).toISOString().slice(0, isoDateLength);
  return updated.filter((h) => h.date >= cutoffDate);
}

type DuplicateGroup = {
  size: number;
  count: number;
  wastedBytes: number;
  attachments: AttachmentRow[];
};

function findDuplicateGroups(candidates: Array<{ ref: IssueAttachment; row: AttachmentRow }>): DuplicateGroup[] {
  const duplicateGroupLimit = 20;

  const bySize = new Map<number, Array<{ ref: IssueAttachment; row: AttachmentRow }>>();
  candidates.forEach((c) => {
    const list = bySize.get(c.row.size) ?? [];
    list.push(c);
    bySize.set(c.row.size, list);
  });

  const groups: DuplicateGroup[] = [];
  bySize.forEach((sizeGroup, size) => {
    if (sizeGroup.length < 2) {
      return;
    }
    const byContent = new Map<string, AttachmentRow[]>();
    sizeGroup.forEach((c) => {
      const content = c.ref.base64Content;
      const list = byContent.get(content) ?? [];
      list.push(c.row);
      byContent.set(content, list);
    });
    byContent.forEach((rows) => {
      if (rows.length < 2) {
        return;
      }
      groups.push({ size, count: rows.length, wastedBytes: size * (rows.length - 1), attachments: rows });
    });
  });

  return groups
    .sort((a, b) => b.wastedBytes - a.wastedBytes)
    .slice(0, duplicateGroupLimit);
}

// ctx.globalStorage exists at runtime (confirmed empirically) but isn't in the
// workflow-rule ActionContext type; only the HTTP-handler Ctx type documents it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function computeAndStoreCache(ctx: any): void {
  const staleAfterMinutes = 55;
  const secondsPerMinute = 60;
  const msPerSecond = 1000;
  const staleAfterMs = staleAfterMinutes * secondsPerMinute * msPerSecond;
  const now = Date.now();

  let existingHistory: HistoryPoint[] = [];
  const existingRaw = ctx.globalStorage.extensionProperties.statsCache as string | undefined;
  if (existingRaw) {
    try {
      const existing = JSON.parse(existingRaw) as { computedAt?: number; history?: HistoryPoint[] };
      existingHistory = existing.history ?? [];
      if (existing.computedAt && now - existing.computedAt < staleAfterMs) {
        return;
      }
    } catch {
      // Malformed cache — fall through and recompute.
    }
  }

  const topLimit = 50;
  const issues = search(null, '', ctx.currentUser);

  const totals = new Map<AttachmentCategory, { count: number; totalSize: number }>();
  const allRows: Array<AttachmentRow & { staleDays: number }> = [];
  const duplicateCandidates: Array<{ ref: IssueAttachment; row: AttachmentRow }> = [];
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
      const staleDays = Math.max(0, Math.floor((now - issue.updated) / msPerDay));

      const row: AttachmentRow = {
        issueId: issue.id,
        issueUrl: issue.url,
        issueSummary: issue.summary,
        issueUpdated: issue.updated,
        name: attachment.name,
        category,
        size: attachment.size,
        mimeType: attachment.mimeType,
        author: attachment.author?.fullName || attachment.author?.login || 'Unknown',
        created: attachment.created,
      };

      allRows.push({ ...row, staleDays });

      if (attachment.size > 0) {
        duplicateCandidates.push({ ref: attachment, row });
      }
    });
  });

  const duplicates = findDuplicateGroups(duplicateCandidates);

  const categories = allCategories().map((category) => {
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
  const today = new Date(now).toISOString().slice(0, isoDateLength);
  const history = upsertHistory(existingHistory, { date: today, totalSize, totalCount });

  ctx.globalStorage.extensionProperties.statsCache = JSON.stringify({
    computedAt: now, totalSize, totalCount, issueCount, categories, topHeaviest, topStalest, history, duplicates,
  });

  console.log(`[refresh-attachment-cache] recomputed: ${totalCount} attachments, ${issueCount} issues, ${totalSize} bytes`);
}

export const rule = Issue.onSchedule({
  title: 'Refresh attachment stats cache',
  search: '',
  cron: '0 0 * * * ?',
  action(ctx) {
    computeAndStoreCache(ctx);
  },
  requirements,
});
