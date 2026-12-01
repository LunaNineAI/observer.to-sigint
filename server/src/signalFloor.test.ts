import assert from 'node:assert/strict'
import { STORY_M } from '../../shared/height.js'
import { distanceFromRssi } from '../../shared/pathloss.js'
import { signalFloor } from '../../shared/signalFloor.js'

const phone = { altitudeM: null, verticalAccuracyM: null, relativeM: 12 }
const same = signalFloor({
  siteFloor: 4,
  phone,
  radio: { altitudeM: null, verticalAccuracyM: null, relativeM: 12 },
  horizontalM: 2,
  rssi: -40,
  ground: null,
})
assert.equal(same.floor, 4)
assert.equal(same.source, 'altitude')

const dropped = signalFloor({
  siteFloor: 4,
  phone,
  radio: { altitudeM: null, verticalAccuracyM: null, relativeM: 12 - STORY_M },
  horizontalM: 2,
  rssi: -40,
  ground: null,
})
assert.equal(dropped.floor, 3)
assert.equal(dropped.source, 'altitude')

const groundFloor = signalFloor({
  siteFloor: 1,
  phone: { altitudeM: null, verticalAccuracyM: null, relativeM: null },
  radio: { altitudeM: null, verticalAccuracyM: null, relativeM: null },
  horizontalM: 2,
  rssi: -90,
  ground: null,
})
assert.equal(groundFloor.floor, 1)
assert.equal(groundFloor.source, 'rssi')
assert.ok(distanceFromRssi(-90, null) > STORY_M)

const strong = signalFloor({
  siteFloor: 4,
  phone: { altitudeM: 20, verticalAccuracyM: 30, relativeM: null },
  radio: { altitudeM: 20, verticalAccuracyM: 30, relativeM: null },
  horizontalM: 2,
  rssi: -40,
  ground: 0,
})
assert.equal(strong.floor, 4)
assert.equal(strong.source, 'rssi')

const uncertain = signalFloor({
  siteFloor: 4,
  phone: { altitudeM: 20, verticalAccuracyM: 30, relativeM: null },
  radio: { altitudeM: 20, verticalAccuracyM: 30, relativeM: null },
  horizontalM: 2,
  rssi: -90,
  ground: 0,
})
assert.equal(uncertain.floor, 3)
assert.equal(uncertain.source, 'rssi')

console.log('signal floor checks passed')
