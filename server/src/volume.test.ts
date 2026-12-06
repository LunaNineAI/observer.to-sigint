import assert from 'node:assert/strict'
import { latLonFromEastNorth, STORY_M } from '../../shared/height.js'
import { distanceFromRssi } from '../../shared/pathloss.js'
import { floorCenterM } from '../../shared/signalFloor.js'
import { compactScan, thinTrack, trackFixFrom } from '../../shared/replay.js'
import { bearingDeg } from '../../shared/stationary.js'
import { beyondLocalFrame, layoutVolume, locatingSensorCount, MIN_LOCATING_SENSORS, radioPoint, volumePoseHolds, withLocatingPicture, type VolumeLayout, type VolumeRoom } from '../../shared/volume.js'
import type { TravelSample } from '../../shared/travel.js'
import type { ScenePing } from '../../shared/types.js'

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
assert.equal(desk, undefined)
assert.equal(walker?.role, 'person')
assert.ok(walker)
assert.ok(Math.abs(Math.hypot(walker.x - hallRoom.x, walker.z - hallRoom.z) - 1) < 0.05)
assert.ok(hall.plates.some((plate) => plate.floor === 4))

const deskId = 'aa:bb:cc:dd:ee:10'
const lampId = 'aa:bb:cc:dd:ee:11'
function hop(seconds: number, readings: Record<string, number>): ScenePing {
  return {
    observedAt: at(seconds),
    lat: origin.lat,
    lon: origin.lon,
    speedMps: 0,
    wifiOn: true,
    bluetoothOn: false,
    cellOn: false,
    networks: Object.entries(readings).map(([bssid, rssi]) => ({ bssid, ssid: 'Desk', rssi })),
    devices: [],
    cells: [],
  }
}
function unlocated(id: string, rssi: number) {
  return {
    id: `wifi:${id}`,
    label: id,
    rssi,
    security: 'wpa2' as const,
    lat: null,
    lon: null,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    kind: 'wifi' as const,
    bssids: [id],
  }
}
const dwell = [
  hop(0, { [deskId]: -80, [lampId]: -70 }),
  hop(3, { [deskId]: -82 }),
  hop(6, { [deskId]: -78, [lampId]: -72 }),
]
const seated = { lat: origin.lat, lon: origin.lon, altitudeM: null, verticalAccuracyM: null, relativeM: null }
const both = layoutVolume({
  phone: seated,
  radios: [unlocated(deskId, -78), unlocated(lampId, -72)],
  rooms: [],
  track: [],
  samples: dwell,
})
const flickered = layoutVolume({
  phone: seated,
  radios: [unlocated(deskId, -81)],
  rooms: [],
  track: [],
  samples: dwell,
})
const deskSphere = both.spheres.find((sphere) => sphere.id === `wifi:${deskId}`)
const lampSphere = both.spheres.find((sphere) => sphere.id === `wifi:${lampId}`)
const flickeredSphere = flickered.spheres.find((sphere) => sphere.id === `wifi:${deskId}`)
assert.ok(deskSphere && lampSphere && flickeredSphere)
assert.ok(Math.abs(deskSphere.x - flickeredSphere.x) < 0.05)
assert.ok(Math.abs(deskSphere.z - flickeredSphere.z) < 0.05)
const heldRange = distanceFromRssi(Math.round(-80 / 6) * 6, null)
const radians = (bearingDeg(deskId) * Math.PI) / 180
assert.ok(Math.abs(deskSphere.x - Math.sin(radians) * heldRange) < 0.05)
assert.ok(Math.abs(deskSphere.z - (-Math.cos(radians) * heldRange)) < 0.05)
assert.ok(Math.hypot(lampSphere.x - deskSphere.x, lampSphere.z - deskSphere.z) > 0.5)
const climbed = layoutVolume({
  phone: seated,
  radios: [unlocated(deskId, -60)],
  rooms: [],
  track: [],
  samples: dwell,
})
const climbedSphere = climbed.spheres.find((sphere) => sphere.id === `wifi:${deskId}`)
assert.ok(climbedSphere)
assert.ok(Math.hypot(climbedSphere.x - deskSphere.x, climbedSphere.z - deskSphere.z) > 0.5)

