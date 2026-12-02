import assert from 'node:assert/strict'
import { eastNorthMeters } from '../../shared/height.js'
import { DEFAULT_TX_DBM, PATH_EXPONENT, distanceFromRssi } from '../../shared/pathloss.js'
import { PHONE_ID, RANGE_OUTER_PX, activeDevice, blendedDevice, connectedBssid, rangeLayout, rotatePoints, type RangeAnchor, type RangeSpot } from '../../shared/rangeLayout.js'
import { bearingDeg, signalPlace } from '../../shared/stationary.js'

const ORIGIN = { lat: 47.62, lon: -122.35 }
const JOINED = 'aa:bb:cc:dd:ee:01'
const OTHER = 'aa:bb:cc:dd:ee:02'

function place(east: number, north: number): { lat: number; lon: number } {
  return {
    lat: ORIGIN.lat + north / 110540,
    lon: ORIGIN.lon + east / (111320 * Math.cos((ORIGIN.lat * Math.PI) / 180)),
  }
}

function spot(partial: Partial<RangeSpot> & Pick<RangeSpot, 'id'>): RangeSpot {
  return {
    rssi: -40,
    kind: 'wifi',
    addresses: [partial.id],
    ...partial,
  }
}

function anchor(device = place(0, -40)): RangeAnchor {
  return {
    bssid: JOINED,
    ...place(0, 80),
    deviceLat: device.lat,
    deviceLon: device.lon,
  }
}

function radius(point: { x: number; y: number }): number {
  return Math.hypot(point.x, point.y)
}

function angleBetween(left: number, right: number): number {
  const turn = Math.PI * 2
  const delta = Math.abs(left - right) % turn
  return Math.min(delta, turn - delta)
}

const networks = [
  { bssid: JOINED, ssid: 'Cafe' },
  { bssid: OTHER, ssid: 'Lobby' },
]

assert.equal(connectedBssid(networks, { ssid: 'Cafe', bssid: '02:00:00:00:00:00' }, null), JOINED)
assert.equal(connectedBssid(networks, null, JOINED), JOINED)
assert.equal(connectedBssid(networks, { ssid: '', bssid: '' }, JOINED), JOINED)
assert.equal(connectedBssid(networks, { ssid: '<unknown ssid>', bssid: '02:00:00:00:00:00' }, JOINED), JOINED)
assert.equal(connectedBssid(networks, { ssid: 'Elsewhere', bssid: 'aa:bb:cc:dd:ee:99' }, JOINED), null)
assert.equal(connectedBssid(networks, null, 'aa:bb:cc:dd:ee:99'), null)

const even = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: null,
  fixes: {},
  spots: [spot({ id: 'near', rssi: -40 }), spot({ id: 'far', rssi: -80 })],
})
const near = even.find((point) => point.id === 'near')!
const far = even.find((point) => point.id === 'far')!
assert.equal(even.some((point) => point.bound), false)
assert.ok(Math.abs(near.x) < 1)
assert.ok(near.y < 0)
assert.ok(Math.abs(radius(near) - 240) < 1)
assert.ok(Math.abs(far.x) < 1)
assert.ok(far.y > 0)
assert.ok(Math.abs(radius(far) - RANGE_OUTER_PX) < 1)

const eastOfDevice = rangeLayout({
  phone: ORIGIN,
  anchor: { bssid: JOINED, ...place(80, 0), deviceLat: ORIGIN.lat, deviceLon: ORIGIN.lon },
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
const eastAp = eastOfDevice.find((point) => point.id === 'joined')!
const eastDevice = eastOfDevice.find((point) => point.id === 'phone')!
assert.ok(Math.abs(eastAp.x) < 1 && Math.abs(eastAp.y) < 1, 'the access point is the reference')
assert.ok(eastAp.x > eastDevice.x, 'an access point to the east is on the right')
assert.ok(Math.abs(eastAp.y - eastDevice.y) < 1)

const north = place(0, 80)
const laid = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(),
  fixes: {
    [`wifi:${OTHER}`]: { ...place(0, -200), radiusM: 40 },
    'wifi:aa:bb:cc:dd:ee:03': { ...place(120, 0), radiusM: 30 },
    'wifi:aa:bb:cc:dd:ee:04': { ...place(0, 90), radiusM: 8 },
    'bluetooth:aa:11': { ...place(-60, 0), radiusM: 12 },
  },
  spots: [
    spot({ id: 'joined', addresses: [JOINED] }),
    spot({ id: 'south', addresses: [OTHER] }),
    spot({ id: 'group', addresses: ['aa:bb:cc:dd:ee:03', 'aa:bb:cc:dd:ee:04'] }),
    spot({ id: 'speaker', kind: 'bluetooth', addresses: ['AA:11'], rssi: -55 }),
    spot({ id: 'heard', addresses: ['aa:bb:cc:dd:ee:05'], rssi: -55 }),
  ],
})
const joinedPoint = laid.find((point) => point.id === 'joined')!
const phonePoint = laid.find((point) => point.id === 'phone')!
const southPoint = laid.find((point) => point.id === 'south')!
const groupPoint = laid.find((point) => point.id === 'group')!
const speakerPoint = laid.find((point) => point.id === 'speaker')!
const heardPoint = laid.find((point) => point.id === 'heard')!
assert.ok(Math.abs(joinedPoint.x) < 1 && Math.abs(joinedPoint.y) < 1)
assert.ok(phonePoint.y > joinedPoint.y, 'this device is south of the access point, so the access point is up')
assert.ok(southPoint.y > 0 && Math.abs(southPoint.x) < 1)
assert.ok(Math.abs(radius(southPoint) - RANGE_OUTER_PX) < 1)
assert.ok(groupPoint.y < 0, 'the tighter fix is north of the access point')
assert.ok(speakerPoint.x < 0)
assert.equal(heardPoint.located, false)
assert.ok(Math.abs(Math.hypot(heardPoint.x - phonePoint.x, heardPoint.y - phonePoint.y) - 370) < 1)
assert.ok(angleBetween(
  Math.atan2(heardPoint.y - phonePoint.y, heardPoint.x - phonePoint.x),
  Math.atan2(joinedPoint.y - phonePoint.y, joinedPoint.x - phonePoint.x),
) >= Math.PI / 9 - 0.001)
assert.equal(laid.filter((point) => point.bound).length, 4)
assert.ok(laid.some((point) => point.id === 'bound-north' && point.y === -RANGE_OUTER_PX))

