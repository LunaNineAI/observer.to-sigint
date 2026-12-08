/**
 * A viewer reads a workspace and writes nothing into it.
 *
 * The routes a viewer may still POST to only touch the viewer's own account:
 * accepting the invite that made them a viewer, closing or revoking their own
 * sessions, replacing their own authenticator backup codes, choosing units,
 * and naming the device they are on. Everything else is refused, so a write
 * route added later is closed to a viewer until it is named here on purpose.
 */
export const VIEWER_POSTS: readonly string[] = [
  '/api/account/backup-codes',
  '/api/device',
  '/api/orgs/accept',
  '/api/sessions/revoke',
  '/api/sessions/revoke-all',
  '/api/units',
]

export function viewerMayWrite(pathname: string): boolean {
  return VIEWER_POSTS.includes(pathname)
}
