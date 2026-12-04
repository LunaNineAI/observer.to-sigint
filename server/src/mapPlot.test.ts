import assert from 'node:assert/strict'
import { haversineMeters } from '../../shared/geo.js'
import { latLonFromEastNorth } from '../../shared/height.js'
import { staticPlace } from '../../shared/mobility.js'
import { placeAround, rangeDrawPoint, signalPlace } from '../../shared/stationary.js'

const bssid = 'aa:bb:cc:dd:ee:21'

const heardOnly = staticPlace([{
  bestLat: null,
  bestLon: null,
  lastSeen: '2026-01-02T00:00:00.000Z',
  lastLat: 47.62,
  lastLon: -122.35,
}])
assert.equal(heardOnly?.lat, 47.62)
assert.equal(heardOnly?.lon, -122.35)

const stored = staticPlace([{
  bestLat: 47.5,
  bestLon: -122.2,
  lastSeen: '2026-01-02T00:00:00.000Z',
  lastLat: 47.62,
  lastLon: -122.35,
}])
assert.equal(stored?.lat, 47.5)
assert.equal(stored?.lon, -122.2)

const latest = staticPlace([
  { bestLat: null, bestLon: null, lastSeen: '2026-01-01T00:00:00.000Z', lastLat: 47.1, lastLon: -122.1 },
  { bestLat: null, bestLon: null, lastSeen: '2026-01-03T00:00:00.000Z', lastLat: 47.63, lastLon: -122.36 },
])
assert.equal(latest?.lat, 47.63)
assert.equal(latest?.lon, -122.36)
assert.equal(staticPlace([{ bestLat: null, bestLon: null, lastSeen: '2026-01-01T00:00:00.000Z', lastLat: null, lastLon: null }]), null)

const origin = { lat: 47.621, lon: -122.351 }
const kept = { lat: 47.62, lon: -122.35, fix: { lat: 47.62, lon: -122.35, radiusM: 8 }, distanceM: 4, anchored: false, moving: false }
const unmoved = placeAround(kept, null, bssid, -50)
assert.equal(unmoved?.lat, kept.lat)
assert.equal(unmoved?.lon, kept.lon)
assert.equal(kept.fix?.radiusM, 8)

const moved = placeAround(kept, origin, bssid, -50)
const expectedMove = signalPlace(origin, bssid, -50)
assert.equal(moved?.lat, expectedMove?.lat)
assert.equal(moved?.lon, expectedMove?.lon)
assert.equal(moved?.fix, null)
assert.equal(kept.lat, 47.62)

const anchorPin = { lat: 47.61, lon: -122.34, fix: null, distanceM: null, anchored: true, moving: false }
const stayed = placeAround(anchorPin, origin, bssid, -40)
assert.equal(stayed?.lat, 47.61)
assert.equal(stayed?.anchored, true)

const drawn = placeAround(null, origin, bssid, -55)
const expected = signalPlace(origin, bssid, -55)
assert.ok(expected)
assert.equal(drawn?.lat, expected.lat)
assert.equal(drawn?.lon, expected.lon)
assert.equal(drawn?.fix, null)
assert.equal(drawn?.anchored, false)
assert.ok(haversineMeters(origin.lat, origin.lon, drawn?.lat ?? 0, drawn?.lon ?? 0) <= 30)
assert.equal(placeAround(null, null, bssid, -55), null)

const far = { lat: 47.7, lon: -122.35 }
const live = rangeDrawPoint({
  broadcasting: true,
  anchored: false,
  saved: far,
  origin,
  radiusM: 91.4,
  id: bssid,
  rssi: -50,
})
assert.ok(live)
assert.ok(haversineMeters(origin.lat, origin.lon, live.lat, live.lon) <= 30)
assert.ok(haversineMeters(far.lat, far.lon, live.lat, live.lon) > 30)
const pinned = rangeDrawPoint({
  broadcasting: true,
  anchored: true,
  saved: far,
  origin,
  radiusM: 91.4,
  id: bssid,
  rssi: -40,
})
assert.equal(pinned?.lat, far.lat)
assert.equal(pinned?.lon, far.lon)
assert.equal(rangeDrawPoint({
  broadcasting: false,
  anchored: false,
  saved: far,
  origin,
  radiusM: 91.4,
  id: bssid,
  rssi: -50,
}), null)
const near = latLonFromEastNorth(origin.lat, origin.lon, 10, 0)
const quiet = rangeDrawPoint({
  broadcasting: false,
  anchored: false,
  saved: near,
  origin,
  radiusM: 91.4,
  id: bssid,
  rssi: -70,
})
assert.equal(quiet?.lat, near.lat)
assert.equal(quiet?.lon, near.lon)
