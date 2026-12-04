import type pg from 'pg'
import type { CompactScan } from '../../shared/replay.js'
import { soleSiteAt } from '../../shared/siteScope.js'
import type { CellRecord, DeviceRecord, NetworkRecord } from '../../shared/types.js'
import { bssidHmac, decryptJson, encryptJson } from './crypto.js'
import { listSites } from './defender.js'
import { anchorFor, saveSiteAnchor } from './personal.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

const PAGE = 200

export async function backfillSiteScope(db: Db): Promise<void> {
  const pending = await db.query<{ user_id: string }>(
    'SELECT DISTINCT user_id::text AS user_id FROM scans WHERE site_checked = false',
  )
  for (const row of pending.rows) await backfillScans(db, row.user_id)
  const users = await db.query<{ id: string }>(
    'SELECT id::text AS id FROM users WHERE site_catalog_ready = false',
  )
  for (const row of users.rows) {
    await backfillCatalog(db, row.id)
    await migrateAnchor(db, row.id)
    await db.query('UPDATE users SET site_catalog_ready = true WHERE id = $1', [row.id])
  }
}

async function backfillScans(db: Db, userId: string): Promise<void> {
  const sites = await listSites(db, userId)
  for (;;) {
    const result = await db.query<{ scan_id: string; payload: Buffer; nonce: Buffer }>(
      `SELECT scan_id::text AS scan_id, payload, nonce
       FROM scans
       WHERE user_id = $1 AND site_checked = false
       ORDER BY observed_at ASC
       LIMIT $2`,
      [userId, PAGE],
    )
    if (result.rows.length === 0) return
    for (const row of result.rows) {
      let siteId: string | null = null
      let payload = row.payload
      let nonce = row.nonce
      try {
        const scan = decryptJson<CompactScan>(row.payload, row.nonce)
        siteId = soleSiteAt(sites, scan.lat, scan.lon)
        const sealed = encryptJson({ ...scan, siteId })
        payload = sealed.payload
        nonce = sealed.nonce
      } catch {
        siteId = null
      }
      await db.query(
        `UPDATE scans
         SET site_id = $3, site_checked = true, payload = $4, nonce = $5
         WHERE user_id = $1 AND scan_id = $2`,
        [userId, row.scan_id, siteId, payload, nonce],
      )
    }
    if (result.rows.length < PAGE) return
  }
}

async function backfillCatalog(db: Db, userId: string): Promise<void> {
  const sites = await listSites(db, userId)
  if (sites.length === 0) return
  await copyRows<NetworkRecord>(db, userId, sites, 'networks', 'network', (record) => record.bssid)
  await copyRows<DeviceRecord>(db, userId, sites, 'devices', 'device', (record) => record.address)
  await copyRows<CellRecord>(db, userId, sites, 'cells', 'cell', (record) => record.key)
}

async function copyRows<T extends { bestLat: number | null; bestLon: number | null; lastLat: number | null; lastLon: number | null }>(
  db: Db,
  userId: string,
  sites: Awaited<ReturnType<typeof listSites>>,
  table: 'networks' | 'devices' | 'cells',
  kind: 'network' | 'device' | 'cell',
  keyOf: (record: T) => string,
): Promise<void> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    `SELECT payload, nonce FROM ${table} WHERE user_id = $1`,
    [userId],
  )
  for (const row of result.rows) {
    let record: T
    try {
      record = decryptJson<T>(row.payload, row.nonce)
    } catch {
      continue
    }
    const lat = record.bestLat ?? record.lastLat
    const lon = record.bestLon ?? record.lastLon
    const siteId = soleSiteAt(sites, lat, lon)
    if (!siteId) continue
    const key = keyOf(record).trim().toLowerCase()
    if (!key) continue
    const sealed = encryptJson(record)
    await db.query(
      `INSERT INTO site_catalog (user_id, site_id, kind, item_hmac, payload, nonce, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT (user_id, site_id, kind, item_hmac) DO NOTHING`,
      [userId, siteId, kind, bssidHmac(key), sealed.payload, sealed.nonce],
    )
  }
}

async function migrateAnchor(db: Db, userId: string): Promise<void> {
  const anchor = await anchorFor(db, userId)
  if (anchor.status !== 'placed' || anchor.lat == null || anchor.lon == null || !anchor.bssid) return
  const siteId = soleSiteAt(await listSites(db, userId), anchor.lat, anchor.lon)
  if (!siteId) return
  const existing = await db.query('SELECT 1 FROM site_anchors WHERE user_id = $1 AND site_id = $2', [userId, siteId])
  if ((existing.rowCount ?? 0) > 0) return
  await saveSiteAnchor(db, userId, siteId, {
    status: 'placed',
    ssid: anchor.ssid ?? '',
    bssid: anchor.bssid ?? '',
    lat: anchor.lat,
    lon: anchor.lon,
    deviceLat: anchor.deviceLat ?? undefined,
    deviceLon: anchor.deviceLon ?? undefined,
    deviceObservedAt: anchor.deviceObservedAt,
  })
}
