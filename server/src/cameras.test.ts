import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { aimPayload } from './cameraStore.js'
import {
  assessClip,
  assessStill,
  assessVisit,
  cameraStartAllowed,
  decodeBase64,
  rejectSensitiveFields,
} from '../../shared/cameras.js'
import { normalizePlate, plateDecision, plateExpiresAt } from '../../shared/plates.js'

const privacy = readFileSync(new URL('../../legal/privacy.md', import.meta.url), 'utf8')

function box(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + payload.length)
  head.write(type, 4, 'ascii')
  return Buffer.concat([head, payload])
}

function hdlr(kind: string): Buffer {
  const payload = Buffer.alloc(12)
  payload.write(kind, 8, 'ascii')
  return box('hdlr', payload)
}

function mvhd(seconds: number): Buffer {
  const payload = Buffer.alloc(20)
  payload.writeUInt32BE(1000, 12)
  payload.writeUInt32BE(Math.round(seconds * 1000), 16)
  return box('mvhd', payload)
}

function stsd(format: string): Buffer {
  const entry = Buffer.alloc(8)
  entry.writeUInt32BE(8)
  entry.write(format, 4, 'ascii')
  return box('stsd', Buffer.concat([Buffer.alloc(8), entry]))
}

function videoFile(seconds: number, audio = false): Buffer {
  const trak = box('trak', box('mdia', Buffer.concat([
    hdlr(audio ? 'soun' : 'vide'),
    box('minf', box('stbl', stsd(audio ? 'mp4a' : 'avc1'))),
  ])))
  return Buffer.concat([
    box('ftyp', Buffer.from('isom')),
    box('moov', Buffer.concat([mvhd(seconds), trak])),
  ])
}

const silent = videoFile(5)
assert.equal(assessClip(silent, 5).ok, true)
assert.equal(assessClip(silent, 20).ok, false)
assert.equal(assessClip(videoFile(5, true), 5).ok, false)
assert.match(assessClip(videoFile(5, true), 5).ok ? '' : (assessClip(videoFile(5, true), 5) as { reason: string }).reason, /audio/)
assert.equal(assessClip(box('moov', mvhd(5)), 5).ok, false)
assert.equal(assessClip(videoFile(12), 5).ok, false)

const still = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])
assert.equal(assessStill(still).ok, true)
assert.equal(assessStill(Uint8Array.from([0x00, 0x00, 0x00, 0x00])).ok, false)

assert.equal(cameraStartAllowed({ consentAccepted: false, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: null, aimBlocked: false, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: true, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: true }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: false }).ok, true)

assert.equal(rejectSensitiveFields({ note: 'driveway' }), null)
assert.equal(rejectSensitiveFields({ faceTemplate: [1, 2, 3] }), 'that field is not stored')
assert.equal(rejectSensitiveFields({ ownerName: 'Ada' }), 'that field is not stored')
assert.equal(rejectSensitiveFields({ path: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] }), 'appearance vector is not stored')

const site = '11111111-1111-4111-8111-111111111111'
const cameraA = '22222222-2222-4222-8222-222222222222'
const cameraB = '33333333-3333-4333-8333-333333333333'
const other = '44444444-4444-4444-8444-444444444444'
const visit = assessVisit([
  { cameraId: cameraA, siteId: site, at: '2026-12-03T18:00:00.000Z' },
  { cameraId: cameraB, siteId: site, at: '2026-12-03T18:01:00.000Z' },
])
assert.equal(visit.ok, true)
assert.equal(assessVisit([
  { cameraId: cameraA, siteId: site, at: '2026-12-03T18:00:00.000Z' },
  { cameraId: cameraB, siteId: other, at: '2026-12-03T18:00:30.000Z' },
]).ok, false)
assert.equal(assessVisit([
  { cameraId: cameraA, siteId: site, at: '2026-12-03T18:00:00.000Z' },
  { cameraId: cameraB, siteId: site, at: '2026-12-03T18:03:00.000Z' },
]).ok, false)
assert.equal(assessVisit([
  { cameraId: cameraA, siteId: site, at: '2026-12-03T23:59:30.000Z' },
  { cameraId: cameraB, siteId: site, at: '2026-12-04T00:00:20.000Z' },
]).ok, false)

assert.equal(decodeBase64('YQ==', 8)?.[0], 97)
assert.equal(decodeBase64('!!!!', 8), null)

assert.equal(normalizePlate('abc-1234'), 'ABC1234')
assert.equal(normalizePlate('HELLO'), null)
assert.equal(plateDecision('Maine', 'US', privacy).allowed, false)
assert.equal(plateDecision('New Hampshire', 'US', privacy).allowed, false)
assert.equal(plateDecision('Connecticut', 'US', privacy).allowed, false)
assert.equal(plateDecision('Iowa', 'US', privacy).retainDays, 30)
assert.equal(plateDecision('Arkansas', 'US', privacy).retainDays, 60)
assert.equal(plateDecision('Washington', 'US', privacy).retainDays, 30)
assert.equal(plateDecision('California', 'US', privacy).allowed, true)
assert.equal(plateDecision('California', 'US', privacy).retainDays, 30)
assert.equal(plateDecision('California', 'US', 'no policy').allowed, false)
assert.equal(plateDecision(null, 'US', privacy).allowed, false)
assert.equal(plateDecision('California', 'FR', privacy).allowed, false)
const expires = plateExpiresAt(new Date('2026-12-03T00:00:00.000Z'), 30)
assert.equal(expires.toISOString(), '2027-01-02T00:00:00.000Z')

const aim = aimPayload({ cameraId: 'c', siteId: 's', at: 't', jpegBase64: 'aa' })
assert.deepEqual(Object.keys(aim).sort(), ['at', 'cameraId', 'siteId', 'still'])
const storeSource = readFileSync(new URL('./cameraStore.ts', import.meta.url), 'utf8')
assert.equal(storeSource.includes('sendMail'), false)
assert.equal(storeSource.includes('resend'), false)
for (const name of ['findingsArchiveData.ts', 'ask.ts', 'destinations.ts', 'readApi.ts']) {
  const text = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
  assert.equal(text.includes('camera_clips'), false, name)
  assert.equal(text.includes('plate_reads'), false, name)
}

console.log('camera rule checks passed')
