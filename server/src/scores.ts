import type pg from 'pg'
import { bssidHmac } from './crypto.js'
import {
  emptyScore,
  isScoreAwardKind,
  presentScore,
  scoreStep,
  type AccountScore,
  type ScoreAward,
  type ScoreEventView,
  type ScoreInput,
  type ScoreState,
} from '../../shared/score.js'
import type { TravelSample } from '../../shared/travel.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

interface ScoreRow {
  points: number
  walk_m: number
  drive_m: number
  fly_m: number
  new_access_points: number
  new_cells: number
  last_observed_at: Date | string | null
  last_lat: number | null
  last_lon: number | null
  last_altitude_m: number | null
  last_vertical_accuracy_m: number | null
  last_relative_m: number | null
  last_speed_mps: number | null
  ground_m: number | null
  motion_day: Date | string | null
  motion_points_today: number
}

function num(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function numOrNull(value: unknown): number | null {
  if (value == null) return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function iso(value: Date | string | null): string | null {
  if (value == null) return null
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function dayKey(value: Date | string | null): string | null {
  if (value == null) return null
  if (typeof value === 'string') return value.slice(0, 10)
  const month = String(value.getMonth() + 1).padStart(2, '0')
  const day = String(value.getDate()).padStart(2, '0')
  return `${value.getFullYear()}-${month}-${day}`
}

function stateFrom(row: ScoreRow | undefined): ScoreState {
  if (!row) return emptyScore()
  const observedAt = iso(row.last_observed_at)
  const last: TravelSample | null = observedAt
    ? {
        observedAt,
        lat: numOrNull(row.last_lat),
        lon: numOrNull(row.last_lon),
        altitudeM: numOrNull(row.last_altitude_m),
        verticalAccuracyM: numOrNull(row.last_vertical_accuracy_m),
        relativeM: numOrNull(row.last_relative_m),
        speedMps: numOrNull(row.last_speed_mps),
      }
    : null
  return {
    points: num(row.points),
    walkM: num(row.walk_m),
    driveM: num(row.drive_m),
    flyM: num(row.fly_m),
    newAccessPoints: num(row.new_access_points),
    newCells: num(row.new_cells),
    last,
    groundM: numOrNull(row.ground_m),
    motionDay: dayKey(row.motion_day),
    motionPointsToday: num(row.motion_points_today),
  }
}

function storedEventId(award: ScoreAward): string {
  if (award.kind === 'motion') return `motion:${award.subject}`
  if (award.kind === 'walk') return `walk:${award.subject}`
  if (award.kind === 'firmware' || award.kind === 'close') {
    return `${award.kind}:${award.dispositionKind}:${bssidHmac(award.subject).toString('hex')}`
  }
  return `${award.kind}:${bssidHmac(award.subject).toString('hex')}`
}

const READ = `SELECT points, walk_m, drive_m, fly_m, new_access_points, new_cells,
  last_observed_at, last_lat, last_lon, last_altitude_m, last_vertical_accuracy_m, last_relative_m, last_speed_mps,
  ground_m, motion_day, motion_points_today
  FROM observer_scores WHERE user_id = $1`

const RECENT = `SELECT kind, points, created_at FROM score_events
  WHERE user_id = $1
  ORDER BY created_at DESC
  LIMIT 8`

interface EventRow {
  kind: string
  points: number
  created_at: Date | string
}

function eventFrom(row: EventRow): ScoreEventView | null {
  if (!isScoreAwardKind(row.kind)) return null
  const createdAt = iso(row.created_at)
  if (!createdAt) return null
  return { kind: row.kind, points: num(row.points), createdAt }
}

async function insertAwards(db: Db, userId: string, awards: ScoreAward[]): Promise<ScoreAward[]> {
  const unique: ScoreAward[] = []
  const seen = new Set<string>()
  for (const award of awards) {
    const id = storedEventId(award)
    if (seen.has(id)) continue
    seen.add(id)
    unique.push(award)
  }
  if (unique.length === 0) return []
  const inserted = new Set<string>()
  const chunk = 400
  for (let start = 0; start < unique.length; start += chunk) {
    const slice = unique.slice(start, start + chunk)
    const result = await db.query<{ event_id: string }>(
      `INSERT INTO score_events (user_id, event_id, kind, points)
       SELECT $1, event_id, kind, points
       FROM unnest($2::text[], $3::text[], $4::int[]) AS t(event_id, kind, points)
       ON CONFLICT DO NOTHING
       RETURNING event_id`,
      [userId, slice.map(storedEventId), slice.map((award) => award.kind), slice.map((award) => award.points)],
    )
    for (const row of result.rows) inserted.add(row.event_id)
  }
  return unique.filter((award) => inserted.has(storedEventId(award)))
}

export async function lockScore(db: Db, userId: string): Promise<ScoreState> {
  await db.query(
    'INSERT INTO observer_scores (user_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [userId],
  )
  const locked = await db.query<ScoreRow>(`${READ} FOR UPDATE`, [userId])
  return stateFrom(locked.rows[0])
}

export async function commitScore(db: Db, userId: string, state: ScoreState, awards: ScoreAward[]): Promise<void> {
  const kept = new Set((await insertAwards(db, userId, awards)).map(storedEventId))
  const seen = new Set<string>()
  let points = state.points
  let newAccessPoints = state.newAccessPoints
  let newCells = state.newCells
  for (const award of awards) {
    const id = storedEventId(award)
    const counted = !seen.has(id) && kept.has(id)
    seen.add(id)
    if (counted) continue
    points -= award.points
    if (award.kind === 'ap') newAccessPoints -= 1
    if (award.kind === 'cell') newCells -= 1
  }
  const last = state.last
  await db.query(
    `UPDATE observer_scores SET
       points = $2,
       walk_m = $3,
       drive_m = $4,
       fly_m = $5,
       new_access_points = $6,
       new_cells = $7,
       last_observed_at = $8,
       last_lat = $9,
       last_lon = $10,
       last_altitude_m = $11,
       last_vertical_accuracy_m = $12,
       last_relative_m = $13,
       last_speed_mps = $14,
       ground_m = $15,
       motion_day = $16,
       motion_points_today = $17,
       updated_at = now()
     WHERE user_id = $1`,
    [
      userId,
      points,
      state.walkM,
      state.driveM,
      state.flyM,
      newAccessPoints,
      newCells,
      last?.observedAt ?? null,
      last?.lat ?? null,
      last?.lon ?? null,
      last?.altitudeM ?? null,
      last?.verticalAccuracyM ?? null,
      last?.relativeM ?? null,
      last?.speedMps ?? null,
      state.groundM,
      state.motionDay,
      state.motionPointsToday,
    ],
  )
}

export async function readScore(db: Db, userId: string): Promise<AccountScore> {
  const [result, events] = await Promise.all([
    db.query<ScoreRow>(READ, [userId]),
    db.query<EventRow>(RECENT, [userId]),
  ])
  const recent = events.rows.flatMap((row) => {
    const event = eventFrom(row)
    return event ? [event] : []
  })
  return presentScore(stateFrom(result.rows[0]), recent)
}

export async function awardPoints(db: Db, userId: string, awards: ScoreAward[]): Promise<void> {
  if (awards.length === 0) return
  await db.query(
    'INSERT INTO observer_scores (user_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [userId],
  )
  const locked = await db.query<ScoreRow>(`${READ} FOR UPDATE`, [userId])
  const state = stateFrom(locked.rows[0])
  const kept = await insertAwards(db, userId, awards)
  const points = state.points + kept.reduce((sum, award) => sum + award.points, 0)
  if (points === state.points) return
  await db.query(
    'UPDATE observer_scores SET points = $2, updated_at = now() WHERE user_id = $1',
    [userId, points],
  )
}

export async function awardObservation(db: Db, userId: string, input: ScoreInput): Promise<void> {
  await db.query(
    'INSERT INTO observer_scores (user_id) VALUES ($1) ON CONFLICT DO NOTHING',
    [userId],
  )
  const locked = await db.query<ScoreRow>(`${READ} FOR UPDATE`, [userId])
  const state = stateFrom(locked.rows[0])
  const step = scoreStep(state, input)
  const kept = await insertAwards(db, userId, step.awards)
  const points = state.points + kept.reduce((sum, award) => sum + award.points, 0)
  const newAccessPoints = state.newAccessPoints + kept.filter((award) => award.kind === 'ap').length
  const newCells = state.newCells + kept.filter((award) => award.kind === 'cell').length
  const last = step.state.last
  await db.query(
    `UPDATE observer_scores SET
       points = $2,
       walk_m = $3,
       drive_m = $4,
       fly_m = $5,
       new_access_points = $6,
       new_cells = $7,
       last_observed_at = $8,
       last_lat = $9,
       last_lon = $10,
       last_altitude_m = $11,
       last_vertical_accuracy_m = $12,
       last_relative_m = $13,
       last_speed_mps = $14,
       ground_m = $15,
       motion_day = $16,
       motion_points_today = $17,
       updated_at = now()
     WHERE user_id = $1`,
    [
      userId,
      points,
      step.state.walkM,
      step.state.driveM,
      step.state.flyM,
      newAccessPoints,
      newCells,
      last?.observedAt ?? null,
      last?.lat ?? null,
      last?.lon ?? null,
      last?.altitudeM ?? null,
      last?.verticalAccuracyM ?? null,
      last?.relativeM ?? null,
      last?.speedMps ?? null,
      step.state.groundM,
      step.state.motionDay,
      step.state.motionPointsToday,
    ],
  )
}
