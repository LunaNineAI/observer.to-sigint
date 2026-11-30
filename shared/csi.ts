export const CSI_MAGIC = 0xc5110001

const HISTORY = 16
const TOP_K = 8
const ENTER_FRAMES = 8
const CLEAR_FRAMES = 8
const CALIBRATION_FRAMES = 40
const SCORE_FLOOR = 0.04
const RSSI_STEP_DB = 8

export interface CsiSample {
  i: number
  q: number
}

export interface CsiFrame {
  nodeId: number
  antennas: number
  subcarriers: number
  frequencyMhz: number
  sequence: number
  rssi: number
  noise: number
  flags: number
  samples: CsiSample[]
  scoreSamples: CsiSample[]
}

export interface MotionBaseline {
  mean: number
  sigma: number
}

export interface MotionReading {
  score: number
  presence: boolean
  moving: boolean
  interference: boolean
  calibrated: boolean
  loss: boolean
}

export interface LiveNodeFrame {
  nodeId: number
  rssi: number
  sequence: number
  score: number
  presence: boolean
  moving: boolean
  calibrated: boolean
  interference: boolean
  loss: boolean
  rateHz: number
  amplitudes: number[]
}

export type BodyClass = 'human' | 'pet' | 'robot' | 'unknown'

export interface BodyLabel {
  class: BodyClass
  confidence: 'low' | 'medium'
  cadenceHz: number | null
}

export function parseCsiFrame(bytes: Uint8Array): CsiFrame | null {
  if (bytes.length < 20) return null
  if (readU32(bytes, 0) !== CSI_MAGIC) return null
  const nodeId = bytes[4] ?? 0
  const antennas = bytes[5] ?? 0
  const subcarriers = readU16(bytes, 6)
  const frequencyMhz = readU32(bytes, 8)
  const sequence = readU32(bytes, 12)
  const rssi = readI8(bytes[16] ?? 0)
  const noise = readI8(bytes[17] ?? 0)
  const flags = bytes[19] ?? 0
  if (antennas < 1 || antennas > 8 || subcarriers < 1 || subcarriers > 512) return null
  const pairs = antennas * subcarriers
  if (bytes.length !== 20 + pairs * 2) return null
  const samples: CsiSample[] = []
  for (let index = 0; index < pairs; index += 1) {
    const offset = 20 + index * 2
    samples.push({ i: readI8(bytes[offset] ?? 0), q: readI8(bytes[offset + 1] ?? 0) })
  }
  const drop = (flags & 0x20) !== 0 ? 2 : 0
  if (drop >= samples.length) return null
  return {
    nodeId,
    antennas,
    subcarriers,
    frequencyMhz,
    sequence,
    rssi,
    noise,
    flags,
    samples,
    scoreSamples: samples.slice(drop),
  }
}

export function amplitudesOf(samples: readonly CsiSample[], bins = 48): number[] {
  if (samples.length === 0) return []
  if (samples.length <= bins) return samples.map((sample) => Math.hypot(sample.i, sample.q))
  const out: number[] = []
  for (let index = 0; index < bins; index += 1) {
    const start = Math.floor((index * samples.length) / bins)
    const end = Math.floor(((index + 1) * samples.length) / bins)
    let peak = 0
    for (let cursor = start; cursor < end; cursor += 1) {
      peak = Math.max(peak, Math.hypot(samples[cursor]?.i ?? 0, samples[cursor]?.q ?? 0))
    }
    out.push(peak)
  }
  return out
}

export class PresenceDetector {
  private readonly subs = new Map<number, { last: number | null; unwrapped: number; history: number[] }>()
  private calibrating = false
  private calibration: number[] = []
  private baseline: MotionBaseline | null = null
  private enter = 0
  private clearRun = 0
  private present = false
  private lastRssi: number | null = null
  private lastSequence: number | null = null

  startCalibration(): void {
    this.calibrating = true
    this.calibration = []
    this.baseline = null
    this.enter = 0
    this.clearRun = 0
    this.present = false
  }

