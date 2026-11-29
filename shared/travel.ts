import { haversineMeters } from './geo.js'
import { CERTAIN_VERTICAL_M } from './height.js'
import { RUN_LIMIT_MPS } from './types.js'

/** Same still threshold the scene uses for a phone that is not walking. */
export const STILL_MPS = 1.5
export const FLY_BAROMETER_M = 20
export const FLY_GPS_M = 30
export const TRACK_JUMP_M = 500

/**
 * The scanner waits at least 30 seconds between samples, and a slow pass can
 * wait about 20 minutes. A gap past half an hour is a new outing, not one leg.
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
