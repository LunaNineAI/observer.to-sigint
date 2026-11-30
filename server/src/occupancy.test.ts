import assert from 'node:assert/strict'
import { emptySettings, judgeOccupancy, type BodySnapshot, type DroneSnapshot, type OccupantPlace, type OccupantRoom } from '../../shared/occupancy.js'
import { occupancyFixture } from '../../shared/occupancyFixture.js'

const place: OccupantPlace = {
  orgId: 'org-1',
  orgName: 'Firm',
  siteId: 'site-1',
  siteName: 'Office',
  boundary: { kind: 'radius', lat: 47.62, lon: -122.35, radiusM: 150 },
}

const room: OccupantRoom = {
  id: 'room-1',
  siteId: 'site-1',
  name: 'Server room',
  nodeIds: [1],
  roster: { human: 2, pet: 0, robot: 0, drone: 0 },
  alertOnUnknown: true,
  hours: null,
}

function body(count: number, extras: Partial<BodySnapshot> = {}): BodySnapshot {
  return {
    roomId: room.id,
    class: 'human',
    count,
    confidence: 'medium',
    nodeIds: [1],
    calibrated: true,
    interference: false,
    ...extras,
  }
}

const at = '2026-11-30T18:00:00.000Z'
const now = new Date(at)

const quiet = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [body(2)],
  drones: [],
  settings: emptySettings(),
})
assert.equal(quiet.length, 0)

const third = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [body(3)],
  drones: [],
  settings: emptySettings(),
})
assert.equal(third.length, 1)
assert.match(third[0]?.detail ?? '', /Server room/)
assert.equal(third[0]?.roomName, 'Server room')
assert.equal(third[0]?.count, 3)

const lobby: OccupantRoom = { ...room, id: 'room-2', name: 'Lobby' }
const split = [body(2), body(2, { roomId: lobby.id })]
const buildingCap = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room, lobby],
  bodies: split,
  drones: [],
  settings: { ...emptySettings(), siteCaps: { 'site-1': { human: 3, pet: 0, robot: 0, drone: 0 } } },
})
assert.equal(buildingCap.length, 1)
assert.equal(buildingCap[0]?.roomId, null)
assert.match(buildingCap[0]?.detail ?? '', /Office/)
assert.match(buildingCap[0]?.detail ?? '', /building roster/)

const orgCap = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room, lobby],
  bodies: split,
  drones: [],
  settings: { ...emptySettings(), orgCap: { human: 3, pet: 0, robot: 0, drone: 0 } },
})
assert.equal(orgCap.length, 1)
assert.match(orgCap[0]?.detail ?? '', /organization roster/)

const drone: DroneSnapshot = {
  siteId: null,
  roomId: 'room-1',
  aircraftId: 'DRONE123',
  lat: 47.6201,
  lon: -122.3501,
  altitudeM: 100,
  speedMps: 2,
  channel: 149,
  widthMhz: 80,
  confidence: 'medium',
  heardAtMac: false,
  id: null,
}
const broadcast = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [],
  drones: [drone],
  settings: emptySettings(),
})
assert.equal(broadcast.length, 1)
assert.equal(broadcast[0]?.roomId, null)
assert.equal(broadcast[0]?.detail, 'a drone broadcast at this position')
assert.equal(broadcast[0]?.lat?.toFixed(4), '47.6201')
assert.equal(broadcast[0]?.orgId, 'org-1')
assert.equal(broadcast[0]?.siteId, 'site-1')
assert.equal(broadcast[0]?.channel, 149)

const outside = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [],
  drones: [{ ...drone, lat: 40, lon: -70 }],
  settings: emptySettings(),
})
assert.equal(outside.length, 0)

const heard = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [],
  drones: [{
    ...drone,
    lat: null,
    lon: null,
    aircraftId: null,
    heardAtMac: true,
    siteId: 'site-1',
    confidence: 'low',
    channel: 149,
    widthMhz: 80,
  }],
  settings: emptySettings(),
})
assert.equal(heard[0]?.detail, 'a drone radio heard at this Mac')
assert.equal(heard[0]?.roomId, null)

const capped = judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [],
  drones: [drone],
  settings: { ...emptySettings(), orgCap: { human: 10, pet: 10, robot: 10, drone: 0 } },
})
assert.equal(capped.length, 1)
assert.equal(capped[0]?.orgId, 'org-1')

assert.equal(judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [body(4, { calibrated: false })],
  drones: [],
  settings: emptySettings(),
}).length, 0)
assert.equal(judgeOccupancy({
  observedAt: at,
  now,
  places: [place],
  rooms: [room],
  bodies: [body(4, { interference: true })],
  drones: [],
  settings: emptySettings(),
}).length, 0)

const closed = judgeOccupancy({
  observedAt: '2026-11-30T03:00:00.000Z',
  now: new Date('2026-11-30T03:00:00.000Z'),
  places: [place],
  rooms: [{ ...room, roster: { ...room.roster, human: 2 }, hours: { startMinute: 9 * 60, endMinute: 17 * 60 } }],
  bodies: [body(1)],
  drones: [],
  settings: emptySettings(),
})
assert.equal(closed.length, 1)

const fixture = occupancyFixture()
const text = JSON.stringify(fixture)
assert.equal(/heart|breathing|pose|person-count|person count/i.test(text), false)
assert.match(fixture.tracks[0]?.detail ?? '', /Server room/)
assert.match(fixture.tracks[1]?.channel ?? '', /149/)

console.log('occupancy checks passed')
