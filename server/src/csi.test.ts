import assert from 'node:assert/strict'
import { CSI_MAGIC, PresenceDetector, classifyBody, parseCsiFrame, splitTracks, trackCount } from '../../shared/csi.js'

function frame(options: {
  magic?: number
  subcarriers?: number
  sequence?: number
  rssi?: number
  flags?: number
  samples?: { i: number; q: number }[]
  truncate?: boolean
}): Uint8Array {
  const subcarriers = options.subcarriers ?? options.samples?.length ?? 8
  const samples = options.samples ?? Array.from({ length: subcarriers }, () => ({ i: 20, q: 0 }))
  const bytes = new Uint8Array(20 + samples.length * 2)
  writeU32(bytes, 0, options.magic ?? CSI_MAGIC)
  bytes[4] = 1
  bytes[5] = 1
  writeU16(bytes, 6, subcarriers)
  writeU32(bytes, 8, 2412)
  writeU32(bytes, 12, options.sequence ?? 1)
  bytes[16] = options.rssi ?? -50
  bytes[17] = -92
  bytes[19] = options.flags ?? 0
  samples.forEach((sample, index) => {
    bytes[20 + index * 2] = sample.i & 0xff
    bytes[20 + index * 2 + 1] = sample.q & 0xff
  })
  return options.truncate ? bytes.slice(0, 24) : bytes
}

function quietSamples(count = 8): { i: number; q: number }[] {
  return Array.from({ length: count }, () => ({ i: 20, q: 0 }))
}

function noisySamples(seed: number, count = 8): { i: number; q: number }[] {
  let state = seed || 1
  return Array.from({ length: count }, () => {
    state = (state * 1664525 + 1013904223) >>> 0
    const angle = ((state % 360) * Math.PI) / 180
    return { i: Math.round(Math.cos(angle) * 20), q: Math.round(Math.sin(angle) * 20) }
  })
}

const valid = parseCsiFrame(frame({}))
assert.ok(valid)
assert.equal(valid?.nodeId, 1)
assert.equal(valid?.subcarriers, 8)
assert.equal(valid?.scoreSamples.length, 8)

assert.equal(parseCsiFrame(frame({ truncate: true })), null)
assert.equal(parseCsiFrame(frame({ magic: 0xc5110004 })), null)

const vitals = new Uint8Array(32)
writeU32(vitals, 0, 0xc5110002)
vitals[13] = 4
assert.equal(parseCsiFrame(vitals), null)

const flagged = frame({
  flags: 0x20,
  samples: [{ i: 1, q: 2 }, { i: 3, q: 4 }, { i: 20, q: 0 }, { i: 20, q: 1 }],
  subcarriers: 4,
})
const parsedFlag = parseCsiFrame(flagged)
assert.equal(parsedFlag?.scoreSamples.length, 2)
assert.equal(parsedFlag?.scoreSamples[0]?.i, 20)

const otherFirst = frame({
  flags: 0x20,
  samples: [{ i: 9, q: 9 }, { i: 8, q: 8 }, { i: 20, q: 0 }, { i: 20, q: 1 }],
  subcarriers: 4,
})
const left = new PresenceDetector()
const right = new PresenceDetector()
let leftScore = 0
let rightScore = 0
for (let index = 0; index < 6; index += 1) {
  const base = [{ i: 20, q: index }, { i: 18, q: 2 }, { i: 12, q: index }, { i: 6, q: 1 }]
  leftScore = left.push(parseCsiFrame(frame({
    flags: 0x20,
    sequence: index + 1,
    samples: [{ i: index, q: 1 }, { i: 2, q: 2 }, ...base.slice(2)],
    subcarriers: 4,
  })) as NonNullable<ReturnType<typeof parseCsiFrame>>).score
  rightScore = right.push(parseCsiFrame(frame({
    flags: 0x20,
    sequence: index + 1,
    samples: [{ i: 50, q: 50 }, { i: 40, q: 3 }, ...base.slice(2)],
    subcarriers: 4,
  })) as NonNullable<ReturnType<typeof parseCsiFrame>>).score
}
assert.equal(leftScore, rightScore)
void otherFirst

