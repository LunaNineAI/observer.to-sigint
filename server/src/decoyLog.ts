import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import {
  acceptDecoyConnections,
  DECOY_LOG_CAP,
  judgeIntrusion,
  normalizeExtraDecoys,
  type DecoyConnection,
} from '../../shared/intrusion.js'
import { joinedNetworkIsOwned } from '../../shared/ownedNetwork.js'
import type { SubnetHost } from '../../shared/ownedNetwork.js'
import type { SiteEvent, SiteRecord } from '../../shared/sites.js'
import { decryptJson, encryptJson } from './crypto.js'
import { saveSite } from './defender.js'
import { insertFindingEvents } from './findingLog.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

interface InventoryBody {
  hosts?: SubnetHost[]
}

export async function lanHostPair(
  db: Db,
  userId: string,
  siteId: string,
): Promise<{ hosts: SubnetHost[]; previousHosts: SubnetHost[] | null }> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    `SELECT payload, nonce FROM lan_inventories
     WHERE user_id = $1 AND site_id IS NOT DISTINCT FROM $2
     ORDER BY observed_at DESC
     LIMIT 2`,
    [userId, siteId],
  )
  const lists = result.rows.flatMap((row) => {
    try {
      const body = decryptJson<InventoryBody>(row.payload, row.nonce)
      return Array.isArray(body.hosts) ? [body.hosts] : []
    } catch {
      return []
    }
  })
  return { hosts: lists[0] ?? [], previousHosts: lists.length > 1 ? lists[1] ?? null : null }
}

export async function listDecoyConnections(db: Db, userId: string, siteId: string): Promise<DecoyConnection[]> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    `SELECT payload, nonce FROM decoy_connections
     WHERE user_id = $1 AND site_id = $2
     ORDER BY observed_at DESC
     LIMIT $3`,
    [userId, siteId, DECOY_LOG_CAP],
  )
  const rows = result.rows.flatMap((row) => {
    try {
      const body = decryptJson<DecoyConnection>(row.payload, row.nonce)
      return body && typeof body.ip === 'string' ? [body] : []
    } catch {
      return []
    }
  })
  return rows.reverse()
}

async function trimDecoyLog(db: Db, userId: string, siteId: string): Promise<void> {
  await db.query(
    `DELETE FROM decoy_connections
     WHERE user_id = $1 AND site_id = $2 AND connection_id IN (
       SELECT connection_id FROM decoy_connections
       WHERE user_id = $1 AND site_id = $2
       ORDER BY observed_at DESC
       OFFSET $3
     )`,
    [userId, siteId, DECOY_LOG_CAP],
  )
}

export async function appendDecoyConnections(
  db: Db,
  userId: string,
  siteId: string,
  rows: readonly DecoyConnection[],
): Promise<void> {
  for (const row of rows) {
    const sealed = encryptJson(row)
    await db.query(
      `INSERT INTO decoy_connections (connection_id, user_id, site_id, observed_at, payload, nonce)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), userId, siteId, row.at, sealed.payload, sealed.nonce],
    )
  }
  if (rows.length) await trimDecoyLog(db, userId, siteId)
}

export async function saveExtraDecoys(db: Db, userId: string, site: SiteRecord, value: unknown): Promise<string[]> {
  const extraDecoys = normalizeExtraDecoys(value)
  const next: SiteRecord = extraDecoys.length ? { ...site, extraDecoys } : { ...site }
  if (!extraDecoys.length) delete next.extraDecoys
  await saveSite(db, userId, next)
  return extraDecoys
}

export async function fileIntrusion(
  db: Db,
  userId: string,
  site: SiteRecord,
  rawConnections: unknown,
): Promise<{ event: SiteEvent | null; repeat: boolean; connections: DecoyConnection[] }> {
  const pair = await lanHostPair(db, userId, site.id)
  const accepted = acceptDecoyConnections(rawConnections, pair.hosts)
  await appendDecoyConnections(db, userId, site.id, accepted)
  const connections = await listDecoyConnections(db, userId, site.id)
  const now = accepted[accepted.length - 1]?.at ?? new Date().toISOString()
  const judgment = judgeIntrusion({
    touches: accepted,
    hosts: pair.hosts,
    previousHosts: pair.previousHosts,
    radioEvents: site.events ?? [],
    priorEvents: site.events ?? [],
    now,
  })
  const filed = judgment.events
  if (filed.length === 0) return { event: null, repeat: judgment.repeat, connections }
  const events = [...(site.events ?? []), ...filed].slice(-200)
  await saveSite(db, userId, { ...site, events })
  await insertFindingEvents(db, userId, filed.map((event) => ({ siteId: site.id, site: site.name, event })))
  return { event: filed[0] ?? null, repeat: false, connections }
}

export function claimMatches(site: SiteRecord, ssid: unknown, bssid: unknown): boolean {
  return joinedNetworkIsOwned(
    {
      ssid: typeof ssid === 'string' ? ssid : null,
      bssid: typeof bssid === 'string' ? bssid : null,
    },
    site.claims,
  )
}
