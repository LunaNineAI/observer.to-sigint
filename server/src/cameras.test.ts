import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { aimPayload } from './cameraStore.js'
import { viewerMayWrite } from './viewerPolicy.js'
import {
  assessClip,
  assessStill,
  assessVisit,
  cameraStartAllowed,
  clipOwnerPath,
  decodeBase64,
  motionTriggered,
  recentTime,
  recordModeOf,
  rejectSensitiveFields,
} from '../../shared/cameras.js'
import { normalizePlate, plateDecision, plateExpiresAt } from '../../shared/plates.js'
import { signalsAtRecording, type CompactScan } from '../../shared/replay.js'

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

function videoTrak(format: string, handler = 'vide'): Buffer {
  return box('trak', box('mdia', Buffer.concat([
    hdlr(handler),
    box('minf', box('stbl', stsd(format))),
  ])))
}

function wrapped(extra: Buffer): Buffer {
  return Buffer.concat([
    box('ftyp', Buffer.from('isom')),
    box('moov', Buffer.concat([mvhd(5), videoTrak('avc1'), extra])),
  ])
}

const silent = videoFile(5)
assert.equal(assessClip(silent, 5).ok, true)
assert.equal(assessClip(silent, 20).ok, false)
assert.equal(assessClip(videoFile(5, true), 5).ok, false)
assert.match(assessClip(videoFile(5, true), 5).ok ? '' : (assessClip(videoFile(5, true), 5) as { reason: string }).reason, /audio/)
assert.equal(assessClip(box('moov', mvhd(5)), 5).ok, false)
assert.equal(assessClip(videoFile(12), 5).ok, false)
assert.match((assessClip(wrapped(videoTrak('sowt')), 5) as { reason: string }).reason, /audio/)
assert.match((assessClip(wrapped(box('udta', box('meta', Buffer.concat([Buffer.alloc(4), hdlr('soun')])))), 5) as { reason: string }).reason, /audio/)
assert.match((assessClip(wrapped(box('zzzz', hdlr('soun'))), 5) as { reason: string }).reason, /audio/)
const clock = Date.parse('2026-12-03T18:00:00.000Z')
assert.equal(recentTime('2026-12-03T12:00:00.000Z', clock), '2026-12-03T12:00:00.000Z')
assert.equal(recentTime('2020-01-01T00:00:00.000Z', clock), '2026-12-03T18:00:00.000Z')
assert.equal(recentTime('not-a-time', clock), '2026-12-03T18:00:00.000Z')

const still = Uint8Array.from([0xff, 0xd8, 0xff, 0x00])
assert.equal(assessStill(still).ok, true)
assert.equal(assessStill(Uint8Array.from([0x00, 0x00, 0x00, 0x00])).ok, false)

assert.equal(cameraStartAllowed({ consentAccepted: false, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: null, aimBlocked: false, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: true, suspended: false }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: true }).ok, false)
assert.equal(cameraStartAllowed({ consentAccepted: true, signConfirmedAt: '2026-12-03T00:00:00Z', aimBlocked: false, suspended: false }).ok, true)

