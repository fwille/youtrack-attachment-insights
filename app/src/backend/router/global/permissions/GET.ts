/**
 * @zod-to-schema
 */
export type Permissions = {
  isAdmin: boolean;
};

export default function handle(ctx: CtxGet<Permissions, Record<string, never>, "global">): void {
  // Shared source of truth for admin-gated frontend UI (cached mode's own
  // gate is implicit — see stats-cache/GET.ts — but bulk delete has no
  // other signal to key off, since its actual delete calls go straight to
  // YouTrack's REST API rather than through this app's backend).
  const isAdmin = (ctx.currentUser as unknown as {hasPermission: (key: string) => boolean})
    .hasPermission('ADMIN_READ_APP');
  ctx.response.json({isAdmin});
}

export type Handle = typeof handle;
