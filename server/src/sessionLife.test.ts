import assert from 'node:assert/strict'
import { DEVICE_SESSION_STALE_MS, SESSION_PAUSE_GRACE_MS, SESSION_STALE_MS, deviceAddressRefresh, deviceFreshSql, deviceSession, sessionIsLive } from './sessionLife.js'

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
  lastSeenAt: new Date(now - DEVICE_SESSION_STALE_MS),
  pausedAt: new Date(now - 86_400_000),
}
assert.equal(sessionIsLive({ ...quietDevice, client: 'mac' }, now), true)
assert.equal(sessionIsLive({ ...quietDevice, client: 'android' }, now), true)
assert.equal(sessionIsLive({ ...quietDevice, client: 'linux' }, now), true)
assert.equal(deviceSession('linux'), true)
assert.equal(deviceFreshSql('client', 'last_seen_at').includes(`'linux'`), true)
assert.equal(sessionIsLive({ ...quietDevice, client: 'mac', lastSeenAt: new Date(now - DEVICE_SESSION_STALE_MS - 1) }, now), false)
assert.equal(sessionIsLive({ ...quietDevice, client: 'web' }, now), false)
assert.equal(sessionIsLive({ ...quietDevice, client: 'mac', revokedAt: new Date(now) }, now), false)
assert.equal(deviceAddressRefresh('POST', '/api/scans'), true)
assert.equal(deviceAddressRefresh('POST', '/api/scans/batch'), true)
assert.equal(deviceAddressRefresh('POST', '/api/sessions/ping'), true)
assert.equal(deviceAddressRefresh('POST', '/api/cameras/clip'), true)
assert.equal(deviceAddressRefresh('POST', '/api/cameras/plate'), true)
assert.equal(deviceAddressRefresh('POST', '/api/cameras/visit'), true)
assert.equal(deviceAddressRefresh('GET', '/api/scans'), false)
assert.equal(deviceAddressRefresh('POST', '/api/cameras'), false)
assert.equal(deviceAddressRefresh('POST', '/api/me'), false)

console.log('session liveness checks passed')
