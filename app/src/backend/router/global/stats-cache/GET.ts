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
export type HistoryPoint = {
  date: string;
  totalSize: number;
  totalCount: number;
};

/**
 * @zod-to-schema
 */
export type DuplicateGroup = {
  size: number;
  count: number;
  wastedBytes: number;
  attachments: AttachmentRow[];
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
  duplicates: DuplicateGroup[];
};

export default function handle(ctx: CtxGet<StatsCache, Record<string, never>, "global">): void {
  const raw = ctx.globalStorage.extensionProperties.statsCache;

  if (!raw) {
    ctx.response.json({
      computedAt: 0, totalSize: 0, totalCount: 0, issueCount: 0,
      categories: [], topHeaviest: [], topStalest: [], history: [], duplicates: [],
    });
    return;
  }

  ctx.response.json(JSON.parse(raw) as StatsCache);
}

export type Handle = typeof handle;
