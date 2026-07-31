import { Issue } from '@jetbrains/youtrack-scripting-api/entities';
import { search } from '@jetbrains/youtrack-scripting-api/search';

// Inlined rather than imported from src/common: the backend router-bundling
// plugin (youtrackRouter(), per-scope bundles like dist/global.js) does not
// do a normal bundle of this file — it only carries forward top-level
// `function` declarations into the built bundle. Top-level `const` data
// (lookup tables, arrays) is silently dropped, causing a ReferenceError at
// runtime even when everything lives in one file. Fix: keep all data as
// function-local consts, never module-scope, in backend router handlers.
type AttachmentCategory =
  | 'images' | 'documents' | 'archives' | 'video' | 'audio' | 'spreadsheets' | 'code' | 'other';

// Exported (in addition to being used locally) so test/backend/categorize.test.ts
// can exercise the real implementation directly — and, since this exact logic is
// duplicated across three files per the bundler constraint above, cross-check that
// all three copies still agree, catching future drift between them.
export function allCategories(): AttachmentCategory[] {
  return ['images', 'documents', 'archives', 'video', 'audio', 'spreadsheets', 'code', 'other'];
}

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

/**
 * @zod-to-schema
 */
export type AttachmentsSummaryReq = {
  /**
   * Project short name (e.g. "DEMO") to scope the scan to. Omit to scan all
   * projects. Deliberately NOT named `projectId` — the generated API client
   * (routeApiCall in @jetbrains/youtrack-apps-tools/dx/api) treats a
   * `projectId` key as a magic field that rewrites the request onto the
   * `admin/projects/{id}/extensionEndpoints/...` PROJECT-scoped URL
   * regardless of the handler's actual declared scope. This handler is
   * "global"-scoped, so that rewrite pointed at the wrong URL and broke
   * every request that included a project filter.
   */
  project?: string;
};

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

/**
 * @zod-to-schema
 */
export type AttachmentsSummaryRes = {
  totalSize: number;
  totalCount: number;
  issueCount: number;
  categories: CategoryTotal[];
  attachments: AttachmentRow[];
};

export default function handle(ctx: CtxGet<AttachmentsSummaryRes, AttachmentsSummaryReq, "global">): void {
  const project = ctx.request.getParameter('project');
  // YouTrack project short names are alphanumeric (no spaces, punctuation,
  // or query syntax), so this also acts as an allow-list: anything that
  // doesn't match can't be a real project and is dropped rather than
  // interpolated into a search query string. Without this, an arbitrary
  // `project` value would be spliced into YQL unescaped — not a permission
  // bypass (search() still scopes strictly to ctx.currentUser's own
  // visibility either way), but it would let a caller inject arbitrary
  // query fragments through what this endpoint documents as a plain
  // project filter. Kept function-local, not module-scope — see the
  // bundler-drops-top-level-const note at the top of this file.
  const projectShortNamePattern = /^[A-Za-z][A-Za-z0-9]{0,23}$/;
  const validProject = project && projectShortNamePattern.test(project) ? project : undefined;
  const query = validProject ? `project: ${validProject}` : '';

  const issues = search(null, query, ctx.currentUser);

  const totals = new Map<AttachmentCategory, { count: number; totalSize: number }>();
  const attachments: AttachmentRow[] = [];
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

      attachments.push({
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
      });
    });
  });

  const categories: CategoryTotal[] = allCategories().map((category) => {
    const bucket = totals.get(category) ?? { count: 0, totalSize: 0 };
    return { category, count: bucket.count, totalSize: bucket.totalSize };
  });

  ctx.response.json({ totalSize, totalCount, issueCount, categories, attachments });
}

export type Handle = typeof handle;