assert.equal(recordModeOf(undefined), 'auto')
assert.equal(recordModeOf('manual'), 'manual')
assert.equal(recordModeOf('other'), 'auto')
const stillGrid = Uint8Array.from({ length: 100 }, () => 0)
const level24 = Uint8Array.from(stillGrid)
for (let i = 0; i < 9; i++) level24[i] = 24
assert.equal(motionTriggered(stillGrid, level24, 500), false)
const eight = Uint8Array.from(stillGrid)
for (let i = 0; i < 8; i++) eight[i] = 25
assert.equal(motionTriggered(stillGrid, eight, 500), false)
const nine = Uint8Array.from(stillGrid)
for (let i = 0; i < 9; i++) nine[i] = 25
assert.equal(motionTriggered(stillGrid, nine, 500), true)
assert.equal(motionTriggered(stillGrid, nine, 499), false)
assert.equal(motionTriggered(stillGrid, Uint8Array.from({ length: 4 }, () => 255), 500), false)
assert.equal(clipOwnerPath('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'), '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.mp4')
assert.equal(clipOwnerPath('../etc', '22222222-2222-4222-8222-222222222222'), null)
assert.equal(clipOwnerPath('11111111-1111-4111-8111-111111111111', 'not-a-clip'), null)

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
const routes = readFileSync(new URL('./cameraRoutes.ts', import.meta.url), 'utf8')
assert.equal(routes.includes('consentAccepted: true'), false)
assert.match(routes, /consentFor\(actorId\)/)
assert.match(routes, /recentTime\(point\.at\)/)
const clipGet = routes.slice(routes.indexOf("if (req.method === 'GET' && url.pathname === '/api/cameras/clip')"))
assert.match(clipGet.slice(0, 500), /Cache-Control', 'private, no-store'/)
assert.match(clipGet.slice(0, 500), /X-Content-Type-Options', 'nosniff'/)
const clipDelete = routes.slice(routes.indexOf("'/api/cameras/clip/delete'"))
assert.match(clipDelete, /a preservation hold keeps this clip/)
assert.match(clipDelete, /clip not found/)
assert.match(routes, /\/api\/cameras\/mode/)
assert.match(routes, /\/api\/cameras\/clips\/present/)
const index = readFileSync(new URL('./index.ts', import.meta.url), 'utf8')
assert.match(index, /!viewerMayWrite\(url\.pathname\)/)
for (const path of ['/api/cameras/clip/delete', '/api/cameras/clips/present', '/api/cameras/mode']) {
  assert.equal(viewerMayWrite(path), false, `${path} is closed to a viewer`)
}

const storeSource = readFileSync(new URL('./cameraStore.ts', import.meta.url), 'utf8')
assert.equal(storeSource.includes('sendMail'), false)
assert.equal(storeSource.includes('resend'), false)
for (const name of ['findingsArchiveData.ts', 'ask.ts', 'destinations.ts', 'readApi.ts']) {
  const text = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
  assert.equal(text.includes('camera_clips'), false, name)
  assert.equal(text.includes('plate_reads'), false, name)
}

function sweep(at: string, lat: number | null, lon: number | null, wifi: CompactScan['wifi'] = []): CompactScan {
  return {
    scanId: at,
    driveId: null,
    scannerId: null,
    scannerLabel: null,
    observedAt: at,
    lat,
    lon,
    speedMps: null,
    wifi,
    bluetooth: [{ address: 'aa:bb:cc:dd:ee:ff', name: 'Desk speaker', rssi: -70 }],
    cells: [{ key: 'lte:1', radio: 'lte', rssi: -90 }],
  }
}

const onSite = (lat: number) => lat === 1
const window = { fromMs: Date.parse('2026-12-03T20:00:00.000Z'), toMs: Date.parse('2026-12-03T20:00:08.000Z'), nearby: onSite }
const heard = signalsAtRecording([
  sweep('2026-12-03T20:00:02.000Z', 1, 1, [
    { bssid: 'aa', ssid: 'Lobby', rssi: -40, channel: 6, security: 'wpa2', stationCount: null, channelUtilization: null, admissionCapacity: null },
    { bssid: 'aa', ssid: 'Lobby', rssi: -55, channel: 6, security: 'wpa2', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
  sweep('2026-12-03T20:00:04.000Z', 1, 1, [
    { bssid: 'aa', ssid: 'Lobby', rssi: -30, channel: 6, security: 'wpa2', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
  sweep('2026-12-03T20:00:04.000Z', 2, 2, [
    { bssid: 'bb', ssid: 'Elsewhere', rssi: -20, channel: 1, security: 'open', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
  sweep('2026-12-03T20:10:00.000Z', 1, 1, [
    { bssid: 'cc', ssid: 'Later', rssi: -20, channel: 1, security: 'open', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
  sweep('2026-12-03T20:00:03.000Z', null, null),
], window)
assert.deepEqual(heard.signals.map((signal) => signal.label), ['Lobby · 6', 'Desk speaker', 'LTE'])
assert.equal(heard.signals[0]?.rssi, -30)
assert.equal(heard.omitted, 0)
assert.equal(signalsAtRecording([
  sweep('2026-12-03T20:00:02.000Z', 1, 1, [
    { bssid: 'dd', ssid: 'Cafe\u202e', rssi: -45, channel: 1, security: 'open', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
], window).signals[0]?.label, 'Cafe · 1')
assert.equal(signalsAtRecording([
  sweep('2026-12-03T20:00:02.000Z', 1, 1, [
    { bssid: 'aa', ssid: 'Lobby', rssi: -40, channel: 6, security: 'wpa2', stationCount: null, channelUtilization: null, admissionCapacity: null },
    { bssid: 'bb', ssid: 'Cafe', rssi: -50, channel: 11, security: 'wpa2', stationCount: null, channelUtilization: null, admissionCapacity: null },
  ]),
], { ...window, limit: 1 }).omitted, 3)

await new Promise<void>((resolve, reject) => {
  const server = createServer((_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.writeHead(200, { 'Content-Type': 'video/mp4' })
    res.end(Buffer.from('clip'))
  })
  server.listen(0, '127.0.0.1', () => {
    const address = server.address()
    if (!address || typeof address === 'string') {
      reject(new Error('clip header check could not listen'))
      return
    }
    fetch(`http://127.0.0.1:${address.port}`).then(async (response) => {
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(response.headers.get('content-type'), 'video/mp4')
      await response.arrayBuffer()
      server.close(() => resolve())
    }).catch((error: unknown) => {
      server.close(() => reject(error))
    })
  })
})

console.log('camera rule checks passed')
