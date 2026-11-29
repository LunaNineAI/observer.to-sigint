import { classifyLeg, nextGround, type TravelSample } from './travel.js'

export const WALK_METERS_PER_POINT = 50
export const DRIVE_METERS_PER_POINT = 200
export const FLY_METERS_PER_POINT = 50
export const DAILY_MOTION_CAP = 300
export const NEW_AP_POINTS = 10
export const NEW_CELL_POINTS = 5

/** Bluetooth addresses are not scored. A rotating address would farm points. */
export const BLUETOOTH_POINTS = 0

export const REPUTATION_TITLES = [
  { points: 0, title: 'Observer' },
  { points: 100, title: 'Field' },
  { points: 500, title: 'Surveyor' },
  { points: 2000, title: 'Driver' },
  { points: 8000, title: 'Pilot' },
] as const

export interface ScoreState {
  points: number
  walkM: number
  driveM: number
  flyM: number
  newAccessPoints: number
  newCells: number
  last: TravelSample | null
  groundM: number | null
  motionDay: string | null
  motionPointsToday: number
}

export interface ScoreInput extends TravelSample {
  scanId: string
  newBssids: string[]
  newCellKeys: string[]
}

export interface ScoreAward {
  kind: 'ap' | 'cell' | 'motion'
  subject: string
  points: number
}

export interface AccountScore {
  points: number
  title: string
  nextTitle: string | null
  nextPoints: number | null
  walkM: number
  driveM: number
  flyM: number
  newAccessPoints: number
  newCells: number
}

export function emptyScore(): ScoreState {
  return {
    points: 0,
    walkM: 0,
    driveM: 0,
    flyM: 0,
    newAccessPoints: 0,
    newCells: 0,
    last: null,
    groundM: null,
    motionDay: null,
    motionPointsToday: 0,
  }
}

export function reputationFor(points: number): { title: string; nextTitle: string | null; nextPoints: number | null } {
  let title: string = REPUTATION_TITLES[0].title
  let next: { points: number; title: string } | null = REPUTATION_TITLES[1]
  for (let index = 0; index < REPUTATION_TITLES.length; index += 1) {
    const step = REPUTATION_TITLES[index]
    if (points < step.points) break
    title = step.title
    next = REPUTATION_TITLES[index + 1] ?? null
  }
  return { title, nextTitle: next?.title ?? null, nextPoints: next?.points ?? null }
}

export function presentScore(state: ScoreState): AccountScore {
  const reputation = reputationFor(state.points)
  return {
    points: state.points,
    title: reputation.title,
    nextTitle: reputation.nextTitle,
    nextPoints: reputation.nextPoints,
    walkM: state.walkM,
    driveM: state.driveM,
    flyM: state.flyM,
    newAccessPoints: state.newAccessPoints,
    newCells: state.newCells,
  }
}

function utcDay(observedAt: string): string | null {
  const time = Date.parse(observedAt)
  if (!Number.isFinite(time)) return null
  return new Date(time).toISOString().slice(0, 10)
}

function gained(before: number, after: number, metersPerPoint: number): number {
  return Math.floor(after / metersPerPoint) - Math.floor(before / metersPerPoint)
}

function clean(values: string[]): string[] {
  const seen = new Set<string>()
  const cleaned: string[] = []
  for (const value of values) {
    const text = value.trim().toLowerCase()
    if (!text || seen.has(text)) continue
    seen.add(text)
    cleaned.push(text)
  }
  return cleaned
}

function positioned(sample: TravelSample): boolean {
  return sample.lat != null && sample.lon != null
}

export function scoreStep(state: ScoreState, input: ScoreInput): { state: ScoreState; awards: ScoreAward[] } {
  const sample: TravelSample = {
    observedAt: input.observedAt,
    lat: input.lat,
    lon: input.lon,
    altitudeM: input.altitudeM,
    verticalAccuracyM: input.verticalAccuracyM,
    relativeM: input.relativeM,
    speedMps: input.speedMps,
  }
  const leg = classifyLeg(state.last, sample, state.groundM)
  let walkM = state.walkM
  let driveM = state.driveM
  let flyM = state.flyM
  let rawMotion = 0
  if (leg.kind === 'walk') {
    const after = walkM + leg.meters
    rawMotion = gained(walkM, after, WALK_METERS_PER_POINT)
    walkM = after
  } else if (leg.kind === 'drive') {
    const after = driveM + leg.meters
    rawMotion = gained(driveM, after, DRIVE_METERS_PER_POINT)
    driveM = after
  } else if (leg.kind === 'fly') {
    const after = flyM + leg.meters
    rawMotion = gained(flyM, after, FLY_METERS_PER_POINT)
    flyM = after
  }
  const day = utcDay(input.observedAt)
  const motionDay = day ?? state.motionDay
  let motionPointsToday = day == null ? state.motionPointsToday : (state.motionDay === day ? state.motionPointsToday : 0)
  const motionPoints = Math.max(0, Math.min(rawMotion, DAILY_MOTION_CAP - motionPointsToday))
  motionPointsToday += motionPoints
  const bssids = clean(input.newBssids)
  const cells = clean(input.newCellKeys)
  const awards: ScoreAward[] = []
  if (motionPoints > 0 && input.scanId.trim()) {
    awards.push({ kind: 'motion', subject: input.scanId.trim(), points: motionPoints })
  }
  for (const bssid of bssids) awards.push({ kind: 'ap', subject: bssid, points: NEW_AP_POINTS })
  for (const key of cells) awards.push({ kind: 'cell', subject: key, points: NEW_CELL_POINTS })
  const points = state.points + awards.reduce((sum, award) => sum + award.points, 0)
  return {
    awards,
    state: {
      points,
      walkM,
      driveM,
      flyM,
      newAccessPoints: state.newAccessPoints + bssids.length,
      newCells: state.newCells + cells.length,
      last: positioned(sample) ? sample : null,
      groundM: positioned(sample) ? nextGround(state.groundM, sample.altitudeM) : state.groundM,
      motionDay,
      motionPointsToday,
    },
  }
}
