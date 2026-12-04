import { createHash } from 'node:crypto'
import type pg from 'pg'
import type { LoggedFinding } from '../../shared/changes.js'
import type { SiteEvent, SiteEventKind, SiteSeverity } from '../../shared/sites.js'
import { decryptJson, encryptJson } from './crypto.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

const PAGE = 200
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export interface FindingInsert {
  siteId: string
  site: string
  event: SiteEvent
}

export function findingEventId(siteId: string, event: SiteEvent): string {
  const hash = createHash('sha256')
    .update(`${siteId}\n${event.kind}\n${event.bssid.trim().toLowerCase()}\n${event.episode}\n${event.at}`)
    .digest()
  const bytes = Buffer.from(hash.subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export async function insertFindingEvents(db: Db, userId: string, rows: FindingInsert[]): Promise<void> {
  const unique = new Map<string, FindingInsert>()
  for (const row of rows) {
    if (!UUID.test(row.siteId) || Number.isNaN(Date.parse(row.event.at))) continue
    unique.set(findingEventId(row.siteId, row.event), row)
  }
  const entries = [...unique.entries()]
  for (let offset = 0; offset < entries.length; offset += PAGE) {
    const slice = entries.slice(offset, offset + PAGE)
    const ids: string[] = []
    const siteIds: string[] = []
    const times: string[] = []
    const payloads: string[] = []
    const nonces: string[] = []
    for (const [id, row] of slice) {
      const sealed = encryptJson({
        site: row.site,
        kind: row.event.kind,
        severity: row.event.severity,
        at: row.event.at,
        bssid: row.event.bssid,
        ssid: row.event.ssid,
        channel: row.event.channel,
        detail: row.event.detail,
        episode: row.event.episode,
      })
      ids.push(id)
      siteIds.push(row.siteId)
      times.push(row.event.at)
      payloads.push(sealed.payload.toString('hex'))
      nonces.push(sealed.nonce.toString('hex'))
    }
    await db.query(
      `INSERT INTO finding_events (user_id, event_id, site_id, observed_at, payload, nonce)
       SELECT $1, t.event_id::uuid, t.site_id::uuid, t.observed_at::timestamptz,
              decode(t.payload, 'hex'), decode(t.nonce, 'hex')
       FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
         AS t(event_id, site_id, observed_at, payload, nonce)
       ON CONFLICT (user_id, event_id) DO NOTHING`,
      [userId, ids, siteIds, times, payloads, nonces],
    )
  }
}

export async function listFindingEvents(db: Db, userId: string, limit: number | null, siteId: string | null = null): Promise<LoggedFinding[]> {
  const found: LoggedFinding[] = []
  let beforeTime: string | null = null
  let beforeId: string | null = null
  while (limit == null || found.length < limit) {
    const take = limit == null ? PAGE : Math.min(PAGE, limit - found.length)
    const result: { rows: { event_id: string; site_id: string; observed_at: Date; payload: Buffer; nonce: Buffer }[] } = beforeTime
      ? await db.query(
        `SELECT event_id, site_id, observed_at, payload, nonce FROM finding_events
         WHERE user_id = $1 AND ($2::uuid IS NULL OR site_id = $2)
           AND (observed_at, event_id) < ($3::timestamptz, $4::uuid)
         ORDER BY observed_at DESC, event_id DESC
         LIMIT $5`,
        [userId, siteId, beforeTime, beforeId, take],
      )
      : await db.query(
        `SELECT event_id, site_id, observed_at, payload, nonce FROM finding_events
         WHERE user_id = $1 AND ($2::uuid IS NULL OR site_id = $2)
         ORDER BY observed_at DESC, event_id DESC
         LIMIT $3`,
        [userId, siteId, take],
      )
    if (result.rows.length === 0) break
    for (const row of result.rows) {
      const item = unpackFinding(row.event_id, row.site_id, row.payload, row.nonce)
      if (item) found.push(item)
    }
    const last = result.rows[result.rows.length - 1]
    beforeId = last.event_id
    beforeTime = last.observed_at.toISOString()
    if (result.rows.length < take) break
  }
  return found
}

function unpackFinding(id: string, siteId: string, payload: Buffer, nonce: Buffer): LoggedFinding | null {
  try {
    const value = decryptJson<Partial<LoggedFinding>>(payload, nonce)
    if (!value || typeof value.site !== 'string' || typeof value.detail !== 'string') return null
    if (value.severity !== 'critical' && value.severity !== 'review') return null
    if (typeof value.at !== 'string' || typeof value.bssid !== 'string' || typeof value.episode !== 'string') return null
    if (typeof value.kind !== 'string' || typeof value.ssid !== 'string') return null
    return {
      id,
      siteId,
      site: value.site,
      kind: value.kind as SiteEventKind,
      severity: value.severity as SiteSeverity,
      at: value.at,
      bssid: value.bssid,
      ssid: value.ssid,
      channel: typeof value.channel === 'number' ? value.channel : null,
      detail: value.detail,
      episode: value.episode,
    }
  } catch {
    return null
  }
}