const closer = rangeLayout({
  phone: place(0, 50),
  anchor: { bssid: JOINED, ...north, deviceLat: ORIGIN.lat, deviceLon: ORIGIN.lon },
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
const closerPhone = closer.find((point) => point.id === 'phone')!
assert.ok(closerPhone.y > 0)
assert.ok(radius(closerPhone) < radius(phonePoint))
assert.ok(Math.abs(radius(closerPhone) - (30 / 150) * RANGE_OUTER_PX) < 1)

const pinned = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: anchor(place(0, 120)),
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
const pinnedPhone = pinned.find((point) => point.id === 'phone')!
assert.ok(pinnedPhone.y < 0, 'with no phone fix, the pinned device is north of the access point')

const live = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(place(0, 120)),
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
assert.ok(live.find((point) => point.id === 'phone')!.y > live.find((point) => point.id === 'joined')!.y)

const sample = { observedAt: 't0', ...ORIGIN }
const devicePin = place(-30, 0)
const placedAnchor = {
  deviceLat: devicePin.lat,
  deviceLon: devicePin.lon,
  deviceObservedAt: 't0',
}
const stayed = activeDevice(ORIGIN, placedAnchor, [sample])!
assert.ok(Math.abs(stayed.lat - devicePin.lat) < 1e-8)
assert.ok(Math.abs(stayed.lon - devicePin.lon) < 1e-8)
const walked = activeDevice(place(0, 10), placedAnchor, [sample])!
const expected = place(-30, 10)
assert.ok(Math.abs(walked.lat - expected.lat) < 1e-6)
assert.ok(Math.abs(walked.lon - expected.lon) < 1e-6)
const pinnedOnly = activeDevice(ORIGIN, { ...placedAnchor, deviceObservedAt: null }, [])!
assert.ok(Math.abs(pinnedOnly.lat - devicePin.lat) < 1e-8)
assert.equal(activeDevice(ORIGIN, null, [])?.lat, ORIGIN.lat)

const ring = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: null,
  fixes: {},
  spots: [spot({ id: 'near', rssi: -40 }), spot({ id: 'far', rssi: -80 })],
})
const ringNear = ring.find((point) => point.id === 'near')!
const ringFar = ring.find((point) => point.id === 'far')!
const added = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: null,
  fixes: {},
  spots: [spot({ id: 'near', rssi: -40 }), spot({ id: 'far', rssi: -80 }), spot({ id: 'mid', rssi: -65 })],
  hold: ring,
})
const keptNear = added.find((point) => point.id === 'near')!
const keptFar = added.find((point) => point.id === 'far')!
assert.ok(angleBetween(Math.atan2(ringNear.y, ringNear.x), Math.atan2(keptNear.y, keptNear.x)) < 0.001)
assert.ok(angleBetween(Math.atan2(ringFar.y, ringFar.x), Math.atan2(keptFar.y, keptFar.x)) < 0.001)
assert.ok(added.some((point) => point.id === 'mid'))

const louder = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: null,
  fixes: {},
  spots: [spot({ id: 'near', rssi: -40 }), spot({ id: 'far', rssi: -60 })],
  hold: ring,
})
const louderFar = louder.find((point) => point.id === 'far')!
assert.ok(angleBetween(Math.atan2(ringFar.y, ringFar.x), Math.atan2(louderFar.y, louderFar.x)) < 0.001)
assert.ok(Math.abs(radius(louderFar) - 370) < 1)
assert.ok(Math.abs(radius(ringFar) - radius(louderFar)) > 1)