const lamp = 'b0:00:00:00:00:31'
const apAt = latLonFromEastNorth(origin.lat, origin.lon, 10, 0)
const bleAt = latLonFromEastNorth(origin.lat, origin.lon, 0, 30)
function heardBle(seconds: number, rssi: number, broadcast = false): ScenePing {
  return {
    observedAt: at(seconds),
    lat: origin.lat,
    lon: origin.lon,
    speedMps: 0,
    wifiOn: true,
    bluetoothOn: true,
    cellOn: false,
    networks: [{ bssid: deskId, ssid: 'Desk', rssi: -50 }],
    devices: [{
      address: lamp,
      addressType: 'public',
      name: 'Lamp',
      rssi,
      txPower: -59,
      serviceUuids: [],
      ...(broadcast ? { broadcastLat: 47.2, broadcastLon: -122.2 } : {}),
    }],
    cells: [],
  }
}
const bleRadio = {
  id: `bluetooth:${lamp}`,
  label: 'Lamp',
  rssi: -50,
  security: 'open' as const,
  lat: bleAt.lat,
  lon: bleAt.lon,
  altitudeM: null,
  verticalAccuracyM: null,
  relativeM: null,
  kind: 'bluetooth' as const,
  addresses: [lamp],
}
const apRadio = {
  id: `wifi:${deskId}`,
  label: 'Desk',
  rssi: -50,
  security: 'wpa2' as const,
  lat: apAt.lat,
  lon: apAt.lon,
  altitudeM: null,
  verticalAccuracyM: null,
  relativeM: null,
  kind: 'wifi' as const,
  bssids: [deskId],
}
const deskRoom = {
  id: 'room:desk',
  label: 'Desk',
  lat: apAt.lat,
  lon: apAt.lon,
  widthM: 6,
  depthM: 6,
  originBssid: deskId,
  marks: [{ id: lamp, label: 'Lamp', role: 'object' as const, distanceM: 2 }],
}
const flatBle = [heardBle(0, -50), heardBle(3, -50), heardBle(6, -51)]
const seatedBle = layoutVolume({
  phone: seated,
  radios: [apRadio, bleRadio],
  rooms: [deskRoom],
  track: [],
  samples: flatBle,
})
const looseBle = layoutVolume({
  phone: seated,
  radios: [apRadio, bleRadio],
  rooms: [],
  track: [],
  samples: flatBle,
})
const seatedAp = seatedBle.spheres.find((sphere) => sphere.id === apRadio.id)
const seatedLamp = seatedBle.spheres.find((sphere) => sphere.id === bleRadio.id)
const looseLamp = looseBle.spheres.find((sphere) => sphere.id === bleRadio.id)
assert.ok(seatedAp && seatedLamp && looseLamp)
assert.ok(Math.hypot(seatedLamp.x - seatedAp.x, seatedLamp.z - seatedAp.z) < 3)
assert.ok(Math.hypot(seatedLamp.x - seatedAp.x, seatedLamp.z - seatedAp.z) > 0.4)
assert.ok(Math.hypot(seatedLamp.x - looseLamp.x, seatedLamp.z - looseLamp.z) > 5)
const climbingBle = [heardBle(0, -70), heardBle(3, -60), heardBle(6, -50)]
const walkedBle = layoutVolume({
  phone: seated,
  radios: [apRadio, bleRadio],
  rooms: [deskRoom],
  track: [],
  samples: climbingBle,
})
const walkedAlone = layoutVolume({
  phone: seated,
  radios: [apRadio, bleRadio],
  rooms: [],
  track: [],
  samples: climbingBle,
})
const walkedLamp = walkedBle.spheres.find((sphere) => sphere.id === bleRadio.id)
const walkedLoose = walkedAlone.spheres.find((sphere) => sphere.id === bleRadio.id)
assert.ok(walkedLamp && walkedLoose)
assert.equal(walkedLamp.x, walkedLoose.x)
assert.equal(walkedLamp.z, walkedLoose.z)
const announced = layoutVolume({
  phone: seated,
  radios: [apRadio, bleRadio],
  rooms: [deskRoom],
  track: [],
  samples: [heardBle(0, -50, true), heardBle(3, -50, true), heardBle(6, -51, true)],
})
const announcedLamp = announced.spheres.find((sphere) => sphere.id === bleRadio.id)
assert.ok(announcedLamp)
assert.equal(announcedLamp.x, looseLamp.x)
assert.equal(announcedLamp.z, looseLamp.z)
assert.equal(beyondLocalFrame({ x: 316, z: 0 }, { x: 0, z: 0 }, 50), true)
assert.equal(beyondLocalFrame({ x: 20, z: 0 }, { x: 0, z: 0 }, 50), false)

