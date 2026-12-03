import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { stateCode } from '../../shared/places.js'
import type { CameraDevice } from '../../shared/cameras.js'
import type { SiteRecord } from '../../shared/sites.js'
import { decryptBytes, decryptJson, encryptBytes, encryptJson } from './crypto.js'
import { listSites, saveSite } from './defender.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

export const HOLD_CATEGORIES = ['video', 'plates', 'visits', 'radios'] as const
export type HoldCategory = (typeof HOLD_CATEGORIES)[number]

export interface CameraRecord {
  id: string
  siteId: string
  label: string
  device: CameraDevice
  aimBlocked: boolean
  createdAt: string
}

export interface ClipMeta {
  id: string
  siteId: string
  cameraId: string
  observedAt: string
  seconds: number
}

export interface PlateRecord {
  id: string
  siteId: string
  cameraId: string
  text: string
  observedAt: string
  expiresAt: string
}

export interface VisitRecord {
  id: string
  siteId: string
  startedAt: string
  endedAt: string
  points: { cameraId: string; at: string }[]
}

interface CameraPayload {
  label: string
  device: CameraDevice
  aimBlocked: boolean
  createdAt: string
}

export function aimPayload(still: { cameraId: string; siteId: string; at: string; jpegBase64: string }) {
  return {
    cameraId: still.cameraId,
    siteId: still.siteId,
    at: still.at,
    still: still.jpegBase64,
  }
}

export async function openHoldCategories(db: Db, userId: string): Promise<HoldCategory[]> {
  const result = await db.query<{ categories: string[] }>(
    `SELECT categories FROM preservation_holds WHERE user_id = $1 AND ended_at IS NULL`,
    [userId],
  )
  const found = new Set<HoldCategory>()
  for (const row of result.rows) {
    for (const category of row.categories ?? []) {
      if (HOLD_CATEGORIES.includes(category as HoldCategory)) found.add(category as HoldCategory)
    }
  }
  return [...found]
}

export async function isSuspended(db: Db, userId: string): Promise<boolean> {
  const result = await db.query('SELECT 1 FROM account_suspensions WHERE user_id = $1', [userId])
  return (result.rowCount ?? 0) > 0
}

export async function suspendAccount(db: Db, userId: string, byUserId: string, reason: string): Promise<void> {
  const sealed = encryptJson({ reason: reason.slice(0, 500) })
  await db.query(
    `INSERT INTO account_suspensions (user_id, by_user_id, payload, nonce, at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id) DO UPDATE
     SET by_user_id = EXCLUDED.by_user_id, payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, at = now()`,
    [userId, byUserId, sealed.payload, sealed.nonce],
  )
}

export async function openHold(db: Db, userId: string, categories: HoldCategory[]): Promise<{ id: string }> {
  const id = randomUUID()
  await db.query(
    `INSERT INTO preservation_holds (hold_id, user_id, categories) VALUES ($1, $2, $3)`,
    [id, userId, categories],
  )
  return { id }
}

export async function closeHolds(db: Db, userId: string): Promise<number> {
  const result = await db.query(
    `UPDATE preservation_holds SET ended_at = now() WHERE user_id = $1 AND ended_at IS NULL`,
    [userId],
  )
  return result.rowCount ?? 0
}

export async function setRecordingSign(db: Db, userId: string, siteId: string, posted: boolean): Promise<SiteRecord | null> {
  const site = (await listSites(db, userId)).find((item) => item.id === siteId)
  if (!site) return null
  site.recordingSignConfirmedAt = posted ? new Date().toISOString() : null
  await saveSite(db, userId, site)
  return site
}

export async function applySiteRegion(db: Db, userId: string, siteId: string, country: string | null, region: string | null): Promise<SiteRecord | null> {
  const site = (await listSites(db, userId)).find((item) => item.id === siteId)
  if (!site) return null
  site.countryCode = country
  site.regionCode = region
  await saveSite(db, userId, site)
  return site
}

export function regionFromPlace(country: string | null, state: string | null): { countryCode: string | null; regionCode: string | null } {
  const countryCode = country && /^[A-Za-z]{2}$/.test(country) ? country.toUpperCase() : null
  return { countryCode, regionCode: stateCode(state) }
}

export async function createCamera(db: Db, userId: string, siteId: string, label: string, device: CameraDevice): Promise<CameraRecord> {
  const createdAt = new Date().toISOString()
  const record: CameraRecord = { id: randomUUID(), siteId, label, device, aimBlocked: false, createdAt }
  const sealed = encryptJson({ label, device, aimBlocked: false, createdAt } satisfies CameraPayload)
  await db.query(
    `INSERT INTO cameras (user_id, camera_id, site_id, payload, nonce) VALUES ($1, $2, $3, $4, $5)`,
    [userId, record.id, siteId, sealed.payload, sealed.nonce],
  )
  return record
}

