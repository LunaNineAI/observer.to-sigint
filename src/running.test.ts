import assert from 'node:assert/strict'
import { pageStartedAt, runningLabel, runningSince } from './running'

const now = Date.parse('2026-12-08T05:00:00.000Z')
const fallback = now - 30_000

assert.equal(runningLabel(0), '0:00')
assert.equal(runningLabel(8_000), '0:08')
assert.equal(runningLabel(4 * 60_000 + 8_000), '4:08')
assert.equal(runningLabel(59_900), '0:59')
assert.equal(runningLabel(61_000), '1:01')
assert.equal(runningLabel(3_600_000), '1:00:00')
assert.equal(runningLabel(2 * 3_600_000 + 4 * 60_000 + 8_000), '2:04:08')
assert.equal(runningLabel(10 * 3_600_000), '10:00:00')
assert.equal(runningLabel(-1), '0:00')
assert.equal(runningLabel(Number.NaN), '0:00')

assert.equal(runningSince(now, now - 5_000, fallback), now - 5_000)
assert.equal(runningSince(now, now + 2_000, fallback), now + 2_000)
assert.equal(runningSince(now, now + 2_001, fallback), fallback)
assert.equal(runningSince(now, 0, fallback), fallback)
assert.equal(runningSince(now, -1, fallback), fallback)
assert.equal(runningSince(now, Number.NaN, fallback), fallback)
assert.equal(runningSince(now, Number.POSITIVE_INFINITY, fallback), fallback)
assert.equal(runningSince(now, undefined, fallback), fallback)
assert.equal(runningSince(now, '2026-12-08T05:00:00.000Z', fallback), fallback)
assert.equal(runningSince(Number.NaN, now - 5_000, fallback), fallback)

assert.equal(Number.isFinite(pageStartedAt), true)
assert.equal(pageStartedAt > 0, true)
assert.equal(pageStartedAt <= Date.now() + 2_000, true)
