import assert from 'node:assert/strict'
import { RANGE_OUTER_PX, connectedBssid, rangeLayout, type RangeAnchor, type RangeSpot } from '../../shared/rangeLayout.js'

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
assert.equal(even.some((point) => point.bound), false)
assert.ok(Math.abs(even[0].x) < 1)
assert.ok(even[0].y < 0)
assert.ok(Math.abs(radius(even[0]) - 240) < 1)
assert.ok(Math.abs(even[1].x) < 1)
assert.ok(even[1].y > 0)
assert.ok(Math.abs(radius(even[1]) - RANGE_OUTER_PX) < 1)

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
const southPoint = laid.find((point) => point.id === 'south')!
const groupPoint = laid.find((point) => point.id === 'group')!
const speakerPoint = laid.find((point) => point.id === 'speaker')!
const heardPoint = laid.find((point) => point.id === 'heard')!
assert.ok(joinedPoint.y < 0 && Math.abs(joinedPoint.x) < Math.abs(joinedPoint.y))
assert.ok(Math.abs(radius(joinedPoint) - (80 / 200) * RANGE_OUTER_PX) < 1)
assert.ok(southPoint.y > 0 && Math.abs(southPoint.x) < 1)
assert.ok(Math.abs(radius(southPoint) - RANGE_OUTER_PX) < 1)
assert.ok(groupPoint.y < 0, 'the tighter fix is north, so the pin for the other radio is ignored')
assert.ok(speakerPoint.x < 0 && Math.abs(speakerPoint.y) < Math.abs(speakerPoint.x))
assert.equal(heardPoint.located, false)
assert.ok(Math.abs(radius(heardPoint) - 370) < 1)
assert.ok(angleBetween(Math.atan2(heardPoint.y, heardPoint.x), Math.atan2(joinedPoint.y, joinedPoint.x)) >= Math.PI / 9 - 0.001)
assert.equal(laid.filter((point) => point.bound).length, 4)
assert.ok(laid.some((point) => point.id === 'bound-north' && point.y === -RANGE_OUTER_PX))

const closer = rangeLayout({
  phone: place(0, 50),
  anchor: { bssid: JOINED, ...north, deviceLat: ORIGIN.lat, deviceLon: ORIGIN.lon },
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
const closerPoint = closer.find((point) => point.id === 'joined')!
assert.ok(closerPoint.y < 0)
assert.ok(radius(closerPoint) < radius(joinedPoint))
assert.ok(Math.abs(radius(closerPoint) - (30 / 150) * RANGE_OUTER_PX) < 1)

const pinned = rangeLayout({
  phone: { lat: null, lon: null },
  anchor: anchor(place(0, 120)),
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
const pinnedPoint = pinned.find((point) => point.id === 'joined')!
assert.ok(pinnedPoint.y > 0, 'with no phone fix, the pinned device is south of the access point')

const live = rangeLayout({
  phone: ORIGIN,
  anchor: anchor(place(0, 120)),
  fixes: {},
  spots: [spot({ id: 'joined', addresses: [JOINED] })],
})
assert.ok(live.find((point) => point.id === 'joined')!.y < 0)
