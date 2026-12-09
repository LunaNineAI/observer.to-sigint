/**
 * A viewer reads a workspace and writes nothing into it.
 *
 * The routes a viewer may still POST to only touch that viewer's own account:
 * accepting an invite, choosing units, and naming the device they are on.
 * Everything else is refused, so a write route added later is closed to a
 * viewer until it is named here on purpose.
 */
export const VIEWER_POSTS: readonly string[] = [
  '/api/device',
  '/api/orgs/accept',
  '/api/units',
]

export function viewerMayWrite(pathname: string): boolean {
  return VIEWER_POSTS.includes(pathname)
}
