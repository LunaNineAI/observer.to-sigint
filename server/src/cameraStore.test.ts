import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assessClip } from '../../shared/cameras.js'
import { PRIVACY_VERSION, TOS_VERSION } from '../../shared/legal.js'
import { Store } from './store.js'

const root = fileURLToPath(new URL('../..', import.meta.url))
for (const line of readFileSync(resolve(root, '.env'), 'utf8').split('\n')) {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) continue
  const split = trimmed.indexOf('=')
  if (split < 0) continue
  process.env[trimmed.slice(0, split)] ??= trimmed.slice(split + 1)
}
for (const key of ['PGSSLROOTCERT', 'REDIS_CA']) {
  const value = process.env[key]
  if (value && !value.startsWith('/')) process.env[key] = resolve(root, value)
}

function box(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + payload.length)
  head.write(type, 4, 'ascii')
  return Buffer.concat([head, payload])
}

function silentClip(): Buffer {
  const hdlr = Buffer.alloc(12)
  hdlr.write('vide', 8, 'ascii')
  const mvhd = Buffer.alloc(20)
  mvhd.writeUInt32BE(1000, 12)
  mvhd.writeUInt32BE(5000, 16)
  const entry = Buffer.alloc(8)
  entry.writeUInt32BE(8)
  entry.write('avc1', 4, 'ascii')
  const stsd = box('stsd', Buffer.concat([Buffer.alloc(8), entry]))
  const trak = box('trak', box('mdia', Buffer.concat([box('hdlr', hdlr), box('minf', box('stbl', stsd))])))
  return Buffer.concat([box('ftyp', Buffer.from('isom')), box('moov', Buffer.concat([box('mvhd', mvhd), trak]))])
}

const store = await Store.connect()
await store.migrate()
const stamp = crypto.randomUUID()
const userA = await store.upsertUser(`camera-test-${stamp}-a@example.com`)
const userB = await store.upsertUser(`camera-test-${stamp}-b@example.com`)

try {
  assert.equal(await store.acceptLegal(userA.id, '1990-04-02', TOS_VERSION, PRIVACY_VERSION), 'ok')
  assert.equal(await store.acceptLegal(userB.id, '1988-08-08', TOS_VERSION, PRIVACY_VERSION), 'ok')
  const created = await store.createSite(userA.id, {
    name: 'Gate',
    boundary: { kind: 'radius', lat: 47.62, lon: -122.35, radiusM: 80 },
    claims: [],
  })
  assert.ok(created)
  const placed = await store.applySiteRegion(userA.id, created.id, 'US', 'CA')
  assert.equal(placed?.regionCode, 'CA')
  assert.equal(placed?.countryCode, 'US')
  const signed = await store.setRecordingSign(userA.id, created.id, true)
  assert.ok(signed?.recordingSignConfirmedAt)
  const camera = await store.createCamera(userA.id, created.id, 'Driveway', 'mac')
  assert.equal(camera.recordMode, 'auto')
  assert.equal((await store.cameras(userA.id, created.id))[0]?.recordMode, 'auto')
  const manual = await store.setRecordMode(userA.id, camera.id, 'manual')
  assert.equal(manual?.recordMode, 'manual')
  assert.equal((await store.cameras(userA.id, created.id))[0]?.recordMode, 'manual')
  assert.equal((await store.setRecordMode(userA.id, camera.id, 'auto'))?.recordMode, 'auto')
  const video = silentClip()
  assert.equal(assessClip(video, 5).ok, true)
  const clipId = crypto.randomUUID()
  await store.saveClip(userA.id, {
    id: clipId,
    siteId: created.id,
    cameraId: camera.id,
    observedAt: new Date().toISOString(),
    seconds: 5,
  }, video)
  const still = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])
  await store.saveStill(userA.id, camera.id, still)
  assert.ok(await store.clipBytes(userA.id, clipId))
  assert.equal(await store.clipBytes(userB.id, clipId), null)
  const extraId = crypto.randomUUID()
  await store.saveClip(userA.id, {
    id: extraId,
    siteId: created.id,
    cameraId: camera.id,
    observedAt: new Date().toISOString(),
    seconds: 5,
  }, video)
  assert.equal(await store.deleteClip(userB.id, extraId), 'missing')
  assert.ok(await store.clipBytes(userA.id, extraId))
  assert.equal(await store.deleteClip(userA.id, extraId), 'deleted')
  assert.equal(await store.clipBytes(userA.id, extraId), null)
  assert.ok(await store.clipBytes(userA.id, clipId))
  assert.deepEqual(await store.presentClipIds(userA.id, [clipId, extraId]), [clipId])
  assert.deepEqual(await store.presentClipIds(userB.id, [clipId]), [])
  assert.equal((await store.clips(userB.id, created.id)).length, 0)
  const plate = {
    id: crypto.randomUUID(),
    siteId: created.id,
    cameraId: camera.id,
    text: 'ABC1234',
    observedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  }
  await store.savePlate(userA.id, plate)
  assert.equal((await store.plates(userA.id, created.id, userA.id))[0]?.text, 'ABC1234')
  assert.equal((await store.plates(userB.id, created.id, userB.id)).length, 0)
  const visit = {
    id: crypto.randomUUID(),
    siteId: created.id,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    points: [{ cameraId: camera.id, at: new Date().toISOString() }],
  }
  await store.saveVisit(userA.id, visit)
  assert.equal((await store.visits(userB.id, created.id)).length, 0)
  await store.openHold(userA.id, ['video'])
  assert.equal(await store.deleteClip(userA.id, clipId), 'held')
  assert.ok(await store.clipBytes(userA.id, clipId))
  assert.ok(await store.stillBytes(userA.id, camera.id))
  assert.equal((await store.plates(userA.id, created.id, userA.id))[0]?.text, 'ABC1234')
  const held = await store.wipe(userA.id)
  assert.deepEqual(held, ['video'])
  assert.ok(await store.clipBytes(userA.id, clipId))
  assert.equal((await store.sites(userA.id)).length, 0)
  await store.closeHolds(userA.id)
  assert.deepEqual(await store.wipe(userA.id), [])
  assert.equal(await store.clipBytes(userA.id, clipId), null)
  await store.suspendAccount(userA.id, userB.id, 'suspected stalking off the site')
  assert.equal(await store.isSuspended(userA.id), true)
  assert.equal(await store.isSuspended(userB.id), false)
  console.log('camera store checks passed')
} finally {
  await store.closeHolds(userA.id)
  await store.closeHolds(userB.id)
  await store.deleteAccount(userA.id)
  await store.deleteAccount(userB.id)
  await store.close()
}
