import { classifyLeg, nextGround, type TravelSample } from './travel.js'

export const WALK_METERS_PER_POINT = 50
export const DRIVE_METERS_PER_POINT = 200
export const FLY_METERS_PER_POINT = 50
export const DAILY_MOTION_CAP = 300
export const NEW_AP_POINTS = 10
export const NEW_CELL_POINTS = 5
export const SITE_WALK_POINTS = 25
export const FIRMWARE_POINTS = 15
export const CLOSE_POINTS = 20

/** Bluetooth addresses are not scored. A rotating address would farm points. */
export const BLUETOOTH_POINTS = 0

const CLOSED_FINDING = new Set(['patched', 'false_match', 'accepted'])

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

export const SCORE_AWARD_KINDS = ['ap', 'cell', 'motion', 'walk', 'firmware', 'close'] as const

export type ScoreAwardKind = (typeof SCORE_AWARD_KINDS)[number]

export type ScoreAward =
  | { kind: 'ap' | 'cell' | 'motion' | 'walk'; subject: string; points: number }
  | { kind: 'firmware' | 'close'; subject: string; points: number; dispositionKind: string }

export const AWARD_LABEL: Record<ScoreAwardKind, string> = {
  ap: 'New access point',
  cell: 'New cell',
  motion: 'Movement',
  walk: 'Site walk',
  firmware: 'Model and firmware',
  close: 'Finding closed',
}

export interface ScoreEventView {
  kind: ScoreAwardKind
  points: number
  createdAt: string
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
  recent: ScoreEventView[]
}

export function isScoreAwardKind(value: string): value is ScoreAwardKind {
  return (SCORE_AWARD_KINDS as readonly string[]).includes(value)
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

export function presentScore(state: ScoreState, recent: ScoreEventView[] = []): AccountScore {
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
    recent,
  }
}

export function titleProgress(points: number): number {
  let floor = 0
  let ceiling: number | null = null
  for (const step of REPUTATION_TITLES) {
    if (points < step.points) {
      ceiling = step.points
      break
    }
    floor = step.points
    ceiling = null
  }
  if (ceiling == null) return 1
  const span = ceiling - floor
  if (span <= 0) return 1
  return Math.min(1, Math.max(0, (points - floor) / span))
}

function recordedFirmware(value: { model?: string; firmware?: string } | null | undefined): boolean {
  return Boolean(value?.model?.trim() && value?.firmware?.trim())
}

/** A site earns this once, the first time a walk inside the boundary hears a Wi-Fi beacon. */
export function walkAlreadyEarned(previousHeard: number, earlierHeard: number): boolean {
  return previousHeard > 0 || earlierHeard > 0
}

export function walkAward(input: { siteId: string; heardBeacons: number; alreadyEarned: boolean }): ScoreAward | null {
  const siteId = input.siteId.trim()
  if (!siteId || input.alreadyEarned || input.heardBeacons < 1) return null
  return { kind: 'walk', subject: siteId, points: SITE_WALK_POINTS }
}

export function firmwareAward(
  next: { kind: string; id: string; model?: string; firmware?: string },
  previous: { model?: string; firmware?: string } | null,
): ScoreAward | null {
  const id = next.id.trim()
  const kind = next.kind.trim()
  if (!id || !kind || !recordedFirmware(next) || recordedFirmware(previous)) return null
  return { kind: 'firmware', subject: id, dispositionKind: kind, points: FIRMWARE_POINTS }
}

export function closeAward(
  next: { kind: string; id: string; status: string },
  previous: { status: string } | null,
): ScoreAward | null {
  const id = next.id.trim()
  const kind = next.kind.trim()
  if (!id || !kind || !CLOSED_FINDING.has(next.status)) return null
  if (previous && CLOSED_FINDING.has(previous.status)) return null
  return { kind: 'close', subject: id, dispositionKind: kind, points: CLOSE_POINTS }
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
