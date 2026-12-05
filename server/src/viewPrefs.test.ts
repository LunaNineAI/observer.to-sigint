import assert from 'node:assert/strict'
import { securitiesInCatalog } from '../../shared/sites.js'
import { headlessFrom, mapPrefFrom, rangePrefFrom, readMapPref, readRangePref, writeMapFilters, writeRangeFilters } from '../../src/viewPrefs.ts'

assert.equal(headlessFrom('1'), true)
assert.equal(headlessFrom(null), false)
assert.equal(headlessFrom('true'), false)
assert.equal(headlessFrom('0'), false)
assert.deepEqual(securitiesInCatalog(['wpa3', 'nope' as 'wpa3', 'enterprise', 'wpa3', null]), ['wpa3', 'enterprise'])
assert.deepEqual(securitiesInCatalog([]), [])

const range = rangePrefFrom({
  hidden: ['wpa3', 'not-a-label', 'wpa3'],
  kinds: ['wifi', 'cell'],
  motion: ['static'],
  showQuiet: false,
  showReach: true,
  showSites: false,
  camera: { radius: 12, phi: 1, theta: 0.2, pan: [1, 2, 3] },
})
assert.deepEqual(range.hidden, ['wpa3'])
assert.deepEqual(range.kinds, ['wifi', 'cell'])
assert.deepEqual(range.motion, ['static'])
assert.equal(range.showQuiet, false)
assert.equal(range.showReach, true)
assert.equal(range.showSites, false)
assert.equal(range.camera?.radius, 12)

assert.deepEqual(rangePrefFrom({ kinds: ['nope'], hidden: 'wpa3', showSites: 'yes' }).kinds, ['wifi', 'bluetooth', 'gps', 'cell'])
assert.deepEqual(rangePrefFrom({ kinds: ['nope'], hidden: 'wpa3', showSites: 'yes' }).hidden, [])
assert.equal(rangePrefFrom({ kinds: ['nope'], hidden: 'wpa3', showSites: 'yes' }).showSites, true)
assert.equal(rangePrefFrom({ kinds: ['wifi', 'x'.repeat(40)] }).kinds.length, 4)
assert.deepEqual(rangePrefFrom(null).kinds, ['wifi', 'bluetooth', 'gps', 'cell'])
assert.equal(rangePrefFrom(null).showReach, false)

const map = mapPrefFrom({
  kinds: ['bluetooth'],
  hidden: ['open', 'enterprise'],
  showReach: false,
  showQuiet: true,
}, false)
assert.deepEqual(map.kinds, ['bluetooth'])
assert.deepEqual(map.hidden, ['open', 'enterprise'])
assert.equal(map.showReach, false)
assert.equal(map.showSites, false)
assert.equal(mapPrefFrom({ showSites: true }, false).showSites, true)
assert.equal(mapPrefFrom({}, false).showReach, true)
assert.equal(mapPrefFrom(null, false).showSites, true)
assert.deepEqual(mapPrefFrom({ hidden: ['<script>', 'wep'] }, true).hidden, ['wep'])

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => { memory.set(key, value) },
    removeItem: (key: string) => { memory.delete(key) },
    clear: () => { memory.clear() },
    key: () => null,
    get length() { return memory.size },
  },
})

memory.set('observer.siteOverlay', '0')
memory.set('observer.view.map', JSON.stringify({ kinds: ['wifi'], follow: true }))
assert.equal(readMapPref().showSites, false)
assert.equal(readMapPref().showReach, true)
assert.deepEqual(readMapPref().kinds, ['wifi'])

writeMapFilters({
  kinds: ['wifi', 'cell'],
  hidden: ['wpa2'],
  motion: ['moving'],
  showQuiet: false,
  showReach: true,
  showSites: true,
})
assert.equal(readMapPref().showSites, true)
assert.deepEqual(readMapPref().hidden, ['wpa2'])
assert.equal(readMapPref().showQuiet, false)

memory.set('observer.view.range', 'x'.repeat(16001))
assert.equal(readRangePref().showReach, false)
assert.deepEqual(readRangePref().kinds, ['wifi', 'bluetooth', 'gps', 'cell'])

writeRangeFilters({
  hidden: ['enterprise'],
  kinds: ['gps'],
  motion: ['static', 'moving'],
  showQuiet: true,
  showReach: true,
  showSites: false,
})
const storedRange = readRangePref()
assert.deepEqual(storedRange.hidden, ['enterprise'])
assert.deepEqual(storedRange.kinds, ['gps'])
assert.equal(storedRange.showReach, true)
assert.equal(storedRange.showSites, false)
