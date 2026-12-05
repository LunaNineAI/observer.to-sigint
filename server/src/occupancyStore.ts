import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { asOccupantAlert, asOccupantRoom, asOccupantSettings, acceptOccupantAlert, emptySettings, type OccupantAlert, type OccupantRoom, type OccupantSettings } from '../../shared/occupancy.js'
import { decryptJson, encryptJson } from './crypto.js'
import { listSites } from './defender.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

export async function listOccupantRooms(db: Db, userId: string): Promise<OccupantRoom[]> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    'SELECT payload, nonce FROM occupant_rooms WHERE user_id = $1 ORDER BY updated_at DESC',
    [userId],
  )
  return result.rows.flatMap((row) => {
    const room = asOccupantRoom(decryptJson(row.payload, row.nonce))
    return room ? [room] : []
  })
}

export async function saveOccupantRoom(db: Db, userId: string, value: unknown): Promise<OccupantRoom | null> {
  if (!value || typeof value !== 'object') return null
  const draft = asOccupantRoom({ ...value, id: idOf(value) ?? randomUUID() })
  if (!draft) return null
  const site = await db.query('SELECT 1 FROM sites WHERE user_id = $1 AND site_id = $2', [userId, draft.siteId])
  if (!site.rowCount) return null
  const sealed = encryptJson(draft)
  try {
    await db.query(
      `INSERT INTO occupant_rooms (user_id, room_id, site_id, payload, nonce, updated_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (user_id, room_id) DO UPDATE
       SET site_id = EXCLUDED.site_id, payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
      [userId, draft.id, draft.siteId, sealed.payload, sealed.nonce],
    )
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : ''
    if (code === '23503' || code === '22P02' || code === '23514') return null
    throw error
  }
  return draft
}

export async function deleteOccupantRoom(db: Db, userId: string, roomId: string): Promise<boolean> {
  const result = await db.query('DELETE FROM occupant_rooms WHERE user_id = $1 AND room_id = $2', [userId, roomId])
  return (result.rowCount ?? 0) > 0
}

export async function listOccupantAlerts(db: Db, userId: string, siteId: string | null, since: string | null): Promise<OccupantAlert[]> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    `SELECT payload, nonce FROM occupant_alerts
     WHERE user_id = $1
       AND ($2::uuid IS NULL OR site_id = $2)
       AND ($3::timestamptz IS NULL OR observed_at > $3::timestamptz)
     ORDER BY observed_at DESC
     LIMIT 15`,
    [userId, siteId, since],
  )
  return result.rows.flatMap((row) => {
    const alert = asOccupantAlert(decryptJson(row.payload, row.nonce))
    return alert ? [alert] : []
  })
}

export async function insertOccupantAlerts(db: Db, userId: string, value: unknown): Promise<number> {
  const rows = Array.isArray(value) ? value.slice(0, 20) : []
  const rooms = await listOccupantRooms(db, userId)
  const siteNames = new Map((await listSites(db, userId)).map((site) => [site.id, site.name]))
  let inserted = 0
  for (const item of rows) {
    const parsed = asOccupantAlert(item)
    if (!parsed) continue
    const alert = acceptOccupantAlert(parsed, rooms, siteNames)
    if (!alert) continue
    const sealed = encryptJson(alert)
    const result = await db.query(
      `INSERT INTO occupant_alerts (user_id, event_id, site_id, observed_at, payload, nonce)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING
       RETURNING event_id`,
      [userId, alert.eventId, alert.siteId, alert.observedAt, sealed.payload, sealed.nonce],
    )
    if (result.rowCount) inserted += 1
  }
  return inserted
}

export async function readOccupantSettings(db: Db, userId: string): Promise<OccupantSettings> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    'SELECT payload, nonce FROM occupant_settings WHERE user_id = $1',
    [userId],
  )
  const row = result.rows[0]
  if (!row) return emptySettings()
  return asOccupantSettings(decryptJson(row.payload, row.nonce))
}

export async function saveOccupantSettings(db: Db, userId: string, value: unknown): Promise<OccupantSettings> {
  const settings = asOccupantSettings(value)
  const sealed = encryptJson(settings)
  await db.query(
    `INSERT INTO occupant_settings (user_id, payload, nonce, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
    [userId, sealed.payload, sealed.nonce],
  )
  return settings
}

function idOf(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const id = (value as { id?: unknown }).id
  return typeof id === 'string' && id.length > 0 ? id : null
}
