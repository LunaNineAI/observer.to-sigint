import assert from 'node:assert/strict'
import { latestSeen, quietLabel, shortWhen } from '../../shared/seen.js'

const now = new Date('2026-12-05T19:00:00.000Z')
const today = '2026-12-05T15:42:00.000Z'
const older = '2026-01-03T00:00:00.000Z'

assert.equal(latestSeen([older, today, null, 'not-a-date']), today)
assert.equal(latestSeen([today, older]), today)
assert.equal(latestSeen([null, '', 'not-a-date']), null)
assert.equal(latestSeen([]), null)

assert.equal(quietLabel('Cafe', true, today, now), 'Cafe')
assert.equal(quietLabel('Cafe', false, null, now), 'Cafe')
assert.equal(quietLabel('Cafe', false, 'not-a-date', now), 'Cafe')
assert.equal(quietLabel('Cafe', false, today, now), `Cafe · last seen ${shortWhen(today, now).short}`)
assert.equal(quietLabel('Cafe · joined', false, older, now), `Cafe · joined · last seen ${shortWhen(older, now).short}`)
assert.notEqual(shortWhen(today, now).short, shortWhen(older, now).short)
