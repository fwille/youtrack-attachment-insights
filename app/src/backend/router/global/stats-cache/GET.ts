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
  // The scheduled refresh job runs as YouTrack's system workflow user, which
  // has unrestricted permissions (see docs on Issue.onSchedule) — so the
  // shared cache it produces can contain data beyond what any given viewer
  // is allowed to see. Restricting reads to admins (who already have
  // instance-wide visibility) is what keeps that gap from leaking data.
  const isAdmin = (ctx.currentUser as unknown as {hasPermission: (key: string) => boolean})
    .hasPermission('ADMIN_READ_APP');
  const raw = isAdmin ? ctx.globalStorage.extensionProperties.statsCache : undefined;

  const empty: StatsCache = {
    computedAt: 0, totalSize: 0, totalCount: 0, issueCount: 0,
    categories: [], topHeaviest: [], topStalest: [], history: [], duplicates: [],
  };

  if (!raw) {
    ctx.response.json(empty);
    return;
  }

  try {
    ctx.response.json(JSON.parse(raw) as StatsCache);
  } catch {
    // Malformed cache blob — fail back to the same "nothing to show yet"
    // shape rather than a 500, consistent with the !raw branch above.
    ctx.response.json(empty);
  }
}

export type Handle = typeof handle;