  restore(baseline: MotionBaseline): void {
    if (!Number.isFinite(baseline.mean) || !Number.isFinite(baseline.sigma)) return
    this.baseline = { mean: baseline.mean, sigma: Math.max(0, baseline.sigma) }
    this.calibrating = false
  }

  exportBaseline(): MotionBaseline | null {
    return this.baseline ? { ...this.baseline } : null
  }

  push(frame: CsiFrame): MotionReading {
    const score = motionScore(this.subs, frame.scoreSamples)
    const loss = this.lastSequence != null && frame.sequence !== ((this.lastSequence + 1) >>> 0)
    const threshold = this.threshold()
    const interference = threshold != null
      && this.lastRssi != null
      && Math.abs(frame.rssi - this.lastRssi) >= RSSI_STEP_DB
      && score >= threshold
    this.lastRssi = frame.rssi
    this.lastSequence = frame.sequence
    if (this.calibrating) {
      this.calibration.push(score)
      if (this.calibration.length >= CALIBRATION_FRAMES) {
        this.baseline = baselineFrom(this.calibration)
        this.calibrating = false
        this.calibration = []
      }
      return { score, presence: false, moving: false, interference: false, calibrated: false, loss }
    }
    if (!this.baseline || threshold == null) {
      return { score, presence: false, moving: false, interference: false, calibrated: false, loss }
    }
    if (loss) {
      this.enter = 0
      this.clearRun = 0
      return { score, presence: this.present, moving: false, interference: false, calibrated: true, loss: true }
    }
    if (interference) {
      this.enter = 0
      return { score, presence: this.present, moving: false, interference: true, calibrated: true, loss: false }
    }
    const lower = Math.max(SCORE_FLOOR * 0.5, this.baseline.mean + this.baseline.sigma)
    if (score >= threshold) {
      this.enter += 1
      this.clearRun = 0
      if (this.enter >= ENTER_FRAMES) this.present = true
    } else if (score <= lower) {
      this.clearRun += 1
      this.enter = 0
      if (this.clearRun >= CLEAR_FRAMES) this.present = false
    } else {
      this.enter = 0
      this.clearRun = 0
    }
    const moving = this.present && score >= threshold * 2
    return { score, presence: this.present, moving, interference: false, calibrated: true, loss: false }
  }

  private threshold(): number | null {
    if (!this.baseline) return null
    return Math.max(SCORE_FLOOR, this.baseline.mean + 3 * this.baseline.sigma)
  }
}

export function classifyBody(scores: readonly number[], sampleHz: number, emitter: boolean): BodyLabel {
  if (scores.length < 32 || sampleHz < 8) return { class: 'unknown', confidence: 'low', cadenceHz: null }
  const gait = bandEnergy(scores, sampleHz, 0.6, 2.5)
  const fast = bandEnergy(scores, sampleHz, 2.5, 6)
  const rms = rootMeanSquare(scores)
  const cadenceHz = dominantHz(scores, sampleHz, 0.4, 6)
  const both = gait > 1 && fast > 1 && gait < fast * 3 && fast < gait * 3
  if (both) return { class: 'unknown', confidence: 'low', cadenceHz }
  if (gait > fast * 2 && gait > 1 && rms >= 0.35) return { class: 'human', confidence: 'medium', cadenceHz }
  if (fast > gait * 2 && fast > 1 && rms < 0.35) return { class: 'pet', confidence: 'low', cadenceHz }
  if (emitter && rms < 0.2 && stepVariance(scores) < 0.002) return { class: 'robot', confidence: 'low', cadenceHz }
  return { class: 'unknown', confidence: 'low', cadenceHz }
}