export async function listCameras(db: Db, userId: string, siteId: string | null): Promise<CameraRecord[]> {
  const result = await db.query<{ camera_id: string; site_id: string; payload: Buffer; nonce: Buffer }>(
    siteId
      ? 'SELECT camera_id, site_id, payload, nonce FROM cameras WHERE user_id = $1 AND site_id = $2 ORDER BY created_at'
      : 'SELECT camera_id, site_id, payload, nonce FROM cameras WHERE user_id = $1 ORDER BY created_at',
    siteId ? [userId, siteId] : [userId],
  )
  return result.rows.flatMap((row) => {
    try {
      const payload = decryptJson<CameraPayload>(row.payload, row.nonce)
      if (payload.device !== 'mac' && payload.device !== 'android') return []
      return [{
        id: row.camera_id,
        siteId: row.site_id,
        label: payload.label,
        device: payload.device,
        aimBlocked: payload.aimBlocked === true,
        createdAt: payload.createdAt,
      }]
    } catch {
      return []
    }
  })
}

export async function setAimBlocked(db: Db, userId: string, cameraId: string, blocked: boolean): Promise<CameraRecord | null> {
  const camera = (await listCameras(db, userId, null)).find((item) => item.id === cameraId)
  if (!camera) return null
  camera.aimBlocked = blocked
  const sealed = encryptJson({
    label: camera.label,
    device: camera.device,
    aimBlocked: blocked,
    createdAt: camera.createdAt,
  } satisfies CameraPayload)
  await db.query(
    'UPDATE cameras SET payload = $3, nonce = $4 WHERE user_id = $1 AND camera_id = $2',
    [userId, cameraId, sealed.payload, sealed.nonce],
  )
  return camera
}

const COUNTED = new Set(['cameras', 'camera_clips', 'plate_reads', 'person_visits'])

export async function countSiteRows(db: Db, table: 'cameras' | 'camera_clips' | 'plate_reads' | 'person_visits', userId: string, siteId: string): Promise<number> {
  if (!COUNTED.has(table)) return 0
  const result = await db.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table} WHERE user_id = $1 AND site_id = $2`,
    [userId, siteId],
  )
  return Number(result.rows[0]?.count ?? 0)
}

export async function saveClip(db: Db, userId: string, clip: ClipMeta, video: Uint8Array): Promise<void> {
  const sealed = encryptBytes(video)
  await db.query(
    `INSERT INTO camera_clips (user_id, clip_id, site_id, camera_id, observed_at, seconds, payload, nonce)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [userId, clip.id, clip.siteId, clip.cameraId, clip.observedAt, clip.seconds, sealed.payload, sealed.nonce],
  )
}

export async function listClips(db: Db, userId: string, siteId: string): Promise<ClipMeta[]> {
  const result = await db.query<{ clip_id: string; site_id: string; camera_id: string; observed_at: Date; seconds: number }>(
    `SELECT clip_id, site_id, camera_id, observed_at, seconds
     FROM camera_clips WHERE user_id = $1 AND site_id = $2 ORDER BY observed_at DESC LIMIT 50`,
    [userId, siteId],
  )
  return result.rows.map((row) => ({
    id: row.clip_id,
    siteId: row.site_id,
    cameraId: row.camera_id,
    observedAt: row.observed_at.toISOString(),
    seconds: row.seconds,
  }))
}

export async function clipBytes(db: Db, userId: string, clipId: string): Promise<Buffer | null> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    'SELECT payload, nonce FROM camera_clips WHERE user_id = $1 AND clip_id = $2',
    [userId, clipId],
  )
  const row = result.rows[0]
  if (!row) return null
  return decryptBytes(row.payload, row.nonce)
}

export async function saveStill(db: Db, userId: string, cameraId: string, jpeg: Uint8Array): Promise<void> {
  const sealed = encryptBytes(jpeg)
  await db.query(
    `INSERT INTO camera_stills (user_id, camera_id, payload, nonce, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, camera_id) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
    [userId, cameraId, sealed.payload, sealed.nonce],
  )
}

export async function stillBytes(db: Db, userId: string, cameraId: string): Promise<{ bytes: Buffer; at: string } | null> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer; updated_at: Date }>(
    'SELECT payload, nonce, updated_at FROM camera_stills WHERE user_id = $1 AND camera_id = $2',
    [userId, cameraId],
  )
  const row = result.rows[0]
  if (!row) return null
  return { bytes: decryptBytes(row.payload, row.nonce), at: row.updated_at.toISOString() }
}

export async function savePlate(db: Db, userId: string, plate: PlateRecord): Promise<void> {
  const sealed = encryptJson({ text: plate.text, cameraId: plate.cameraId })
  await db.query(
    `INSERT INTO plate_reads (user_id, plate_id, site_id, observed_at, expires_at, payload, nonce)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [userId, plate.id, plate.siteId, plate.observedAt, plate.expiresAt, sealed.payload, sealed.nonce],
  )
}

