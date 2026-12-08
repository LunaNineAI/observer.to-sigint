import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { VIEWER_POSTS, viewerMayWrite } from './viewerPolicy.js'

// Sign-in, the caller's own account, and pages handled before the viewer gate.
const OWN_ACCOUNT_POSTS = [
  '/api/analytics/redeem',
  '/api/auth/request',
  '/api/auth/totp',
  '/api/auth/totp/confirm',
  '/api/auth/totp/setup',
  '/api/auth/verify',
  '/api/billing/addons',
  '/api/billing/checkout',
  '/api/billing/portal',
  '/api/billing/webhook',
  '/api/legal/accept',
  '/api/profile',
  '/api/sessions/end',
  '/api/sessions/pause',
  '/api/sessions/ping',
]

// Workspace writes a viewer must never reach. The API refuses these by
// default, so this list is the record of what was decided, not the guard.
const REFUSED_POSTS = [
  '/api/advertisers/delete',
  '/api/anchor',
  '/api/ask',
  '/api/destinations',
  '/api/destinations/delete',
  '/api/dispositions',
  '/api/dispositions/clear',
  '/api/drives/delete',
  '/api/intrusion',
  '/api/intrusion/decoys',
  '/api/labels',
  '/api/lan',
  '/api/occupancy',
  '/api/occupancy/rooms',
  '/api/occupancy/rooms/delete',
  '/api/occupancy/settings',
  '/api/orgs/client',
  '/api/orgs/invite',
  '/api/orgs/invites/cancel',
  '/api/orgs/remove',
  '/api/owned',
  '/api/place',
  '/api/postal',
  '/api/radios/delete',
  '/api/retention',
  '/api/review',
  '/api/scans',
  '/api/scans/batch',
  '/api/sites',
  '/api/sites/delete',
  '/api/sites/update',
  '/api/tokens',
  '/api/tokens/revoke',
]

function postPaths(file: URL): { path: string; at: number }[] {
  const lines = readFileSync(file, 'utf8').split('\n')
  const found: { path: string; at: number }[] = []
  lines.forEach((line, index) => {
    if (!line.includes("req.method === 'POST'")) return
    const window = lines.slice(index, index + 3).join(' ')
    const match = /url\.pathname === '([^']+)'/.exec(window)
    if (match) found.push({ path: match[1], at: index })
  })
  return found
}

const indexFile = new URL('./index.ts', import.meta.url)
const routes = postPaths(indexFile)
const lines = readFileSync(indexFile, 'utf8').split('\n')
assert.ok(routes.length > 30, 'every write route in the API was found')

const gate = lines.findIndex((line) => line.includes('!viewerMayWrite(url.pathname)'))
assert.ok(gate > 0, 'the viewer gate is in the API')

// A route in front of the gate answers for the sign-in flow or the caller's own
// account. A route behind it is either opened to a viewer on purpose or it is
// refused; a route that is in neither list fails this check, so a new write
// cannot slip past the gate unnoticed.
for (const route of routes) {
  if (route.at < gate) {
    assert.ok(
      OWN_ACCOUNT_POSTS.includes(route.path) || VIEWER_POSTS.includes(route.path),
      `${route.path} runs before the viewer gate: add it to OWN_ACCOUNT_POSTS`,
    )
    continue
  }
  assert.ok(
    VIEWER_POSTS.includes(route.path) || REFUSED_POSTS.includes(route.path),
    `${route.path} runs behind the viewer gate: add it to VIEWER_POSTS if a viewer may call it, otherwise to REFUSED_POSTS`,
  )
}

// Nothing in the camera router is a viewer's write.
const cameraRoutes = postPaths(new URL('./cameraRoutes.ts', import.meta.url))
assert.ok(cameraRoutes.length > 5, 'the camera routes were found')
for (const route of cameraRoutes) {
  assert.equal(viewerMayWrite(route.path), false, `${route.path} stays closed to a viewer`)
}

// The lists describe routes that still exist, and each route is claimed once.
const known = new Set([...OWN_ACCOUNT_POSTS, ...VIEWER_POSTS, ...REFUSED_POSTS])
assert.equal(known.size, OWN_ACCOUNT_POSTS.length + VIEWER_POSTS.length + REFUSED_POSTS.length, 'a route is claimed twice')
for (const path of OWN_ACCOUNT_POSTS) assert.ok(routes.some((route) => route.path === path), `${path} is not in the API`)
for (const path of VIEWER_POSTS) assert.ok(routes.some((route) => route.path === path), `${path} is not in the API`)
for (const path of REFUSED_POSTS) assert.ok(routes.some((route) => route.path === path), `${path} is not in the API`)
assert.equal(new Set(VIEWER_POSTS).size, VIEWER_POSTS.length, 'VIEWER_POSTS has no duplicates')

// The writes the audit reached with a viewer session: findings, alerts, spend,
// and workspace data.
for (const path of ['/api/ask', '/api/intrusion', '/api/intrusion/decoys', '/api/owned', '/api/scans', '/api/sites', '/api/destinations', '/api/cameras/clip', '/api/cameras/plate']) {
  assert.equal(viewerMayWrite(path), false, `${path} stays closed to a viewer`)
}

console.log('viewer policy checks passed')
