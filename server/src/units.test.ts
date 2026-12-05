import assert from 'node:assert/strict'
import { boundaryLabel } from '../../shared/sites.js'
import {
  FT_PER_M,
  displayRadius,
  formatCounted,
  formatDistance,
  formatFixedLength,
  formatRawLength,
  formatSpan,
  formatSpeed,
  formatTenthLength,
  parseUnitSystem,
  radiusFromInput,
  radiusInputBounds,
  unitSystemFromBody,
} from '../../shared/units.js'

assert.equal(parseUnitSystem('metric'), 'metric')
assert.equal(parseUnitSystem('imperial'), 'imperial')
assert.equal(parseUnitSystem('Imperial'), null)
assert.equal(parseUnitSystem('metric '), null)
assert.equal(parseUnitSystem('feet'), null)
assert.equal(parseUnitSystem(null), null)
assert.equal(parseUnitSystem(1), null)
assert.equal(parseUnitSystem(['imperial']), null)

assert.equal(unitSystemFromBody({ system: 'imperial' }), 'imperial')
assert.equal(unitSystemFromBody({ system: 'metric', extra: 'no' }), 'metric')
assert.equal(unitSystemFromBody({ system: 'imperial; drop table users' }), null)
assert.equal(unitSystemFromBody({ units: 'imperial' }), null)
assert.equal(unitSystemFromBody('imperial'), null)
assert.equal(unitSystemFromBody(['imperial']), null)
assert.equal(unitSystemFromBody(null), null)
assert.equal(unitSystemFromBody({ system: { toString: () => 'imperial' } }), null)

assert.equal(formatDistance(12, 'metric'), '12 m')
assert.equal(formatDistance(1500, 'metric'), '1.5 km')
assert.equal(formatDistance(0, 'metric'), '0 m')
assert.equal(formatDistance(Number.NaN, 'metric'), '0 m')
assert.equal(formatDistance(150, 'imperial'), '492 ft')
assert.equal(formatDistance(2000, 'imperial'), '1.2 mi')

assert.equal(formatSpan(150), '150 m')
assert.equal(formatSpan(2000), '2000 m')
assert.equal(formatSpan(150, 'imperial'), '492 ft')
assert.equal(formatSpan(2000, 'imperial'), '1.2 mi')
assert.equal(boundaryLabel({ kind: 'radius', lat: 0, lon: 0, radiusM: 150 }), 'Radius 150 m')
assert.equal(boundaryLabel({ kind: 'radius', lat: 0, lon: 0, radiusM: 150 }, 'imperial'), 'Radius 492 ft')
assert.equal(boundaryLabel({ kind: 'radius', lat: 0, lon: 0, radiusM: 2000 }, 'imperial'), 'Radius 1.2 mi')

assert.equal(formatSpeed(10, 'metric'), '10 m/s')
assert.equal(formatSpeed(1.5, 'metric', 1), '1.5 m/s')
assert.equal(formatSpeed(null, 'metric'), 'unknown m/s')
assert.equal(formatSpeed(10, 'imperial'), '22.4 mph')
assert.equal(formatSpeed(null, 'imperial'), 'unknown mph')

assert.equal(formatFixedLength(56.1, 'metric'), '56.1 m')
assert.equal(formatFixedLength(56.1, 'imperial'), `${(56.1 * FT_PER_M).toFixed(1)} ft`)
assert.equal(formatTenthLength(10, 'metric'), '10 m')
assert.equal(formatTenthLength(10.24, 'metric'), '10.2 m')
assert.equal(formatRawLength(12.5, 'metric'), '12.5 m')
assert.equal(formatCounted(3, 'metric'), '3 m')
assert.equal(formatCounted(3, 'imperial'), '10 ft')

const min = 50
const max = 2000
assert.equal(radiusFromInput(150, 'metric', min, max), 150)
assert.equal(radiusFromInput(10, 'metric', min, max), min)
assert.equal(radiusFromInput(9000, 'metric', min, max), max)
assert.equal(radiusFromInput(Number.NaN, 'metric', min, max), min)
const fromFeet = radiusFromInput(492, 'imperial', min, max)
assert.ok(Math.abs(fromFeet - 150) < 0.05, `492 ft is ${fromFeet} m`)
assert.equal(radiusFromInput(100, 'imperial', min, max), min)
assert.equal(radiusFromInput(100000, 'imperial', min, max), max)

const bounds = radiusInputBounds('imperial', min, max)
assert.equal(bounds.min, Math.ceil(min * FT_PER_M))
assert.equal(bounds.max, Math.floor(max * FT_PER_M))
assert.ok(bounds.min / FT_PER_M >= min)
assert.ok(bounds.max / FT_PER_M <= max)
assert.deepEqual(radiusInputBounds('metric', min, max), { min, max })
assert.equal(displayRadius(150, 'metric'), 150)
assert.equal(displayRadius(150, 'imperial'), 492)
const stored = radiusFromInput(displayRadius(150, 'imperial'), 'imperial', min, max)
assert.equal(displayRadius(stored, 'imperial'), 492)

console.log('units checks passed')