function run(detector: PresenceDetector, samples: { i: number; q: number }[], sequence: number, rssi = -50) {
  const parsed = parseCsiFrame(frame({ samples, sequence, rssi }))
  assert.ok(parsed)
  return detector.push(parsed)
}

const quiet = new PresenceDetector()
quiet.startCalibration()
for (let index = 0; index < 39; index += 1) {
  const reading = run(quiet, quietSamples(), index + 1)
  assert.equal(reading.calibrated, false)
  assert.equal(reading.presence, false)
}
assert.equal(run(quiet, quietSamples(), 40).calibrated, false)
assert.equal(run(quiet, noisySamples(3), 41).presence, false)

const spike = new PresenceDetector()
spike.restore({ mean: 0, sigma: 0 })
assert.equal(run(spike, noisySamples(9), 1).presence, false)
for (let index = 0; index < 6; index += 1) assert.equal(run(spike, quietSamples(), index + 2).presence, false)

const sustained = new PresenceDetector()
sustained.restore({ mean: 0, sigma: 0 })
let entered = false
for (let index = 0; index < 16; index += 1) {
  const reading = run(sustained, noisySamples(20 + index), index + 1)
  if (reading.presence) entered = true
}
assert.equal(entered, true)

const interference = new PresenceDetector()
interference.restore({ mean: 0, sigma: 0 })
for (let index = 0; index < 4; index += 1) {
  assert.equal(run(interference, noisySamples(30 + index), index + 1, -40).presence, false)
}
const stepped = run(interference, noisySamples(80), 5, -70)
assert.equal(stepped.interference, true)
assert.equal(stepped.presence, false)

const gap = new PresenceDetector()
gap.restore({ mean: 0, sigma: 0 })
for (let index = 0; index < 16; index += 1) run(gap, noisySamples(40 + index), index + 1)
const held = run(gap, quietSamples(), 40)
assert.equal(held.loss, true)
assert.equal(held.presence, true)

const cleared = new PresenceDetector()
cleared.restore({ mean: 0, sigma: 0 })
for (let index = 0; index < 16; index += 1) run(cleared, noisySamples(50 + index), index + 1)
let still = true
for (let index = 0; index < 24; index += 1) still = run(cleared, quietSamples(), index + 17).presence
assert.equal(still, false)

const gait = Array.from({ length: 64 }, (_, index) => Math.sin((2 * Math.PI * index) / 20))
assert.equal(classifyBody(gait, 20, false).class, 'human')
const burst = Array.from({ length: 64 }, (_, index) => 0.15 * Math.sin((2 * Math.PI * 4 * index) / 20))
assert.equal(classifyBody(burst, 20, false).class, 'pet')
const mixed = Array.from({ length: 64 }, (_, index) => (
  0.2 * Math.sin((2 * Math.PI * index) / 20) + 0.2 * Math.sin((2 * Math.PI * 4 * index) / 20)
))
assert.equal(classifyBody(mixed, 20, false).class, 'unknown')
const smooth = Array.from({ length: 64 }, () => 0.01)
assert.equal(classifyBody(smooth, 20, true).class, 'robot')
assert.notEqual(classifyBody(gait, 20, false).class, 'drone')

const split = splitTracks([
  { active: true, cadenceHz: 1 },
  { active: true, cadenceHz: 2.2 },
])
assert.equal(trackCount(split), 2)
assert.equal(trackCount(splitTracks([{ active: true, cadenceHz: 1 }, { active: true, cadenceHz: 1.1 }])), 1)

function writeU16(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
}

function writeU32(bytes: Uint8Array, offset: number, value: number) {
  bytes[offset] = value & 0xff
  bytes[offset + 1] = (value >> 8) & 0xff
  bytes[offset + 2] = (value >> 16) & 0xff
  bytes[offset + 3] = (value >> 24) & 0xff
}

console.log('csi checks passed')