function pose(x: number, radiusM = 10): VolumeLayout {
  return {
    origin: { lat: 47, lon: -122 },
    spheres: [{
      id: 'cafe',
      label: 'Cafe',
      rssi: -40,
      security: 'wpa2',
      radiusM,
      floor: null,
      color: '#fff',
      kind: 'wifi',
      x,
      y: 0,
      z: 0,
    }],
    rooms: [],
    plates: [],
    edges: [],
    path: [],
    phone: { x: 0, y: 0, z: 0 },
    storyM: 3,
  }
}
assert.equal(volumePoseHolds(pose(0), pose(0.4)), true)
assert.equal(volumePoseHolds(pose(0), pose(2)), false)
assert.equal(volumePoseHolds(pose(0, 10), pose(0, 12)), false)
assert.equal(volumePoseHolds(pose(0), { ...pose(0), phone: { x: 3, y: 0, z: 0 } }), false)

const bodyRoom: VolumeRoom = {
  id: 'room',
  label: 'Room',
  x: 0,
  y: 0,
  z: 0,
  widthM: 4,
  depthM: 4,
  heightM: 3,
  bearingDeg: 0,
  floor: null,
  enclosure: 'room',
  marks: [
    { id: 'walker', label: 'Walker', x: 1, y: 0, z: 0, role: 'person' },
    { id: 'lamp', label: 'Lamp', x: 2, y: 0, z: 0, role: 'object' },
  ],
  walls: [],
}
const picture: VolumeLayout = {
  origin: null,
  spheres: [],
  rooms: [bodyRoom],
  plates: [],
  edges: [],
  path: [
    { kind: 'walk', points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }] },
    { kind: 'still', points: [{ x: 1, y: 0, z: 0 }, { x: 1.2, y: 0, z: 0 }] },
    { kind: 'drive', points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }] },
    { kind: 'fly', points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 20, z: 0 }] },
  ],
  phone: null,
  storyM: 3,
}
const oneSensor = withLocatingPicture(picture, 1)
assert.deepEqual(oneSensor.path.map((segment) => segment.kind), ['drive', 'fly'])
assert.equal(oneSensor.rooms[0]?.marks.length, 0)
assert.equal(oneSensor.rooms[0]?.id, 'room')
const located = withLocatingPicture(picture, MIN_LOCATING_SENSORS)
assert.equal(located, picture)
assert.equal(located.path.length, 4)
assert.equal(located.rooms[0]?.marks.length, 2)
const now = Date.parse('2026-12-06T00:00:00.000Z')
assert.equal(locatingSensorCount({ localSampler: true, nodes: [], now }), 1)
assert.equal(locatingSensorCount({
  localSampler: true,
  now,
  nodes: [
    { nodeId: 1, heardAt: now - 1_000 },
    { nodeId: 1, heardAt: now - 1_000 },
    { nodeId: 2, heardAt: now - 7_000 },
    { nodeId: 3, heardAt: now - 8_000 },
    { nodeId: 4, heardAt: now - 9_000 },
    { nodeId: 1.5, heardAt: now },
  ],
}), 3)
assert.equal(locatingSensorCount({
  localSampler: false,
  now,
  nodes: [
    { nodeId: 7, heardAt: now },
    { nodeId: 8, heardAt: now },
    { nodeId: 9, heardAt: now },
  ],
}), MIN_LOCATING_SENSORS)
