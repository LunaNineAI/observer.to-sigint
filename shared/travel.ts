import { haversineMeters } from './geo.js'
import { CERTAIN_VERTICAL_M } from './height.js'
import { RUN_LIMIT_MPS } from './types.js'

/** Same still threshold the scene uses for a phone that is not walking. */
export const STILL_MPS = 1.5
export const FLY_BAROMETER_M = 20
export const FLY_GPS_M = 30
export const TRACK_JUMP_M = 500

/** Above airliner cruise, and below a fix that skips to another state. */
export const MAX_PLAUSIBLE_MPS = 300

/** A hearing this loud is near the receiver, not in another state. */
export const LOUD_PIN_DBM = -70

/** A stored pin farther than this from a loud hearing contradicts the fix. */
export const PIN_CONTRADICTION_M = 50_000

/**
 * Samples arrive about once a second, and faster while driving or flying.
 * A gap past half an hour is a new outing, not one leg.
 */
export const TRACK_GAP_MS = 30 * 60 * 1000

export type TravelKind = 'still' | 'walk' | 'drive' | 'fly'

export interface TravelSample {
  observedAt: string
  lat: number | null
  lon: number | null
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
  speedMps: number | null
}

export interface TravelLeg {
  kind: TravelKind | null
  meters: number
}

export function isFlying(sample: TravelSample, groundM: number | null): boolean {
  if (sample.relativeM != null && Number.isFinite(sample.relativeM)) {
    return sample.relativeM >= FLY_BAROMETER_M
  }
  if (sample.altitudeM == null || groundM == null) return false
  if (sample.verticalAccuracyM == null || sample.verticalAccuracyM > CERTAIN_VERTICAL_M) return false
  return sample.altitudeM - groundM >= FLY_GPS_M
}

export function nextGround(groundM: number | null, altitudeM: number | null): number | null {
  if (altitudeM == null || !Number.isFinite(altitudeM)) return groundM
  if (groundM == null) return altitudeM
  return Math.min(groundM, altitudeM)
}

function speedsDisagree(reported: number, implied: number): boolean {
  return Math.abs(reported - implied) > Math.max(3, implied * 0.5)
}

export function classifyLeg(previous: TravelSample | null, current: TravelSample, groundM: number | null): TravelLeg {
  const rejected: TravelLeg = { kind: null, meters: 0 }
  if (previous == null || previous.lat == null || previous.lon == null || current.lat == null || current.lon == null) {
    return rejected
  }
  const elapsed = Date.parse(current.observedAt) - Date.parse(previous.observedAt)
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > TRACK_GAP_MS) return rejected
  const meters = haversineMeters(previous.lat, previous.lon, current.lat, current.lon)
  if (!Number.isFinite(meters) || meters > TRACK_JUMP_M) return rejected
  const implied = meters / (elapsed / 1000)
  if (current.speedMps != null && Number.isFinite(current.speedMps) && speedsDisagree(current.speedMps, implied)) {
    return rejected
  }
  const speed = current.speedMps != null && Number.isFinite(current.speedMps) ? current.speedMps : implied
  if (speed <= STILL_MPS) return { kind: 'still', meters }
  if (isFlying(current, groundM)) return { kind: 'fly', meters }
  if (speed > RUN_LIMIT_MPS) return { kind: 'drive', meters }
  return { kind: 'walk', meters }
}

export interface HeardPin {
  rssi: number
  lat: number | null
  lon: number | null
  mobility?: 'static' | 'moving' | 'unknown' | null
}

function inRange(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

function pinsContradict(lat: number, lon: number, pins: readonly HeardPin[]): boolean {
  for (const pin of pins) {
    if (pin.mobility !== 'static') continue
    if (!Number.isFinite(pin.rssi) || pin.rssi < LOUD_PIN_DBM) continue
    if (pin.lat == null || pin.lon == null || !inRange(pin.lat, pin.lon)) continue
    if (haversineMeters(lat, lon, pin.lat, pin.lon) > PIN_CONTRADICTION_M) return true
  }
  return false
}

/**
 * A fix joins this drive when it is the first one, the implied speed stays
 * plausible, and a long jump is not still hearing a static radio pinned far away.
 * A hop over TRACK_JUMP_M can still be the new position. classifyLeg decides
 * whether that hop is drawn as one leg.
 */
export function adoptFix(
  previous: TravelSample | null,
  current: TravelSample,
  pins: readonly HeardPin[] = [],
): boolean {
  if (current.lat == null || current.lon == null || !inRange(current.lat, current.lon)) return false
  if (previous == null || previous.lat == null || previous.lon == null || !inRange(previous.lat, previous.lon)) {
    return true
  }
  const meters = haversineMeters(previous.lat, previous.lon, current.lat, current.lon)
  if (!Number.isFinite(meters)) return false
  const elapsed = Date.parse(current.observedAt) - Date.parse(previous.observedAt)
  if (!Number.isFinite(elapsed) || elapsed <= 0) return meters <= TRACK_JUMP_M
  const implied = meters / (elapsed / 1000)
  if (!Number.isFinite(implied) || implied > MAX_PLAUSIBLE_MPS) return false
  if (meters <= TRACK_JUMP_M) return true
  return !pinsContradict(current.lat, current.lon, pins)
}

/** The sample to store. A rejected located fix keeps the previous place and time advances. */
export function resolveFix(
  previous: TravelSample | null,
  current: TravelSample,
  pins: readonly HeardPin[] = [],
): { adopted: boolean; held: boolean; sample: TravelSample } {
  if (adoptFix(previous, current, pins)) return { adopted: true, held: false, sample: current }
  const previousOk = previous?.lat != null && previous.lon != null && inRange(previous.lat, previous.lon)
  const located = current.lat != null && current.lon != null
  if (located && previousOk) {
    return { adopted: false, held: true, sample: { ...previous, observedAt: current.observedAt } }
  }
  if (located) return { adopted: false, held: false, sample: { ...current, lat: null, lon: null } }
  return { adopted: false, held: false, sample: current }
}

export function adoptTrack<T extends TravelSample>(samples: readonly T[]): T[] {
  let trusted: TravelSample | null = null
  const kept: T[] = []
  for (const sample of samples) {
    if (!adoptFix(trusted, sample)) continue
    trusted = sample
    kept.push(sample)
  }
  return kept
}

export function lastAdopted(samples: readonly TravelSample[]): TravelSample | null {
  return adoptTrack(samples).at(-1) ?? null
}
