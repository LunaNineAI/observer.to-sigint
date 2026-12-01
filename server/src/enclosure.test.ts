import assert from 'node:assert/strict'
import { latLonFromEastNorth } from '../../shared/height.js'
import { inferScene } from '../../shared/scene.js'
import type { ScenePing } from '../../shared/types.js'
import { layoutVolume } from '../../shared/volume.js'

const origin = { lat: 47.62, lon: -122.35 }

function at(seconds: number): string {
  return new Date(Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

function ping(seconds: number, east: number, north: number, rssi: number): ScenePing {
  const point = latLonFromEastNorth(origin.lat, origin.lon, east, north)
  return {
    observedAt: at(seconds),
    lat: point.lat,
    lon: point.lon,
    speedMps: 1,
    wifiOn: true,
    bluetoothOn: false,
    cellOn: false,
    networks: [{ bssid: 'aa:bb:cc:dd:ee:10', ssid: 'Annex', rssi }],
    devices: [],
    cells: [],
  }
}

const room = inferScene([
  ping(0, 0, 0, -50),
  ping(2, 1, 0, -62),
  ping(4, 1, 1, -51),
]).rooms[0]
assert.equal(room?.enclosure, 'room')
assert.equal(room?.walls?.length ?? 0, 0)

const hallway = inferScene([
  ping(0, 0, 0, -48),
  ping(4, 0, 8, -60),
  ping(8, 1, 16, -49),
]).rooms[0]
assert.equal(hallway?.enclosure, 'hallway')
assert.ok((hallway?.depthM ?? 0) > (hallway?.widthM ?? 0))

const outside = inferScene([
  ping(0, 0, 0, -50),
  ping(5, 10, 0, -58),
  ping(10, 20, 0, -66),
  ping(15, 30, 0, -74),
]).rooms[0]
assert.equal(outside?.enclosure, 'outside')
assert.equal(outside?.walls?.length ?? 0, 0)

const walledPings = [
  ping(0, 0, 0, -50),
  ping(2, 0, 0, -51),
  ping(4, 0, 0, -50),
  ping(6, 4, 0, -68),
  ping(8, 4, 0, -69),
  ping(10, 4, 1, -67),
]
const walled = inferScene(walledPings)
assert.equal(walled.rooms.length, 1)
assert.equal(walled.rooms[0]?.enclosure, 'room')
assert.equal(walled.rooms[0]?.walls?.length, 1)
assert.equal(walled.rooms[0]?.settled, true)

const extended = [
  ...walledPings,
  ping(12, 7, 0, -50),
  ping(14, 7, 0, -51),
  ping(16, 7, 1, -50),
]
const refit = inferScene(extended)
const held = inferScene(extended, walled.rooms)
assert.notEqual(refit.rooms[0]?.widthM, walled.rooms[0]?.widthM)
assert.equal(held.rooms[0]?.settled, true)
assert.equal(held.rooms[0]?.widthM, walled.rooms[0]?.widthM)
assert.equal(held.rooms[0]?.depthM, walled.rooms[0]?.depthM)
assert.equal(held.rooms[0]?.enclosure, walled.rooms[0]?.enclosure)
assert.equal(held.rooms[0]?.lat, walled.rooms[0]?.lat)
assert.equal(held.rooms[0]?.lon, walled.rooms[0]?.lon)
assert.equal(held.rooms[0]?.walls?.[0]?.lat, walled.rooms[0]?.walls?.[0]?.lat)
assert.equal(held.rooms[0]?.walls?.[0]?.lon, walled.rooms[0]?.walls?.[0]?.lon)

const early = inferScene([
  ping(0, 0, 0, -50),
  ping(2, 1, 0, -62),
  ping(4, 1, 1, -51),
])
assert.equal(early.rooms[0]?.settled, false)
const grown = inferScene([
  ping(0, 0, 0, -50),
  ping(2, 1, 0, -62),
  ping(4, 1, 1, -51),
  ping(6, 8, 0, -52),
  ping(8, 8, 1, -53),
], early.rooms)
assert.equal(grown.rooms[0]?.settled, false)
assert.notEqual(grown.rooms[0]?.widthM, early.rooms[0]?.widthM)

const far = inferScene([
  ping(0, 40, 0, -50),
  ping(2, 42, 0, -51),
  ping(4, 44, 0, -50),
  ping(6, 46, 0, -68),
  ping(8, 48, 0, -69),
  ping(10, 50, 1, -67),
], walled.rooms)
assert.notEqual(far.rooms[0]?.lon, walled.rooms[0]?.lon)
assert.notEqual(far.rooms[0]?.walls?.[0]?.lon, walled.rooms[0]?.walls?.[0]?.lon)

const placed = layoutVolume({
  phone: { lat: origin.lat, lon: origin.lon, altitudeM: null, verticalAccuracyM: null, relativeM: null },
  radios: [],
  rooms: [{
    id: 'pad',
    label: 'Pad',
    lat: origin.lat,
    lon: origin.lon,
    widthM: 12,
    depthM: 8,
    enclosure: 'outside',
    walls: walled.rooms[0]?.walls ?? [],
  }],
  track: [],
})
assert.equal(placed.rooms[0]?.heightM, 0.2)
assert.equal(placed.rooms[0]?.enclosure, 'outside')
assert.equal(placed.rooms[0]?.walls.length, 1)
const wall = placed.rooms[0]?.walls[0]
assert.ok(wall)
assert.ok(Math.hypot(wall.x2 - wall.x1, wall.z2 - wall.z1) > 1)

console.log('enclosure checks passed')
