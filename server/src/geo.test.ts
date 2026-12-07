import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { addPostalCode, placeCovers, postalLabel, samePostalCell } from '../../shared/postal.js'
import { buildingFromStructures, censusPlaceFrom, elevationFrom, roadNamesFrom, tigerLayerId, zctaFromQuery } from './geocode.js'
import { buildingFromOverpass, ringContains, shellStoryM } from '../../shared/building.js'
import { latLonFromEastNorth, STORY_M } from '../../shared/height.js'

assert.equal(elevationFrom({ value: '1630.126464844' }), 1630.1)
assert.equal(elevationFrom({ value: 56.05 }), 56.1)
assert.equal(elevationFrom({ value: -10.04 }), -10)
assert.equal(elevationFrom({ value: -1000000 }), null)
assert.equal(elevationFrom({ value: 'nope' }), null)
assert.equal(elevationFrom({ elevation: [56] }), null)
assert.equal(elevationFrom({}), null)
assert.equal(elevationFrom(null), null)

assert.deepEqual(censusPlaceFrom({
  result: {
    geographies: {
      States: [{ STUSAB: 'CO', NAME: 'Colorado' }],
      'Incorporated Places': [{ BASENAME: 'Englewood' }],
    },
  },
}), { state: 'CO', stateName: 'Colorado', locality: 'Englewood' })
assert.equal(censusPlaceFrom({ result: { geographies: { States: [{ STUSAB: 'CO' }, { STUSAB: 'TX' }] } } }).state, null)
assert.equal(censusPlaceFrom(null).locality, null)

assert.equal(zctaFromQuery({
  features: [{ attributes: { ZCTA5: '80113', GEOID: '80113', BASENAME: '80113' } }],
}), '80113')
assert.equal(zctaFromQuery({
  features: [{ attributes: { ZCTA5: '80113' } }, { attributes: { ZCTA5: '80110' } }],
}), null)
assert.equal(zctaFromQuery({ error: { code: 400 }, features: [{ attributes: { ZCTA5: '80113' } }] }), null)
assert.equal(zctaFromQuery(null), null)

assert.equal(tigerLayerId({
  layers: [
    { id: 2, name: '2020 Census ZIP Code Tabulation Areas' },
    { id: 3, name: '2020 Census ZIP Code Tabulation Areas Labels' },
    { id: 8, name: 'Local Roads' },
  ],
}, 'zcta'), 2)
assert.equal(tigerLayerId({
  layers: [
    { id: 7, name: 'Local Roads 72k scale' },
    { id: 8, name: 'Local Roads' },
  ],
}, 'roads'), 8)
assert.equal(tigerLayerId({
  layers: [
    { id: 2, name: '2020 Census ZIP Code Tabulation Areas' },
    { id: 4, name: '2010 Census ZIP Code Tabulation Areas' },
  ],
}, 'zcta'), null)
assert.equal(tigerLayerId({ error: true, layers: [{ id: 2, name: '2020 Census ZIP Code Tabulation Areas' }] }, 'zcta'), null)

assert.deepEqual(roadNamesFrom({
  features: [
    { attributes: { NAME: 'S Broadway' } },
    { attributes: { NAME: 'E Kenyon Ave' } },
    { attributes: { NAME: '<b>Nope</b>' } },
    { attributes: { NAME: 'S Broadway' } },
  ],
}), ['S Broadway', 'E Kenyon Ave'])

const structure = buildingFromStructures(39.6503, -104.9861, {
  features: [{
    attributes: { PROP_ADDR: '3760 S Lincoln St', HEIGHT: 40 },
    geometry: {
      rings: [[
        [-104.9862, 39.6502],
        [-104.986, 39.6502],
        [-104.986, 39.6504],
        [-104.9862, 39.6504],
        [-104.9862, 39.6502],
      ]],
    },
  }],
})
assert.equal(structure?.address, '3760 S Lincoln St')
assert.equal(structure?.heightM, 12.2)
assert.equal(buildingFromStructures(39.6503, -104.9861, { features: [] }), null)

const geocodeSource = readFileSync(new URL('./geocode.ts', import.meta.url), 'utf8')
assert.equal(/overpass-api|nominatim|open-meteo|openstreetmap\.org|\[out:json\]/i.test(geocodeSource), false)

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