export function splitTracks(nodes: readonly { active: boolean; cadenceHz: number | null }[]): { separated: number; atLeast: number } {
  const active = nodes.filter((node) => node.active)
  if (active.length === 0) return { separated: 0, atLeast: 0 }
  if (active.length === 1) return { separated: 1, atLeast: 1 }
  const bands = active.map((node) => node.cadenceHz).filter((value): value is number => value != null)
  const distinct = bands.length >= 2 && bands.some((band, index) => (
    bands.some((other, otherIndex) => otherIndex !== index && Math.abs(band - other) > 0.4)
  ))
  if (distinct) return { separated: active.length, atLeast: active.length }
  return { separated: 1, atLeast: 1 }
}

export function trackCount(split: { separated: number; atLeast: number }): number {
  return split.separated > 1 ? split.separated : split.atLeast
}

function motionScore(
  subs: Map<number, { last: number | null; unwrapped: number; history: number[] }>,
  samples: readonly CsiSample[],
): number {
  const variances: number[] = []
  samples.forEach((sample, index) => {
    if (sample.i === 0 && sample.q === 0) return
    const phase = Math.atan2(sample.q, sample.i)
    const state = subs.get(index) ?? { last: null, unwrapped: 0, history: [] }
    if (state.last != null) state.unwrapped += wrap(phase - state.last)
    state.last = phase
    state.history.push(state.unwrapped)
    if (state.history.length > HISTORY) state.history.shift()
    subs.set(index, state)
    if (state.history.length >= 4) variances.push(variance(state.history))
  })
  if (variances.length === 0) return 0
  variances.sort((left, right) => right - left)
  const used = variances.slice(0, TOP_K)
  return used.reduce((sum, value) => sum + value, 0) / used.length
}

function baselineFrom(scores: readonly number[]): MotionBaseline {
  const mean = scores.reduce((sum, value) => sum + value, 0) / scores.length
  return { mean, sigma: Math.sqrt(variance(scores)) }
}

function variance(values: readonly number[]): number {
  if (values.length === 0) return 0
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
}

function wrap(delta: number): number {
  let next = delta
  while (next > Math.PI) next -= Math.PI * 2
  while (next < -Math.PI) next += Math.PI * 2
  return next
}

function bandEnergy(values: readonly number[], sampleHz: number, low: number, high: number): number {
  const count = values.length
  const mean = values.reduce((sum, value) => sum + value, 0) / count
  let energy = 0
  for (let bin = 1; bin < count / 2; bin += 1) {
    const freq = (bin * sampleHz) / count
    if (freq < low || freq >= high) continue
    let real = 0
    let imag = 0
    for (let time = 0; time < count; time += 1) {
      const angle = (-2 * Math.PI * bin * time) / count
      const centered = (values[time] ?? 0) - mean
      real += centered * Math.cos(angle)
      imag += centered * Math.sin(angle)
    }
    energy += real * real + imag * imag
  }
  return energy
}

function dominantHz(values: readonly number[], sampleHz: number, low: number, high: number): number | null {
  const count = values.length
  const mean = values.reduce((sum, value) => sum + value, 0) / count
  let best = 0
  let freqAt = 0
  for (let bin = 1; bin < count / 2; bin += 1) {
    const freq = (bin * sampleHz) / count
    if (freq < low || freq >= high) continue
    let real = 0
    let imag = 0
    for (let time = 0; time < count; time += 1) {
      const angle = (-2 * Math.PI * bin * time) / count
      const centered = (values[time] ?? 0) - mean
      real += centered * Math.cos(angle)
      imag += centered * Math.sin(angle)
    }
    const energy = real * real + imag * imag
    if (energy > best) {
      best = energy
      freqAt = freq
    }
  }
  return best > 1 ? freqAt : null
}

function rootMeanSquare(values: readonly number[]): number {
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length)
}

function stepVariance(values: readonly number[]): number {
  if (values.length < 2) return 0
  const steps: number[] = []
  for (let index = 1; index < values.length; index += 1) steps.push((values[index] ?? 0) - (values[index - 1] ?? 0))
  return variance(steps)
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16)
    | ((bytes[offset + 3] ?? 0) << 24)
  ) >>> 0
}

function readI8(value: number): number {
  return value > 127 ? value - 256 : value
}