const heardLayout = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(),
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] }), spot({ id: 'heard', addresses: ['aa:bb:cc:dd:ee:05'], rssi: -55 })],
})
const heardBefore = heardLayout.find((point) => point.id === 'heard')!
const phoneBefore = heardLayout.find((point) => point.id === 'phone')!
const heardNext = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(),
  fixes: {},
  spots: [
    spot({ id: 'joined', addresses: [JOINED] }),
    spot({ id: 'heard', addresses: ['aa:bb:cc:dd:ee:05'], rssi: -75 }),
    spot({ id: 'other', addresses: ['aa:bb:cc:dd:ee:06'], rssi: -65 }),
  ],
  hold: heardLayout,
})
const heardAfter = heardNext.find((point) => point.id === 'heard')!
const phoneAfter = heardNext.find((point) => point.id === 'phone')!
assert.ok(angleBetween(
  Math.atan2(heardBefore.y - phoneBefore.y, heardBefore.x - phoneBefore.x),
  Math.atan2(heardAfter.y - phoneAfter.y, heardAfter.x - phoneAfter.x),
) < 0.001)
assert.ok(Math.abs(Math.hypot(heardAfter.x - phoneAfter.x, heardAfter.y - phoneAfter.y) - RANGE_OUTER_PX) < 1)

const stillSouth = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(),
  fixes: { [`wifi:${OTHER}`]: { ...place(0, -200), radiusM: 40 } },
  spots: [spot({ id: 'south', addresses: [OTHER] })],
  hold: [{ id: PHONE_ID, x: 0, y: 0, located: false }, { id: 'south', x: -400, y: 0, located: false }],
})
const southHeld = stillSouth.find((point) => point.id === 'south')!
assert.ok(Math.abs(southHeld.x) < 1 && southHeld.y > 0, 'a fix still places the radio from geography')

const again = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: null,
  fixes: {},
  spots: [spot({ id: 'near', rssi: -40 }), spot({ id: 'far', rssi: -80 })],
  hold: ring,
})
for (const id of ['near', 'far', PHONE_ID]) {
  const before = ring.find((point) => point.id === id)!
  const after = again.find((point) => point.id === id)!
  assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6)
}

const spinning = [
  { id: PHONE_ID, x: 5, y: -2 },
  { id: 'east', x: 15, y: -2 },
]
assert.equal(rotatePoints(spinning, 0), spinning)
const quarter = rotatePoints(spinning, Math.PI / 2)
assert.equal(quarter[0].x, 5)
assert.equal(quarter[0].y, -2)
assert.ok(Math.abs(quarter[1].x - 5) < 1e-9)
assert.ok(Math.abs(quarter[1].y - 8) < 1e-9)
assert.equal(spinning[1].x, 15)

function rssiAt(meters: number): number {
  return DEFAULT_TX_DBM - 10 * PATH_EXPONENT * Math.log10(meters)
}

const indoor = { lat: ORIGIN.lat, lon: ORIGIN.lon }
const street = place(25, 0)
const strong = blendedDevice(indoor, street, rssiAt(1))
assert.equal(strong?.lat, indoor.lat)
assert.equal(strong?.lon, indoor.lon)
assert.equal(indoor.lat, ORIGIN.lat)
assert.equal(indoor.lon, ORIGIN.lon)

const gap = blendedDevice(indoor, street, rssiAt(15))
const gapOffset = eastNorthMeters(indoor.lat, indoor.lon, gap!.lat, gap!.lon)
assert.ok(Math.abs(gapOffset.east - 15) < 0.05)
assert.ok(Math.abs(gapOffset.north) < 0.05)
assert.equal(indoor.lat, ORIGIN.lat)
assert.equal(indoor.lon, ORIGIN.lon)

const nearGps = place(8, 0)
const held = blendedDevice(indoor, nearGps, rssiAt(15))
const heldOffset = eastNorthMeters(indoor.lat, indoor.lon, held!.lat, held!.lon)
assert.ok(Math.abs(heldOffset.east - 8) < 0.05)
assert.ok(Math.abs(heldOffset.north) < 0.05)

assert.equal(blendedDevice(indoor, street, Number.NaN), null)

const heard = signalPlace(indoor, OTHER, rssiAt(10))
const range = distanceFromRssi(rssiAt(10), null)
const radians = (bearingDeg(OTHER) * Math.PI) / 180
const aimed = {
  east: Math.sin(radians) * range,
  north: Math.cos(radians) * range,
}
const heardOffset = eastNorthMeters(indoor.lat, indoor.lon, heard!.lat, heard!.lon)
assert.ok(Math.abs(heardOffset.east - aimed.east) < 0.05)
assert.ok(Math.abs(heardOffset.north - aimed.north) < 0.05)
assert.ok(Math.abs(heard!.radiusM - range) < 1e-9)
assert.equal(indoor.lat, ORIGIN.lat)
assert.equal(indoor.lon, ORIGIN.lon)
assert.equal(street.lat, place(25, 0).lat)
assert.equal(street.lon, place(25, 0).lon)