export async function listPlates(db: Db, userId: string, siteId: string, actorId: string): Promise<PlateRecord[]> {
  await logPlateAccess(db, userId, actorId, siteId, 'list')
  const result = await db.query<{ plate_id: string; site_id: string; observed_at: Date; expires_at: Date; payload: Buffer; nonce: Buffer }>(
    `SELECT plate_id, site_id, observed_at, expires_at, payload, nonce
     FROM plate_reads
     WHERE user_id = $1 AND site_id = $2 AND expires_at > now()
     ORDER BY observed_at DESC LIMIT 100`,
    [userId, siteId],
  )
  return result.rows.flatMap((row) => {
    try {
      const payload = decryptJson<{ text: string; cameraId: string }>(row.payload, row.nonce)
      return [{
        id: row.plate_id,
        siteId: row.site_id,
        cameraId: payload.cameraId,
        text: payload.text,
        observedAt: row.observed_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
      }]
    } catch {
      return []
    }
  })
}

export async function logPlateAccess(db: Db, userId: string, actorId: string, siteId: string, action: 'list' | 'store'): Promise<void> {
  const sealed = encryptJson({ actorId, siteId, action })
  await db.query(
    'INSERT INTO plate_access (user_id, access_id, payload, nonce) VALUES ($1, $2, $3, $4)',
    [userId, randomUUID(), sealed.payload, sealed.nonce],
  )
}

export async function saveVisit(db: Db, userId: string, visit: VisitRecord): Promise<void> {
  const sealed = encryptJson({ endedAt: visit.endedAt, points: visit.points })
  await db.query(
    `INSERT INTO person_visits (user_id, visit_id, site_id, started_at, payload, nonce)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, visit.id, visit.siteId, visit.startedAt, sealed.payload, sealed.nonce],
  )
}

export async function listVisits(db: Db, userId: string, siteId: string): Promise<VisitRecord[]> {
  const result = await db.query<{ visit_id: string; site_id: string; started_at: Date; payload: Buffer; nonce: Buffer }>(
    `SELECT visit_id, site_id, started_at, payload, nonce
     FROM person_visits WHERE user_id = $1 AND site_id = $2 ORDER BY started_at DESC LIMIT 50`,
    [userId, siteId],
  )
  return result.rows.flatMap((row) => {
    try {
      const payload = decryptJson<{ endedAt: string; points: { cameraId: string; at: string }[] }>(row.payload, row.nonce)
      return [{
        id: row.visit_id,
        siteId: row.site_id,
        startedAt: row.started_at.toISOString(),
        endedAt: payload.endedAt,
        points: payload.points,
      }]
    } catch {
      return []
    }
  })
}

export async function writeAimAudit(db: Db, audit: {
  operatorUserId: string
  userId: string
  siteId: string
  cameraId: string
  outcome: 'look' | 'ok' | 'block'
}): Promise<void> {
  await db.query(
    `INSERT INTO aim_audits (audit_id, operator_user_id, user_id, site_id, camera_id, outcome)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [randomUUID(), audit.operatorUserId, audit.userId, audit.siteId, audit.cameraId, audit.outcome],
  )
}

export async function deleteSiteMedia(db: Db, userId: string, siteId: string, held: ReadonlySet<string>): Promise<void> {
  if (!held.has('video')) {
    await db.query(
      `DELETE FROM camera_stills WHERE user_id = $1 AND camera_id IN (
         SELECT camera_id FROM cameras WHERE user_id = $1 AND site_id = $2
       )`,
      [userId, siteId],
    )
    await db.query('DELETE FROM camera_clips WHERE user_id = $1 AND site_id = $2', [userId, siteId])
    await db.query('DELETE FROM cameras WHERE user_id = $1 AND site_id = $2', [userId, siteId])
  }
  if (!held.has('plates')) await db.query('DELETE FROM plate_reads WHERE user_id = $1 AND site_id = $2', [userId, siteId])
  if (!held.has('visits')) await db.query('DELETE FROM person_visits WHERE user_id = $1 AND site_id = $2', [userId, siteId])
}
