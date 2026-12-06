import assert from 'node:assert/strict'
import { addPostalCode, placeCovers, postalLabel, samePostalCell } from '../../shared/postal.js'
import { elevationFrom, postalAreaCode, postalAreaQuery, postalCodeFrom } from './geocode.js'
import { buildingFromOverpass, ringContains, shellStoryM } from '../../shared/building.js'
import { latLonFromEastNorth, STORY_M } from '../../shared/height.js'

assert.equal(elevationFrom({ elevation: [56.04] }), 56)
assert.equal(elevationFrom({ elevation: [56.05] }), 56.1)
assert.equal(elevationFrom({ elevation: [-10.04] }), -10)
assert.equal(elevationFrom({ elevation: [] }), null)
assert.equal(elevationFrom({ elevation: ['56'] }), null)
assert.equal(elevationFrom({ elevation: [Number.NaN] }), null)
assert.equal(elevationFrom({}), null)
assert.equal(elevationFrom(null), null)

assert.equal(postalCodeFrom({ address: { postcode: '98109' } }), '98109')
assert.equal(postalCodeFrom({ address: { postcode: '  SW1A  1AA ' } }), 'SW1A 1AA')
assert.equal(postalCodeFrom({ address: {} }), null)
assert.equal(postalCodeFrom({ address: { postcode: '   ' } }), null)
assert.equal(postalCodeFrom({}), null)
assert.equal(postalCodeFrom(null), null)

assert.equal(postalAreaQuery(36.15, -95.99), '[out:json][timeout:8];is_in(36.150000,-95.990000)->.a;relation(pivot.a)["boundary"="postal_code"];out tags;')
assert.equal(postalAreaQuery(39.6478, -104.9878).includes('80113'), false)
assert.equal(postalAreaQuery(39.6478, -104.9878).includes('Englewood'), false)
assert.throws(() => postalAreaQuery(Number.NaN, -95.99), /coordinate/)
assert.throws(() => postalAreaQuery(91, 0), /coordinate/)
assert.equal(postalAreaCode({
  elements: [{ tags: { boundary: 'postal_code', postal_code: '80113' } }],
}), '80113')
assert.equal(postalAreaCode({
  elements: [
    { tags: { boundary: 'postal_code', postal_code: '80113-1234' } },
    { tags: { boundary: 'postal_code', postal_code: '80113' } },
  ],
}), '80113')
assert.equal(postalAreaCode({
  elements: [
    { tags: { boundary: 'postal_code', postal_code: '80113' } },
    { tags: { boundary: 'postal_code', postal_code: '80110' } },
  ],
}), null)
assert.equal(postalAreaCode({ elements: [{ tags: { boundary: 'postal_code', postal_code: '80113;80110' } }] }), null)
assert.equal(postalAreaCode({ elements: [{ tags: { boundary: 'administrative', postal_code: '80113' } }] }), null)
assert.equal(postalAreaCode(null), null)

assert.deepEqual(addPostalCode(['98109'], '98109'), ['98109'])
assert.deepEqual(addPostalCode(['98109'], ' 98107 '), ['98109', '98107'])
assert.deepEqual(addPostalCode(['98109'], null), ['98109'])
assert.deepEqual(addPostalCode(['98109'], '   '), ['98109'])
assert.deepEqual(addPostalCode(undefined, null), [])

assert.equal(postalLabel(['98109']), 'ZIP 98109')
assert.equal(postalLabel(['98109', '98107-1234']), 'ZIPs 98109, 98107-1234')
assert.equal(postalLabel(['SW1A 1AA']), 'Postal code SW1A 1AA')
assert.equal(postalLabel(['98109', 'SW1A 1AA']), 'Postal codes 98109, SW1A 1AA')
assert.equal(postalLabel([]), null)

assert.equal(samePostalCell(47.6204, -122.3494, 47.6201, -122.3491), true)
assert.equal(samePostalCell(47.6204, -122.3494, 47.6214, -122.3494), false)

const place = { lat: 47.6204, lon: -122.3494 }
assert.equal(placeCovers(place, 47.6201, -122.3491), true)
assert.equal(placeCovers(place, 47.6214, -122.3494), false)
assert.equal(placeCovers({ lat: null, lon: -122.3494 }, 47.6204, -122.3494), false)
assert.equal(placeCovers({}, 47.6204, -122.3494), false)
assert.equal(placeCovers(null, 47.6204, -122.3494), false)

const corner = { lat: 47.62, lon: -122.35 }
const ring = [
  latLonFromEastNorth(corner.lat, corner.lon, 0, 0),
  latLonFromEastNorth(corner.lat, corner.lon, 40, 0),
  latLonFromEastNorth(corner.lat, corner.lon, 40, 10),
  latLonFromEastNorth(corner.lat, corner.lon, 0, 10),
]
const inside = latLonFromEastNorth(corner.lat, corner.lon, 20, 5)
const building = buildingFromOverpass(inside.lat, inside.lon, {
  elements: [{
    type: 'way',
    tags: {
      building: 'yes',
      'addr:housenumber': '10',
      'addr:street': 'Pine Street',
      'building:levels': '2',
      height: '8',
    },
    geometry: ring,
  }],
})
assert.ok(building)
assert.equal(building?.address, '10 Pine Street')
assert.equal(building?.levels, 2)
assert.equal(building?.heightM, 8)
assert.ok(Math.abs((building?.widthM ?? 0) - 40) < 1)
assert.ok(Math.abs((building?.depthM ?? 0) - 10) < 1)
assert.ok(Math.abs((building?.bearingDeg ?? 0) - 90) < 1)
assert.equal(ringContains(inside.lat, inside.lon, ring), true)
assert.equal(buildingFromOverpass(inside.lat, inside.lon, { elements: [] }), null)
assert.ok(shellStoryM({ heightM: 8, levels: 2 }) >= STORY_M)
assert.ok(shellStoryM({ heightM: 30, levels: 2 }) > STORY_M)
