import assert from 'node:assert/strict'
import { latLonFromEastNorth, STORY_M } from '../../shared/height.js'
import { distanceFromRssi } from '../../shared/pathloss.js'
import { floorCenterM } from '../../shared/signalFloor.js'
import { compactScan, thinTrack, trackFixFrom } from '../../shared/replay.js'
import { layoutVolume, radioPoint } from '../../shared/volume.js'
import type { TravelSample } from '../../shared/travel.js'

const origin = { lat: 47, lon: -122 }
const moved = latLonFromEastNorth(origin.lat, origin.lon, 100, 250)

function at(seconds: number): string {
  return new Date(Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

function trackPoint(seconds: number, east: number, extra: Partial<TravelSample> = {}): TravelSample {
  const point = latLonFromEastNorth(origin.lat, origin.lon, east, 0)
  return {
    observedAt: at(seconds),
    lat: point.lat,
    lon: point.lon,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    speedMps: null,
    ...extra,
  }
}

const layout = layoutVolume({
  phone: { lat: origin.lat, lon: origin.lon, altitudeM: null, verticalAccuracyM: null, relativeM: null },
  radios: [{
    id: 'cafe',
    label: 'Cafe',
    rssi: -40,
    security: 'wpa2',
    lat: moved.lat,
    lon: moved.lon,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: 6,
  }],
  rooms: [{ id: 'room', label: 'Room', lat: origin.lat, lon: origin.lon, widthM: 10, depthM: 8 }],
  track: [],
})
const sphere = layout.spheres[0]
assert.ok(sphere)
assert.ok(Math.abs(sphere.x - 100) < 0.05)
assert.ok(Math.abs(sphere.z - (-250)) < 0.05)
assert.equal(sphere.y, 6)
assert.equal(sphere.radiusM, distanceFromRssi(-40, null))
const room = layout.rooms[0]
assert.ok(room)
assert.equal(room.heightM, STORY_M)
assert.equal(room.y, STORY_M / 2)
assert.equal(room.widthM, 10)
assert.equal(room.depthM, 8)

const phone = { lat: origin.lat, lon: origin.lon, altitudeM: 10, verticalAccuracyM: 4, relativeM: null }
const fly = layoutVolume({
  phone,
  radios: [],
  rooms: [],
  track: [
    trackPoint(0, 0, { altitudeM: 10, verticalAccuracyM: 4, speedMps: 8 }),
    trackPoint(10, 80, { altitudeM: 50, verticalAccuracyM: 4, speedMps: 8 }),
  ],
})
assert.equal(fly.path[0]?.kind, 'fly')
assert.ok(Math.abs((fly.path[0]?.points[1]?.y ?? 0) - 40) < 0.01)

const uncertain = layoutVolume({
  phone,
  radios: [],
  rooms: [],
  track: [
    trackPoint(0, 0, { altitudeM: 10, verticalAccuracyM: 4, speedMps: 3 }),
    trackPoint(10, 30, { altitudeM: 100, verticalAccuracyM: 30, speedMps: 3 }),
  ],
})
assert.equal(uncertain.path[0]?.kind, 'walk')
assert.equal(uncertain.path[0]?.points[1]?.y, 0)

const barometer = layoutVolume({
  phone: { ...phone, relativeM: 1 },
  radios: [],
  rooms: [],
  track: [
    trackPoint(0, 0, { relativeM: 25, speedMps: 4 }),
    trackPoint(20, 100, { relativeM: 25, speedMps: 4 }),
  ],
})
assert.equal(barometer.path[0]?.kind, 'fly')
assert.equal(barometer.path[0]?.points[1]?.y, 25)

const jumped = layoutVolume({
  phone,
  radios: [],
  rooms: [],
  track: [
    trackPoint(0, 0, { speedMps: 1 }),
    trackPoint(5, 2000, { speedMps: 1 }),
  ],
})
assert.equal(jumped.path.length, 0)

assert.deepEqual(thinTrack(['a', 'b', 'c', 'd', 'e'], 3), ['a', 'c', 'e'])
assert.deepEqual(thinTrack(['a', 'b'], 10), ['a', 'b'])

const stored = compactScan({
  scanId: 'scan',
  observedAt: '2026-01-01T00:00:00.000Z',
  lat: 47.6,
  lon: -122.3,
  altitudeM: 40,
  verticalAccuracyM: 3,
  relativeM: 12,
  speedMps: 4,
})
assert.equal(stored.altitudeM, 40)
assert.equal(stored.speedMps, 4)
const aged = trackFixFrom({
  scanId: 'old',
  driveId: null,
  scannerId: null,
  scannerLabel: null,
  observedAt: '2026-01-01T00:00:00.000Z',
  lat: 1,
  lon: 2,
  wifi: [],
  bluetooth: [],
})
assert.equal(aged?.lat, 1)
assert.equal(aged?.altitudeM, null)
assert.equal(aged?.speedMps, null)
assert.equal(trackFixFrom({ ...stored, lat: null }), null)

const storyPhone = { lat: origin.lat, lon: origin.lon, altitudeM: null, verticalAccuracyM: null, relativeM: 12 }
const downstairs = latLonFromEastNorth(origin.lat, origin.lon, 5, 0)
const stacked = layoutVolume({
  phone: storyPhone,
  siteFloor: 4,
  radios: [{
    id: 'below',
    label: 'Below',
    rssi: -40,
    security: 'wpa2',
    lat: downstairs.lat,
    lon: downstairs.lon,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: 12 - STORY_M,
  }],
  rooms: [],
  track: [],
})
assert.equal(stacked.phone?.y, floorCenterM(4))
assert.equal(stacked.spheres[0]?.floor, 3)
assert.equal(stacked.spheres[0]?.y, floorCenterM(3))
assert.equal(stacked.edges[0]?.points[0], stacked.phone)
assert.ok(stacked.plates.some((plate) => plate.floor === 4))
assert.ok(stacked.plates.some((plate) => plate.floor === 3))

const pinned = radioPoint({
  kind: 'wifi',
  addresses: ['aa:bb:cc:dd:ee:01'],
  anchor: { bssid: 'aa:bb:cc:dd:ee:01', lat: 47.2, lon: -122.2 },
  fixes: {},
  spots: [{ lat: 47.9, lon: -122.9, rssi: -40 }],
})
assert.equal(pinned?.lat, 47.2)
assert.equal(pinned?.lon, -122.2)

const fixed = radioPoint({
  kind: 'wifi',
  addresses: ['aa:bb:cc:dd:ee:02', 'aa:bb:cc:dd:ee:03'],
  anchor: null,
  fixes: {
    'wifi:aa:bb:cc:dd:ee:02': { lat: 47.4, lon: -122.4, radiusM: 40 },
    'wifi:aa:bb:cc:dd:ee:03': { lat: 47.3, lon: -122.3, radiusM: 8 },
  },
  spots: [{ lat: 47.9, lon: -122.9, rssi: -30 }],
})
assert.equal(fixed?.lat, 47.3)

const hall = layoutVolume({
  phone: storyPhone,
  siteFloor: 4,
  shell: { lat: origin.lat, lon: origin.lon, widthM: 40, depthM: 12, bearingDeg: 90 },
  radios: [],
  rooms: [{
    id: 'hall',
    label: 'Hall',
    lat: origin.lat,
    lon: origin.lon,
    widthM: 8,
    depthM: 20,
    relativeM: 12,
    rssi: -40,
    marks: [
      { id: 'desk', label: 'Desk', role: 'object', distanceM: 100 },
      { id: 'walker', label: 'Walker', role: 'person', distanceM: 1 },
    ],
  }],
  track: [],
})
const hallRoom = hall.rooms[0]
assert.ok(hallRoom)
assert.equal(hallRoom.floor, 4)
assert.equal(hallRoom.y, floorCenterM(4))
assert.equal(hallRoom.bearingDeg, 90)
assert.equal(hallRoom.widthM, 20)
assert.equal(hallRoom.depthM, 8)
assert.equal(hallRoom.heightM, STORY_M)
const desk = hallRoom.marks.find((mark) => mark.id === 'desk')
const walker = hallRoom.marks.find((mark) => mark.id === 'walker')
assert.equal(desk?.role, 'object')
assert.equal(walker?.role, 'person')
const theta = ((90 - hallRoom.bearingDeg) * Math.PI) / 180
for (const mark of hallRoom.marks) {
  const dx = mark.x - hallRoom.x
  const dz = mark.z - hallRoom.z
  const localX = dx * Math.cos(theta) - dz * Math.sin(theta)
  const localZ = dx * Math.sin(theta) + dz * Math.cos(theta)
  assert.ok(Math.abs(localX) <= hallRoom.widthM / 2 + 0.01)
  assert.ok(Math.abs(localZ) <= hallRoom.depthM / 2 + 0.01)
}
assert.ok(hall.plates.some((plate) => plate.floor === 4))
