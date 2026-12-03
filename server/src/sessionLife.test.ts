import assert from 'node:assert/strict'
import { SESSION_PAUSE_GRACE_MS, SESSION_STALE_MS, sessionIsLive } from './sessionLife.js'

const now = 1_700_000_000_000
const seen = new Date(now - SESSION_STALE_MS)
assert.equal(sessionIsLive({ revokedAt: null, lastSeenAt: seen, pausedAt: null }, now), true)
assert.equal(sessionIsLive({ revokedAt: null, lastSeenAt: new Date(seen.getTime() - 1), pausedAt: null }, now), false)

const paused = new Date(now - SESSION_PAUSE_GRACE_MS)
assert.equal(sessionIsLive({ revokedAt: null, lastSeenAt: new Date(now), pausedAt: paused }, now), true)
assert.equal(sessionIsLive({ revokedAt: null, lastSeenAt: new Date(now), pausedAt: new Date(paused.getTime() - 1) }, now), false)
assert.equal(sessionIsLive({ revokedAt: new Date(now), lastSeenAt: new Date(now), pausedAt: null }, now), false)

const quietDevice = {
  revokedAt: null,
  lastSeenAt: new Date(seen.getTime() - 86_400_000),
  pausedAt: new Date(paused.getTime() - 86_400_000),
}
assert.equal(sessionIsLive({ ...quietDevice, client: 'mac' }, now), true)
assert.equal(sessionIsLive({ ...quietDevice, client: 'android' }, now), true)
assert.equal(sessionIsLive({ ...quietDevice, client: 'web' }, now), false)
assert.equal(sessionIsLive({ ...quietDevice, client: 'mac', revokedAt: new Date(now) }, now), false)

console.log('session liveness checks passed')
