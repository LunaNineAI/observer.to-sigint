import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Redis } from 'ioredis'
import pg from 'pg'
import { entitledPlan, isCompEmail, type Entitlement } from './comp.js'
import {
  acceptOrgInvite,
  cancelOrgInvite,
  createClientOrg,
  createOrgInvite,
  expireInviteToken,
  ensurePersonalOrg,
  listRoster,
  listVisibleOrgs,
  sendOrgInvite,
  memberCount,
  membershipCovered,
  removeOrgMember,
  resolveMembership,
  type OrgScope,
  type OrgSummary,
  type RosterInvite,
  type RosterMember,
} from './workspaces.js'
import { addDestination, listDestinations, markDestination, readDestinations, removeDestination, type StoredDestination } from './destinations.js'
import { sealPlaintextColumns } from './atRest.js'
import { splitSql } from './schemaSql.js'
import { bssidHmac, clientIpHmac, decryptJson, emailHmac, encryptJson } from './crypto.js'
import { browserFreshSql, browserStaleSql, deviceFreshSql, deviceSession, deviceStaleSql, sessionIsLive } from './sessionLife.js'
import { ApiError } from './http.js'
import { deleteOccupantRoom, insertOccupantAlerts, listOccupantAlerts, listOccupantRooms, readOccupantSettings, saveOccupantRoom, saveOccupantSettings } from './occupancyStore.js'
import { circleFor, snapshotFrom } from '../../shared/range.js'
import type { EvilTwinNotice, NewAdvertiserNotice, SiteRecord } from '../../shared/sites.js'
import { SCAN_BATCH_COUNT } from '../../shared/scanBatch.js'
import { normalizeBssid } from './merge.js'
import { inferScene, stripPing, trimHistory } from '../../shared/scene.js'
import { applyScanBatch } from './ingestBatch.js'
import { listFindingEvents } from './findingLog.js'
import { claimMatches, fileIntrusion, listDecoyConnections, saveExtraDecoys } from './decoyLog.js'
import { listPlaceRecords, savePlaceRecord } from './placeRuns.js'
import { DEFAULT_RADIUS_M, timingFor } from './dwell.js'
import type { DeepSeekCallKind, EnrichmentLookupRecord } from './enrichment/cache.js'
import { deepSeekCallHmac } from './enrichment/cache.js'
import {
  enrichmentIdentityHmac,
  enrichmentLookupHmac,
  inputForDevice,
  inputForNetwork,
  isEnrichmentInput,
  type EnrichmentInput,
} from './enrichment/input.js'
import {
  deleteDrive,
  hideSubject,
  listLabels,
  listQuestions,
  parseObservationWindow,
  pruneRetention,
  collectCompactScans,
  readingSummaries,
  replayScans,
  recentAnchorScans,
  retentionFor,
  trackFixes,
  saveLabels,
  saveQuestion,
  saveRetention,
  saveUnits,
  tombstoneSet,
  unitsFor,
} from './archive.js'
import { PRIVACY_VERSION, TOS_VERSION } from '../../shared/legal.js'
import { LOCAL_OPERATOR_BORN_ON, LOCAL_OPERATOR_EMAIL, LOCAL_OPERATOR_ID, LOCAL_OPERATOR_PROFILE } from '../../shared/localOperator.js'
import { parseUnitSystem } from '../../shared/units.js'
import { lookupPlaceParts, type PlaceParts } from './geocode.js'
import { readScore } from './scores.js'
import {
  acceptLegal,
  consentFor,
  deleteUser,
  ownedConsentFor,
  profileFor,
  saveDeviceProfile,
  saveOwnedConsent,
  saveProfile,
  saveSiteAnchor,
  siteAnchorFor,
  searchWifi,
  wipePersonal,
} from './personal.js'
import type { AccountProfile } from '../../shared/profile.js'
import type { AnchorDraft } from '../../shared/anchor.js'
import {
  createSite,
  deleteDisposition,
  deleteSite,
  listDispositions,
  listLanDevices,
  listLanHosts,
  listLanInventories,
  listReviews,
  listSites,
  listWalks,
  readLanChanges,
  readReview,
  readReviewById,
  replaceLanInventory,
  reviewCandidates,
  saveDisposition,
  saveReview,
  saveSite,
  updateSite,
} from './defender.js'
import { buildAskExcerpt, type AskBluetoothRow, type AskWifiRow } from './askExcerpt.js'
import {
  applySiteRegion,
  clipBytes,
  closeHolds,
  countSiteRows,
  createCamera,
  deleteClip,
  deleteSiteMedia,
  isSuspended,
  listCameras,
  listClips,
  listPlates,
  listVisits,
  presentClipIds,
  logPlateAccess,
  openHold,
  openHoldCategories,
  saveClip,
  savePlate,
  saveStill,
  saveVisit,
  setAimBlocked,
  setRecordMode,
  setRecordingSign,
  stillBytes,
  suspendAccount,
  writeAimAudit,
  type CameraRecord,
  type ClipMeta,
  type HoldCategory,
  type PlateRecord,
  type VisitRecord,
} from './cameraStore.js'
import { addPostalCode, postalCellKey, samePostalCell } from '../../shared/postal.js'
import { openRows } from './security.js'
import type {
  CellRecord,
  DeviceEnrichment,
  DeviceRecord,
  EnrichmentQueueStatus,
  NetworkRecord,
  OpenRow,
  PlaceInfo,
  RangeSnapshot,
  ScanAp,
  ScanCell,
  ScanDevice,
} from './types.js'

const { Pool } = pg

export interface PendingEnrichment {
  networks: NetworkRecord[]
  devices: DeviceRecord[]
}

export interface ScanInput {
  scanId: string
  observedAt: string
  lat: number | null
  lon: number | null
  accuracy: number | null
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
  speedMps: number | null
  wifiOn?: boolean
  bluetoothOn?: boolean
  cellOn?: boolean
  networks: ScanAp[]
  devices?: ScanDevice[]
  cells?: ScanCell[]
  driveId?: string | null
  scannerId?: string | null
  scannerLabel?: string | null
  interfaceNoiseDbm?: number | null
  interfaceBand?: string | null
  interfaceChannel?: number | null
  siteId?: string | null
  orgId?: string | null
}

export interface ClaimedEnrichmentJob {
  lookupHmac: Buffer
  input: EnrichmentInput
  attempts: number
}

function pack(value: unknown): string {
  const sealed = encryptJson(value)
  return JSON.stringify({
    payload: sealed.payload.toString('base64'),
    nonce: sealed.nonce.toString('base64'),
  })
}

function unpack<T>(raw: string): T {
  const sealed = JSON.parse(raw) as { payload: string; nonce: string }
  return decryptJson<T>(Buffer.from(sealed.payload, 'base64'), Buffer.from(sealed.nonce, 'base64'))
}

function asRecord(row: { payload: Buffer; nonce: Buffer }): NetworkRecord {
  return decryptJson<NetworkRecord>(row.payload, row.nonce)
}

function asDevice(row: { payload: Buffer; nonce: Buffer }): DeviceRecord {
  return decryptJson<DeviceRecord>(row.payload, row.nonce)
}

function asCell(row: { payload: Buffer; nonce: Buffer }): CellRecord {
  return decryptJson<CellRecord>(row.payload, row.nonce)
}

function asEnrichment(row: { payload: Buffer; nonce: Buffer }): DeviceEnrichment {
  return decryptJson<DeviceEnrichment>(row.payload, row.nonce)
}

function uniqueTwins(twins: EvilTwinNotice[]): EvilTwinNotice[] {
  const seen = new Set<string>()
  const unique: EvilTwinNotice[] = []
  for (const twin of twins) {
    const key = `${twin.site}\0${twin.bssid}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(twin)
  }
  return unique
}

function uniqueAdvertisers(rows: NewAdvertiserNotice[]): NewAdvertiserNotice[] {
  const seen = new Set<string>()
  const unique: NewAdvertiserNotice[] = []
  for (const row of rows) {
    const name = row.name.trim().toLowerCase()
    const key = name ? `${row.site}\0name:${name}` : `${row.site}\0addr:${row.address}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(row)
  }
  return unique
}

function completeSnapshot(snapshot: RangeSnapshot): RangeSnapshot {
  return {
    ...snapshot,
    heardDevices: snapshot.heardDevices ?? [],
    rooms: snapshot.rooms ?? [],
    movers: snapshot.movers ?? [],
    history: snapshot.history ?? [],
    postalCodes: snapshot.postalCodes ?? [],
  }
}

function userKey(userId: string, suffix: string): string {
  return `u:${userId}:${suffix}`
}

function emptyRange(): RangeSnapshot {
  const timing = timingFor(DEFAULT_RADIUS_M, null)
  return {
    heard: [],
    heardDevices: [],
    radiusM: DEFAULT_RADIUS_M,
    phone: { lat: null, lon: null, accuracy: null, altitudeM: null, verticalAccuracyM: null, relativeM: null },
    speedMps: null,
    dwellSeconds: timing.dwellSeconds,
    scanPeriodSeconds: timing.scanPeriodSeconds,
    rooms: [],
    movers: [],
    history: [],
    postalCodes: [],
  }
}

const MIGRATION_LOCK = 81420126

function deadlock(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '40P01'
}

async function queryUntilSettled(client: pg.PoolClient, text: string, values?: unknown[]): Promise<pg.QueryResult> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return values ? await client.query(text, values) : await client.query(text)
    } catch (error) {
      if (!deadlock(error) || attempt >= 5) throw error
      await new Promise((resolve) => setTimeout(resolve, attempt * 100))
    }
  }
}

function retryingDb(client: pg.PoolClient): Pick<pg.Pool, 'query'> {
  return {
    query: ((text: string, values?: unknown[]) => queryUntilSettled(client, text, values)) as pg.Pool['query'],
  }
}

function enrichmentErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  const status = /DeepSeek request failed \((\d{3})\)/.exec(message)
  if (status) return `DeepSeek request failed (${status[1]})`
  if (/no structured output/i.test(message)) return 'DeepSeek returned no structured output'
  if (/invalid JSON/i.test(message)) return 'DeepSeek returned invalid JSON'
  if (/no evidence/i.test(message)) return 'DeepSeek search returned no evidence'
  return 'device enrichment failed'
}

export class Store {
  private localUser: { id: string; email: string } | null = null

  constructor(
    private readonly db: pg.Pool,
    private readonly redis: Redis,
  ) {}

  static async connect(): Promise<Store> {
    const connectionString = process.env.DATABASE_URL ?? ''
    const redisUrl = process.env.REDIS_URL ?? ''
    if (!connectionString) throw new Error('DATABASE_URL is required')
    if (!redisUrl) throw new Error('REDIS_URL is required')
    const caPath = process.env.PGSSLROOTCERT
    const redisCa = process.env.REDIS_CA
    if (Boolean(caPath) !== Boolean(redisCa)) throw new Error('PGSSLROOTCERT and REDIS_CA must be set together')
    const db = new Pool(caPath
      ? {
          connectionString: connectionString.replace(/([?&])sslmode=[^&]*/g, '$1').replace(/[?&]$/, ''),
          ssl: {
            ca: readFileSync(caPath),
            rejectUnauthorized: true,
            servername: 'localhost',
          },
        }
      : { connectionString })
    db.on('error', (error: Error) => {
      console.error(error.message || 'database connection dropped')
    })
    const redis = new Redis(redisUrl, {
      ...(redisCa ? { tls: { ca: readFileSync(redisCa), servername: 'localhost' } } : {}),
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    })
    const store = new Store(db, redis)
    await store.ready()
    return store
  }

  private async ready(): Promise<void> {
    let last: unknown
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        await this.db.query('SELECT 1')
        if (this.redis.status === 'wait' || this.redis.status === 'end') await this.redis.connect()
        await this.redis.ping()
        return
      } catch (error) {
        last = error
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
    }
    throw last
  }

  async backfillSites(): Promise<void> {
    const { backfillSiteScope } = await import('./siteBackfill.js')
    await backfillSiteScope(this.db)
  }

  async migrate(): Promise<void> {
    const client = await this.db.connect()
    let unlockFailed = false
    try {
      await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK])
      const db = retryingDb(client)
      const legacy = await db.query<{ legacy: number; scoped: number }>(`
        SELECT
          (SELECT count(*)::int FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'networks' AND column_name = 'bssid_hmac') AS legacy,
          (SELECT count(*)::int FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'networks' AND column_name = 'user_id') AS scoped
      `)
      if ((legacy.rows[0]?.legacy ?? 0) > 0 && (legacy.rows[0]?.scoped ?? 0) === 0) {
        await db.query('DROP TABLE IF EXISTS networks, devices, cells, applied_scans, range_snapshot CASCADE')
        await this.deleteLegacyRedis()
      }
      const sql = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
      for (const statement of splitSql(sql)) await db.query(statement)
      await sealPlaintextColumns(db)
      await this.redis.config('SET', 'save', '').catch(() => undefined)
      await this.redis.config('SET', 'appendonly', 'no').catch(() => undefined)
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {
        unlockFailed = true
      })
      client.release(unlockFailed ? new Error('migration lock') : undefined)
    }
  }

  private async deleteLegacyRedis(): Promise<void> {
    await this.redis.del('range:heard', 'range:circle', 'place:phone')
    for (const pattern of ['ap:*', 'postal:*']) {
      let cursor = '0'
      do {
        const [next, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200)
        cursor = next
        if (keys.length) await this.redis.del(...keys)
      } while (cursor !== '0')
    }
  }

  async claimRate(bucket: string, limit: number, windowSec: number): Promise<boolean> {
    if (!/^auth:[a-z]+:(?:[0-9a-f:.]+|unknown):\d+$/i.test(bucket) || bucket.length > 120) return false
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) return false
    if (!Number.isInteger(windowSec) || windowSec < 1 || windowSec > 3600) return false
    const count = await this.redis.incr(bucket)
    if (count === 1) await this.redis.expire(bucket, windowSec)
    return count <= limit
  }

  async close(): Promise<void> {
    await this.redis.quit()
    await this.db.end()
  }

  async ingest(userId: string, scan: ScanInput, actorId = userId): Promise<{ applied: boolean; snapshot: RangeSnapshot; evilTwins: EvilTwinNotice[]; newAdvertisers: NewAdvertiserNotice[]; pendingEnrichment: PendingEnrichment; alertCritical: boolean }> {
    const result = await this.ingestMany(userId, [scan], actorId)
    return {
      applied: result.applied > 0,
      snapshot: result.snapshot,
      evilTwins: result.evilTwins,
      newAdvertisers: result.newAdvertisers,
      pendingEnrichment: result.pendingEnrichment,
      alertCritical: result.alertCritical,
    }
  }

  async ingestMany(userId: string, scans: ScanInput[], actorId = userId): Promise<{ applied: number; snapshot: RangeSnapshot; evilTwins: EvilTwinNotice[]; newAdvertisers: NewAdvertiserNotice[]; pendingEnrichment: PendingEnrichment; alertCritical: boolean }> {
    const ordered = [...scans].sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt)).slice(0, SCAN_BATCH_COUNT)
    const siteIds = [...new Set(ordered.flatMap((scan) => typeof scan.siteId === 'string' && scan.siteId ? [scan.siteId] : []))]
    const previous = new Map<string, RangeSnapshot>()
    for (const siteId of siteIds) previous.set(siteId, await this.readSnapshot(userId, siteId))
    const prepared = []
    for (const scan of ordered) {
      prepared.push({ scan, placeParts: await this.cachedPlaceParts(userId, scan.lat, scan.lon) })
    }
    const client = await this.db.connect()
    const emptyEnrichment: PendingEnrichment = { networks: [], devices: [] }
    try {
      await client.query('BEGIN')
      const history = new Map<string, RangeSnapshot['history']>()
      for (const [siteId, snapshot] of previous) history.set(siteId, snapshot.history)
      const batch = await applyScanBatch(
        client,
        userId,
        prepared,
        actorId,
        async (lat, lon) => (await this.cachedPlaceParts(userId, lat, lon))?.postalCode ?? null,
        history,
      )
      if (batch.applied.length === 0) {
        await client.query('ROLLBACK')
        const siteId = siteIds[0]
        return { applied: 0, snapshot: siteId ? await this.readSnapshot(userId, siteId) : emptyRange(), evilTwins: [], newAdvertisers: [], pendingEnrichment: emptyEnrichment, alertCritical: false }
      }
      const filed = new Map<string, typeof batch.applied>()
      for (const outcome of batch.applied) {
        if (!outcome.siteId) continue
        const list = filed.get(outcome.siteId) ?? []
        list.push(outcome)
        filed.set(outcome.siteId, list)
      }
      let snapshot = emptyRange()
      for (const [siteId, outcomes] of filed) {
        const prior = previous.get(siteId) ?? emptyRange()
        let siteHistory = prior.history.map(stripPing)
        let postalCodes = prior.postalCodes
        const rawPings = []
        for (const outcome of outcomes) {
          rawPings.push(outcome.rawPing)
          siteHistory = trimHistory([...siteHistory, stripPing(outcome.rawPing)])
          postalCodes = addPostalCode(postalCodes, outcome.postalCode)
        }
        const last = outcomes[outcomes.length - 1]
        const scene = inferScene(trimHistory([...prior.history, ...rawPings]), prior.rooms)
        snapshot = {
          ...snapshotFrom(last.heard, last.fix, last.speedMps, postalCodes),
          heardDevices: last.devices,
          rooms: scene.rooms,
          movers: scene.movers,
          history: siteHistory,
        }
        const sealedSnapshot = encryptJson(snapshot)
        await client.query(
          `INSERT INTO range_snapshot (user_id, site_id, payload, nonce, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (user_id, site_id) DO UPDATE
           SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
          [userId, siteId, sealedSnapshot.payload, sealedSnapshot.nonce],
        )
      }
      await client.query('COMMIT')
      for (const siteId of filed.keys()) {
        const stored = await this.readSnapshot(userId, siteId)
        await this.cacheHeard(userId, siteId, stored)
      }
      return {
        applied: batch.applied.length,
        snapshot,
        evilTwins: uniqueTwins(batch.applied.flatMap((outcome) => outcome.evilTwins)),
        newAdvertisers: uniqueAdvertisers(batch.applied.flatMap((outcome) => outcome.newAdvertisers)),
        pendingEnrichment: { networks: batch.enrichNetworks, devices: batch.enrichDevices },
        alertCritical: batch.alertCritical,
      }
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async range(userId: string, siteId: string): Promise<RangeSnapshot> {
    const cached = await this.redis.get(userKey(userId, `range:heard:${siteId}`))
    if (cached) return completeSnapshot(unpack<RangeSnapshot>(cached))
    const snapshot = await this.readSnapshot(userId, siteId)
    await this.cacheRange(userId, siteId, snapshot, snapshot.heard)
    return snapshot
  }

  async map(userId: string, siteId: string): Promise<{
    snapshot: RangeSnapshot
    circle: NetworkRecord[]
    networks: NetworkRecord[]
    devices: DeviceRecord[]
    cells: CellRecord[]
  }> {
    const networks = await this.rawSiteRows<NetworkRecord>(userId, siteId, 'network')
    const devices = await this.rawSiteRows<DeviceRecord>(userId, siteId, 'device')
    const cells = await this.rawSiteRows<CellRecord>(userId, siteId, 'cell')
    const enrichments = await this.enrichmentResultMap(networks, devices)
    const enrichedNetworks = this.withNetworkEnrichment(networks, enrichments)
    const enrichedDevices = this.withDeviceEnrichment(devices, enrichments)
    const snapshot = await this.range(userId, siteId)
    const circleKey = userKey(userId, `range:circle:${siteId}`)
    const cached = await this.redis.get(circleKey)
    const circle = cached ? unpack<NetworkRecord[]>(cached) : circleFor(enrichedNetworks, snapshot)
    if (!cached) {
      const ttl = Math.max(1, Math.ceil(snapshot.scanPeriodSeconds))
      await this.redis.set(circleKey, pack(circle), 'EX', ttl)
    }
    return { snapshot, circle, networks: enrichedNetworks, devices: enrichedDevices, cells }
  }

  async siteOpen(userId: string, siteId: string): Promise<OpenRow[]> {
    return openRows(await this.siteNetworks(userId, siteId))
  }

  async open(userId: string): Promise<OpenRow[]> {
    return openRows(await this.catalog(userId))
  }

  async siteNetworks(userId: string, siteId: string): Promise<NetworkRecord[]> {
    const records = await this.rawSiteRows<NetworkRecord>(userId, siteId, 'network')
    return this.withNetworkEnrichment(records, await this.enrichmentResultMap(records, []))
  }

  async siteDevices(userId: string, siteId: string): Promise<DeviceRecord[]> {
    const records = await this.rawSiteRows<DeviceRecord>(userId, siteId, 'device')
    return this.withDeviceEnrichment(records, await this.enrichmentResultMap([], records))
  }

  async siteCells(userId: string, siteId: string): Promise<CellRecord[]> {
    return this.rawSiteRows<CellRecord>(userId, siteId, 'cell')
  }

  private async rawSiteRows<T>(userId: string, siteId: string, kind: 'network' | 'device' | 'cell'): Promise<T[]> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      `SELECT payload, nonce FROM site_catalog
       WHERE user_id = $1 AND site_id = $2 AND kind = $3
       ORDER BY updated_at DESC`,
      [userId, siteId, kind],
    )
    return result.rows.flatMap((row) => {
      try {
        return [decryptJson<T>(row.payload, row.nonce)]
      } catch {
        return []
      }
    })
  }

  async catalog(userId: string): Promise<NetworkRecord[]> {
    const records = await this.rawCatalog(userId)
    return this.withNetworkEnrichment(records, await this.enrichmentResultMap(records, []))
  }

  private async rawCatalog(userId: string): Promise<NetworkRecord[]> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      'SELECT payload, nonce FROM networks WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId],
    )
    return result.rows.map(asRecord)
  }

  async devices(userId: string): Promise<DeviceRecord[]> {
    const records = await this.rawDevices(userId)
    return this.withDeviceEnrichment(records, await this.enrichmentResultMap([], records))
  }

  private async rawDevices(userId: string): Promise<DeviceRecord[]> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      'SELECT payload, nonce FROM devices WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId],
    )
    return result.rows.map(asDevice)
  }

  async cells(userId: string): Promise<CellRecord[]> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      'SELECT payload, nonce FROM cells WHERE user_id = $1 ORDER BY updated_at DESC',
      [userId],
    )
    return result.rows.map(asCell)
  }

  private enrichmentFor(input: EnrichmentInput, enrichments: Map<string, DeviceEnrichment>): DeviceEnrichment | null {
    return enrichments.get(enrichmentIdentityHmac(input).toString('hex'))
      ?? enrichments.get(enrichmentLookupHmac(input).toString('hex'))
      ?? null
  }

  private withNetworkEnrichment(records: NetworkRecord[], enrichments: Map<string, DeviceEnrichment>): NetworkRecord[] {
    return records.map((record) => {
      const input = inputForNetwork(record)
      const enrichment = input ? this.enrichmentFor(input, enrichments) : null
      return { ...record, enrichment }
    })
  }

  private withDeviceEnrichment(records: DeviceRecord[], enrichments: Map<string, DeviceEnrichment>): DeviceRecord[] {
    return records.map((record) => {
      const input = inputForDevice(record)
      const enrichment = input ? this.enrichmentFor(input, enrichments) : null
      return { ...record, enrichment }
    })
  }

  private async enrichmentResultMap(networks: NetworkRecord[], devices: DeviceRecord[]): Promise<Map<string, DeviceEnrichment>> {
    const keys = new Map<string, string>()
    const add = (input: EnrichmentInput | null) => {
      if (!input) return
      for (const hmac of [enrichmentIdentityHmac(input), enrichmentLookupHmac(input)]) {
        keys.set(hmac.toString('hex'), hmac.toString('hex'))
      }
    }
    for (const record of networks) add(inputForNetwork(record))
    for (const record of devices) add(inputForDevice(record))
    const values = new Map<string, DeviceEnrichment>()
    const list = [...keys.values()]
    const chunk = 400
    for (let start = 0; start < list.length; start += chunk) {
      const slice = list.slice(start, start + chunk)
      const result = await this.db.query<{ lookup_hmac: Buffer; payload: Buffer; nonce: Buffer }>(
        `SELECT lookup_hmac, payload, nonce
         FROM enrichment_results
         WHERE lookup_hmac IN (SELECT decode(item, 'hex') FROM unnest($1::text[]) AS item)`,
        [slice],
      )
      for (const row of result.rows) {
        try {
          values.set(row.lookup_hmac.toString('hex'), asEnrichment(row))
        } catch {
          console.error('failed to decrypt an enrichment result')
        }
      }
    }
    return values
  }

  async enqueueEnrichmentRecords(networks: NetworkRecord[], devices: DeviceRecord[]): Promise<number> {
    const inputs = [
      ...networks.map(inputForNetwork),
      ...devices.map(inputForDevice),
    ].filter((input): input is EnrichmentInput => input != null)
    const unique = new Map(inputs.map((input) => [enrichmentIdentityHmac(input).toString('hex'), input]))
    const lookups: string[] = []
    const payloads: string[] = []
    const nonces: string[] = []
    const legacy: string[] = []
    for (const input of unique.values()) {
      const sealed = encryptJson(input)
      lookups.push(enrichmentIdentityHmac(input).toString('hex'))
      payloads.push(sealed.payload.toString('hex'))
      nonces.push(sealed.nonce.toString('hex'))
      legacy.push(enrichmentLookupHmac(input).toString('hex'))
    }
    let queued = 0
    const chunk = 200
    for (let start = 0; start < lookups.length; start += chunk) {
      const result = await this.db.query(
        `INSERT INTO enrichment_jobs (
           lookup_hmac, payload, nonce, status, attempts, available_at, locked_at, last_error, created_at, updated_at
         )
         SELECT decode(t.lookup_hmac, 'hex'), decode(t.payload, 'hex'), decode(t.nonce, 'hex'),
                'pending', 0, now(), NULL, NULL, now(), now()
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS t(lookup_hmac, payload, nonce, legacy_hmac)
         WHERE NOT EXISTS (
           SELECT 1 FROM enrichment_results
           WHERE lookup_hmac = decode(t.lookup_hmac, 'hex') AND refresh_after > now()
         )
         AND NOT EXISTS (
           SELECT 1 FROM enrichment_results
           WHERE lookup_hmac = decode(t.legacy_hmac, 'hex') AND refresh_after > now()
         )
         ON CONFLICT (lookup_hmac) DO UPDATE
         SET payload = EXCLUDED.payload,
             nonce = EXCLUDED.nonce,
             status = 'pending',
             attempts = 0,
             available_at = now(),
             locked_at = NULL,
             last_error = NULL,
             updated_at = now()
         WHERE enrichment_jobs.status = 'failed'
           AND enrichment_jobs.updated_at < now() - interval '1 day'
         RETURNING lookup_hmac`,
        [
          lookups.slice(start, start + chunk),
          payloads.slice(start, start + chunk),
          nonces.slice(start, start + chunk),
          legacy.slice(start, start + chunk),
        ],
      )
      queued += result.rowCount ?? 0
    }
    return queued
  }

  async enqueueEnrichmentBackfill(): Promise<number> {
    const [networks, devices] = await Promise.all([
      this.db.query<{ payload: Buffer; nonce: Buffer }>('SELECT payload, nonce FROM networks'),
      this.db.query<{ payload: Buffer; nonce: Buffer }>('SELECT payload, nonce FROM devices'),
    ])
    return this.enqueueEnrichmentRecords(networks.rows.map(asRecord), devices.rows.map(asDevice))
  }

  async claimEnrichmentJob(): Promise<ClaimedEnrichmentJob | null> {
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query<{
        lookup_hmac: Buffer
        payload: Buffer
        nonce: Buffer
        attempts: number
      }>(
        `SELECT lookup_hmac, payload, nonce, attempts
         FROM enrichment_jobs
         WHERE (status = 'pending' AND available_at <= now())
            OR (status = 'failed' AND available_at <= now())
            OR (status = 'processing' AND locked_at < now() - interval '30 minutes')
         ORDER BY available_at, created_at
         FOR UPDATE SKIP LOCKED
         LIMIT 1`,
      )
      if (!result.rowCount) {
        await client.query('COMMIT')
        return null
      }
      const row = result.rows[0]
      const attempts = row.attempts + 1
      let input: unknown
      try {
        input = decryptJson<unknown>(row.payload, row.nonce)
      } catch {
        input = null
      }
      if (!isEnrichmentInput(input)) {
        await client.query(
          `UPDATE enrichment_jobs
           SET status = 'failed',
               attempts = $2,
               available_at = now() + interval '1 day',
               locked_at = NULL,
               last_error = 'invalid encrypted enrichment job payload',
               updated_at = now()
           WHERE lookup_hmac = $1`,
          [row.lookup_hmac, attempts],
        )
        await client.query('COMMIT')
        return null
      }
      await client.query(
        `UPDATE enrichment_jobs
         SET status = 'processing', attempts = $2, locked_at = now(), updated_at = now()
         WHERE lookup_hmac = $1`,
        [row.lookup_hmac, attempts],
      )
      await client.query('COMMIT')
      return {
        lookupHmac: row.lookup_hmac,
        input,
        attempts,
      }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async completeEnrichmentJob(
    lookupHmac: Buffer,
    enrichment: DeviceEnrichment,
    refreshDays = 30,
  ): Promise<void> {
    const days = Number.isFinite(refreshDays) ? Math.max(1, Math.min(365, Math.round(refreshDays))) : 30
    const refreshAfter = new Date(Date.now() + days * 86_400_000)
    const sealed = encryptJson(enrichment)
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      await client.query(
        `INSERT INTO enrichment_results (lookup_hmac, payload, nonce, refreshed_at, refresh_after)
         VALUES ($1, $2, $3, now(), $4)
         ON CONFLICT (lookup_hmac) DO UPDATE
         SET payload = EXCLUDED.payload,
             nonce = EXCLUDED.nonce,
             refreshed_at = now(),
             refresh_after = EXCLUDED.refresh_after`,
        [lookupHmac, sealed.payload, sealed.nonce, refreshAfter],
      )
      await client.query('DELETE FROM enrichment_jobs WHERE lookup_hmac = $1', [lookupHmac])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async failEnrichmentJob(
    lookupHmac: Buffer,
    attempts: number,
    error: unknown,
    maxAttempts = 4,
  ): Promise<void> {
    const message = enrichmentErrorMessage(error)
    if (attempts >= maxAttempts) {
      await this.db.query(
        `UPDATE enrichment_jobs
         SET status = 'failed',
             available_at = now() + interval '1 day',
             locked_at = NULL,
             last_error = $2,
             updated_at = now()
         WHERE lookup_hmac = $1`,
        [lookupHmac, message],
      )
      return
    }
    const delaySeconds = Math.min(3600, 15 * (2 ** Math.max(0, attempts - 1)))
    const availableAt = new Date(Date.now() + delaySeconds * 1000)
    await this.db.query(
      `UPDATE enrichment_jobs
       SET status = 'pending',
           available_at = $2,
           locked_at = NULL,
           last_error = $3,
           updated_at = now()
       WHERE lookup_hmac = $1`,
      [lookupHmac, availableAt, message],
    )
  }

  async readDeepSeekCall(kind: DeepSeekCallKind, request: unknown): Promise<unknown | null> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      `SELECT payload, nonce
       FROM deepseek_calls
       WHERE call_hmac = $1 AND kind = $2 AND expires_at > now()`,
      [deepSeekCallHmac(kind, request), kind],
    )
    const row = result.rows[0]
    if (!row) return null
    try {
      return decryptJson<unknown>(row.payload, row.nonce)
    } catch {
      console.error('failed to decrypt a DeepSeek call')
      return null
    }
  }

  async writeDeepSeekCall(kind: DeepSeekCallKind, request: unknown, response: unknown): Promise<void> {
    const sealed = encryptJson(response)
    const expiresAt = new Date(Date.now() + this.deepSeekCacheDays() * 86_400_000)
    await this.db.query(
      `INSERT INTO deepseek_calls (call_hmac, kind, payload, nonce, created_at, expires_at)
       VALUES ($1, $2, $3, $4, now(), $5)
       ON CONFLICT (call_hmac) DO UPDATE
       SET kind = EXCLUDED.kind,
           payload = EXCLUDED.payload,
           nonce = EXCLUDED.nonce,
           created_at = now(),
           expires_at = EXCLUDED.expires_at`,
      [deepSeekCallHmac(kind, request), kind, sealed.payload, sealed.nonce, expiresAt],
    )
  }

  async pruneDeepSeekCalls(): Promise<void> {
    await this.db.query('DELETE FROM deepseek_calls WHERE expires_at <= now()')
  }

  async saveEnrichmentLookup(lookupHmac: Buffer, record: EnrichmentLookupRecord): Promise<void> {
    const sealed = encryptJson(record)
    await this.db.query(
      `INSERT INTO enrichment_lookups (lookup_hmac, payload, nonce, created_at, updated_at)
       VALUES ($1, $2, $3, now(), now())
       ON CONFLICT (lookup_hmac) DO UPDATE
       SET payload = EXCLUDED.payload,
           nonce = EXCLUDED.nonce,
           updated_at = now()`,
      [lookupHmac, sealed.payload, sealed.nonce],
    )
  }

  private deepSeekCacheDays(): number {
    const value = Number(process.env.ENRICHMENT_REFRESH_DAYS ?? 30)
    return Number.isFinite(value) ? Math.max(1, Math.min(365, Math.round(value))) : 30
  }

  async enrichmentStatus(enabled: boolean): Promise<EnrichmentQueueStatus> {
    const [jobs, complete] = await Promise.all([
      this.db.query<{ status: 'pending' | 'processing' | 'failed'; count: string }>(
        'SELECT status, count(*)::text AS count FROM enrichment_jobs GROUP BY status',
      ),
      this.db.query<{ count: string }>('SELECT count(*)::text AS count FROM enrichment_results'),
    ])
    const counts = { pending: 0, processing: 0, failed: 0 }
    for (const row of jobs.rows) counts[row.status] = Number(row.count)
    return {
      enabled,
      ...counts,
      complete: Number(complete.rows[0]?.count ?? 0),
    }
  }

  async rememberPostalCode(userId: string, lat: number, lon: number, code: string | null): Promise<void> {
    try {
      await this.redis.set(userKey(userId, `postal:${postalCellKey(lat, lon)}`), pack({ code }), 'EX', 30 * 24 * 60 * 60)
    } catch {
      return
    }
  }

  async postalCodeFor(userId: string, lat: number, lon: number): Promise<string | null> {
    return this.cachedPostalCode(userId, lat, lon)
  }

  async appearanceCodes(userId: string, bssid: string, lat: number, lon: number, postalCode: string | null): Promise<string[]> {
    let codes = addPostalCode([], postalCode)
    try {
      const record = await this.readNetwork(userId, bssid)
      codes = addPostalCode(record?.postalCodes, postalCode)
      const points = [
        [record?.bestLat, record?.bestLon],
        [record?.lastLat, record?.lastLon],
      ] as const
      const seen = new Set<string>()
      for (const [pointLat, pointLon] of points) {
        if (pointLat == null || pointLon == null || samePostalCell(lat, lon, pointLat, pointLon)) continue
        const key = postalCellKey(pointLat, pointLon)
        if (seen.has(key)) continue
        seen.add(key)
        codes = addPostalCode(codes, await this.cachedPostalCode(userId, pointLat, pointLon))
      }
    } catch {
      return codes
    }
    return codes
  }

  async saveNetworkPlace(userId: string, bssid: string, place: PlaceInfo, postalCodes: string[]): Promise<NetworkRecord> {
    const hmac = bssidHmac(normalizeBssid(bssid))
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      const existingRow = await client.query<{ payload: Buffer; nonce: Buffer }>(
        'SELECT payload, nonce FROM networks WHERE user_id = $1 AND bssid_hmac = $2 FOR UPDATE',
        [userId, hmac],
      )
      if (!existingRow.rowCount) {
        await client.query('ROLLBACK')
        throw new Error('unknown network')
      }
      const record = asRecord(existingRow.rows[0])
      record.place = place
      record.postalCodes = postalCodes.reduce<string[]>((codes, code) => addPostalCode(codes, code), record.postalCodes ?? [])
      const sealed = encryptJson(record)
      await client.query(
        'UPDATE networks SET payload = $2, nonce = $3, updated_at = now() WHERE user_id = $4 AND bssid_hmac = $1',
        [hmac, sealed.payload, sealed.nonce, userId],
      )
      await client.query('COMMIT')
      await this.redis.set(userKey(userId, `ap:${hmac.toString('hex')}`), pack(record), 'EX', 300)
      return record
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async savePhonePlace(userId: string, place: PlaceInfo, postalCode: string | null): Promise<string[]> {
    await this.redis.set(userKey(userId, 'place:phone'), pack(place), 'EX', 86_400)
    return addPostalCode([], postalCode)
  }

  async ensureLocalOperator(): Promise<{ id: string; email: string }> {
    if (this.localUser) return this.localUser
    const email = LOCAL_OPERATOR_EMAIL
    const sealed = encryptJson(email)
    const hmac = emailHmac(email)
    const byEmail = await this.db.query<{ id: string }>('SELECT id FROM users WHERE email_hmac = $1', [hmac])
    let id = byEmail.rows[0]?.id ?? ''
    if (!id) {
      const byId = await this.db.query<{ id: string }>('SELECT id FROM users WHERE id = $1', [LOCAL_OPERATOR_ID])
      id = byId.rows[0]?.id ?? ''
    }
    if (!id) {
      await this.db.query(
        `INSERT INTO users (id, email_hmac, email_payload, email_nonce)
         VALUES ($1, $2, $3, $4)`,
        [LOCAL_OPERATOR_ID, hmac, sealed.payload, sealed.nonce],
      )
      id = LOCAL_OPERATOR_ID
    }
    const accepted = await this.acceptLegal(id, LOCAL_OPERATOR_BORN_ON, TOS_VERSION, PRIVACY_VERSION)
    if (accepted !== 'ok') throw new Error('local operator could not be opened')
    const profile = await this.profileFor(id)
    if (!profile.completed) await this.saveProfile(id, LOCAL_OPERATOR_PROFILE)
    await ensurePersonalOrg(this.db, id)
    const user = await this.userById(id)
    if (!user) throw new Error('local operator was not created')
    this.localUser = user
    return user
  }

  async upsertUser(email: string): Promise<{ id: string; email: string }> {
    const normalized = email.trim().toLowerCase()
    const sealed = encryptJson(normalized)
    const result = await this.db.query<{ id: string; email_payload: Buffer; email_nonce: Buffer }>(
      `INSERT INTO users (id, email_hmac, email_payload, email_nonce)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (email_hmac) DO UPDATE SET email_hmac = users.email_hmac
       RETURNING id, email_payload, email_nonce`,
      [randomUUID(), emailHmac(normalized), sealed.payload, sealed.nonce],
    )
    const row = result.rows[0]
    const user = { id: row.id, email: decryptJson<string>(row.email_payload, row.email_nonce) }
    await ensurePersonalOrg(this.db, user.id)
    return user
  }

  async userById(id: string): Promise<{ id: string; email: string } | null> {
    const result = await this.db.query<{ id: string; email_payload: Buffer; email_nonce: Buffer }>(
      'SELECT id, email_payload, email_nonce FROM users WHERE id = $1',
      [id],
    )
    const row = result.rows[0]
    if (!row) return null
    return { id: row.id, email: decryptJson<string>(row.email_payload, row.email_nonce) }
  }

  async createSession(
    userId: string,
    sessionId: string,
    client: string,
    label: string,
    ip: string | null = null,
    replace = false,
  ): Promise<void> {
    if (!replace) {
      await this.db.query(
        `INSERT INTO sessions (session_id, user_id, client, label, ip_hmac)
         VALUES ($1, $2, $3, $4, $5)`,
        [sessionId, userId, client, label.slice(0, 80), ip ? clientIpHmac(ip) : null],
      )
      return
    }
    await this.db.query(
      `WITH created AS (
         INSERT INTO sessions (session_id, user_id, client, label, ip_hmac)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING session_id, user_id, created_at
       )
       UPDATE sessions AS older
       SET revoked_at = now(), ip = NULL, ip_hmac = NULL
       FROM created
       WHERE older.user_id = created.user_id
         AND older.session_id <> created.session_id
         AND older.revoked_at IS NULL
         AND (
           older.created_at < created.created_at
           OR (older.created_at = created.created_at AND older.session_id < created.session_id)
         )`,
      [sessionId, userId, client, label.slice(0, 80), ip ? clientIpHmac(ip) : null],
    )
  }

  async sessionLockRequired(userId: string, email: string): Promise<boolean> {
    if (isCompEmail(email)) return false
    const result = await this.db.query(
      `SELECT 1
       FROM subscriptions
       WHERE user_id = $1
         AND status = 'active'
         AND plan IN ('pro', 'team', 'free')
       UNION
       SELECT 1
       FROM memberships
       JOIN orgs ON orgs.id = memberships.org_id
       JOIN subscriptions ON subscriptions.user_id = orgs.owner_user_id
       WHERE memberships.user_id = $1
         AND memberships.role = 'operator'
         AND subscriptions.status = 'active'
         AND subscriptions.plan IN ('pro', 'team', 'free')
       LIMIT 1`,
      [userId],
    )
    return (result.rowCount ?? 0) > 0
  }

  async holdSession(userId: string, sessionId: string, ip: string | null, refresh = false): Promise<'ok' | 'elsewhere'> {
    const result = await this.db.query<{
      created_at: Date
      ip: string | null
      ip_hmac: Buffer | null
      revoked_at: Date | null
      last_seen_at: Date
      paused_at: Date | null
      client: string
    }>(
      `SELECT created_at, ip, ip_hmac, revoked_at, last_seen_at, paused_at, client
       FROM sessions
       WHERE session_id = $1 AND user_id = $2`,
      [sessionId, userId],
    )
    const row = result.rows[0]
    if (!row || !sessionIsLive({
      revokedAt: row.revoked_at,
      lastSeenAt: row.last_seen_at,
      pausedAt: row.paused_at,
      client: row.client,
    })) return 'elsewhere'
    if (!ip) {
      await this.revokeSession(userId, sessionId)
      return 'elsewhere'
    }
    const newer = await this.db.query(
      `SELECT 1
       FROM sessions
       WHERE user_id = $1
         AND session_id <> $2
         AND revoked_at IS NULL
         AND (
           (${deviceFreshSql('client', 'last_seen_at')})
           OR (${browserFreshSql('last_seen_at', 'paused_at')})
         )
         AND (created_at > $3 OR (created_at = $3 AND session_id > $2::uuid))
       LIMIT 1`,
      [userId, sessionId, row.created_at],
    )
    if ((newer.rowCount ?? 0) > 0) {
      await this.revokeSession(userId, sessionId)
      return 'elsewhere'
    }
    await this.db.query(
      `UPDATE sessions
       SET revoked_at = now(), ip = NULL, ip_hmac = NULL
       WHERE user_id = $1
         AND session_id <> $2
         AND revoked_at IS NULL
         AND (created_at < $3 OR (created_at = $3 AND session_id < $2::uuid))`,
      [userId, sessionId, row.created_at],
    )
    const wanted = clientIpHmac(ip)
    const held = row.ip_hmac
    // Older rows still hold the address as text; a match converts the row to
    // the index and drops the text.
    const sameAddress = held
      ? Buffer.compare(Buffer.from(held), wanted) === 0
      : row.ip != null && row.ip === ip
    const unset = !held && row.ip == null
    if (unset || sameAddress) {
      if (unset || !held) {
        await this.db.query(
          'UPDATE sessions SET ip_hmac = $2, ip = NULL WHERE session_id = $1 AND user_id = $3 AND revoked_at IS NULL',
          [sessionId, wanted, userId],
        )
      }
      return 'ok'
    }
    if (refresh && deviceSession(row.client)) {
      await this.db.query(
        'UPDATE sessions SET ip_hmac = $2, ip = NULL WHERE session_id = $1 AND user_id = $3 AND revoked_at IS NULL',
        [sessionId, wanted, userId],
      )
      return 'ok'
    }
    await this.revokeSession(userId, sessionId)
    return 'elsewhere'
  }

  async sessionAllowed(userId: string, sid: string | null, iat: number | null): Promise<boolean> {
    if (!sid) return false
    const result = await this.db.query<{
      user_id: string
      client: string
      revoked_at: Date | null
      last_seen_at: Date
      paused_at: Date | null
      sessions_valid_after: Date | null
      totp_confirmed_at: Date | null
    }>(
      `SELECT s.user_id, s.client, s.revoked_at, s.last_seen_at, s.paused_at,
              u.sessions_valid_after, u.totp_confirmed_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.session_id = $1`,
      [sid],
    )
    const row = result.rows[0]
    if (!row || row.user_id !== userId || !row.totp_confirmed_at) return false
    const after = row.sessions_valid_after
    if (after && (iat == null || iat * 1000 < after.getTime())) return false
    return sessionIsLive({
      revokedAt: row.revoked_at,
      lastSeenAt: row.last_seen_at,
      pausedAt: row.paused_at,
      client: row.client,
    })
  }

  async sessions(userId: string): Promise<{ id: string; client: string; label: string; createdAt: string; lastSeenAt: string }[]> {
    const result = await this.db.query<{ session_id: string; client: string; label: string; created_at: Date; last_seen_at: Date }>(
      `SELECT s.session_id, s.client, s.label, s.created_at, s.last_seen_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.user_id = $1
         AND s.revoked_at IS NULL
         AND u.totp_confirmed_at IS NOT NULL
         AND (
           (${deviceFreshSql('s.client', 's.last_seen_at')})
           OR (${browserFreshSql('s.last_seen_at', 's.paused_at')})
         )
       ORDER BY s.created_at DESC`,
      [userId],
    )
    return result.rows.map((row) => ({
      id: row.session_id,
      client: row.client,
      label: row.label,
      createdAt: new Date(row.created_at).toISOString(),
      lastSeenAt: new Date(row.last_seen_at).toISOString(),
    }))
  }

  async touchSession(sessionId: string | null): Promise<void> {
    if (!sessionId) return
    await this.db.query('UPDATE sessions SET last_seen_at = now() WHERE session_id = $1 AND revoked_at IS NULL', [sessionId])
  }

  async pingSession(sessionId: string, beat: number): Promise<void> {
    await this.db.query(
      `UPDATE sessions
       SET last_seen_at = now(),
           paused_at = CASE WHEN $2 >= COALESCE(pause_beat, 0) THEN NULL ELSE paused_at END,
           pause_beat = GREATEST(COALESCE(pause_beat, 0), $2)
       WHERE session_id = $1 AND revoked_at IS NULL`,
      [sessionId, beat],
    )
  }

  async pauseSession(sessionId: string, beat: number): Promise<void> {
    await this.db.query(
      `UPDATE sessions
       SET paused_at = CASE WHEN $2 > COALESCE(pause_beat, 0) THEN now() ELSE paused_at END,
           pause_beat = GREATEST(COALESCE(pause_beat, 0), $2)
       WHERE session_id = $1 AND revoked_at IS NULL`,
      [sessionId, beat],
    )
  }

  async sweepSessions(): Promise<void> {
    await this.db.query(
      `UPDATE sessions AS s
       SET revoked_at = now(), ip = NULL
       FROM users AS u
       WHERE s.user_id = u.id
         AND s.revoked_at IS NULL
         AND (
           u.totp_confirmed_at IS NULL
           OR (${deviceStaleSql('s.client', 's.last_seen_at')})
           OR (${browserStaleSql('s.client', 's.last_seen_at', 's.paused_at')})
         )`,
    )
  }

  async revokeSession(userId: string, sessionId: string): Promise<boolean> {
    const result = await this.db.query(
      'UPDATE sessions SET revoked_at = now(), ip = NULL, ip_hmac = NULL WHERE user_id = $1 AND session_id = $2 AND revoked_at IS NULL',
      [userId, sessionId],
    )
    return (result.rowCount ?? 0) > 0
  }

  async revokeAllSessions(userId: string): Promise<void> {
    await this.db.query('UPDATE users SET sessions_valid_after = now() WHERE id = $1', [userId])
    await this.db.query('UPDATE sessions SET revoked_at = now(), ip = NULL, ip_hmac = NULL WHERE user_id = $1 AND revoked_at IS NULL', [userId])
  }

  async saveLoginToken(userId: string, tokenHmac: Buffer, expiresAt: Date, client = 'web'): Promise<void> {
    await this.db.query(
      'INSERT INTO login_tokens (token_hmac, user_id, expires_at, client) VALUES ($1, $2, $3, $4)',
      [tokenHmac, userId, expiresAt, client],
    )
  }

  async consumeLoginToken(tokenHmac: Buffer): Promise<{ id: string; email: string; client: string } | null> {
    const result = await this.db.query<{ id: string; email_payload: Buffer; email_nonce: Buffer; client: string }>(
      `UPDATE login_tokens AS token
       SET used_at = now()
       FROM users
       WHERE token.token_hmac = $1
         AND token.user_id = users.id
         AND token.used_at IS NULL
         AND token.expires_at > now()
       RETURNING users.id, users.email_payload, users.email_nonce, token.client`,
      [tokenHmac],
    )
    const row = result.rows[0]
    if (!row) return null
    return { id: row.id, email: decryptJson<string>(row.email_payload, row.email_nonce), client: row.client }
  }

  async totpFor(userId: string): Promise<{ secret: string; confirmedAt: Date | null } | null> {
    const result = await this.db.query<{ totp_payload: Buffer | null; totp_nonce: Buffer | null; totp_confirmed_at: Date | null }>(
      'SELECT totp_payload, totp_nonce, totp_confirmed_at FROM users WHERE id = $1',
      [userId],
    )
    const row = result.rows[0]
    if (!row?.totp_payload || !row.totp_nonce) return null
    return {
      secret: decryptJson<string>(row.totp_payload, row.totp_nonce),
      confirmedAt: row.totp_confirmed_at,
    }
  }

  async confirmTotp(userId: string, secret: string): Promise<void> {
    const sealed = encryptJson(secret)
    await this.db.query(
      `UPDATE users
       SET totp_payload = $2, totp_nonce = $3, totp_confirmed_at = COALESCE(totp_confirmed_at, now())
       WHERE id = $1`,
      [userId, sealed.payload, sealed.nonce],
    )
  }

  async saveLoginChallenge(hmac: Buffer, userId: string, purpose: 'enroll' | 'code', expiresAt: Date, client = 'web'): Promise<void> {
    await this.db.query(
      `INSERT INTO login_challenges (challenge_hmac, user_id, purpose, expires_at, client)
       VALUES ($1, $2, $3, $4, $5)`,
      [hmac, userId, purpose, expiresAt, client],
    )
  }

  async loginChallenge(hmac: Buffer): Promise<{
    userId: string
    purpose: 'enroll' | 'code'
    secret: string | null
    expiresAt: Date
    attempts: number
    usedAt: Date | null
    client: string
  } | null> {
    const result = await this.db.query<{
      user_id: string
      purpose: string
      payload: Buffer | null
      nonce: Buffer | null
      expires_at: Date
      attempts: number
      used_at: Date | null
      client: string
    }>(
      `SELECT user_id, purpose, payload, nonce, expires_at, attempts, used_at, client
       FROM login_challenges WHERE challenge_hmac = $1`,
      [hmac],
    )
    const row = result.rows[0]
    if (!row || (row.purpose !== 'enroll' && row.purpose !== 'code')) return null
    return {
      userId: row.user_id,
      purpose: row.purpose,
      secret: row.payload && row.nonce ? decryptJson<string>(row.payload, row.nonce) : null,
      expiresAt: row.expires_at,
      attempts: row.attempts,
      usedAt: row.used_at,
      client: row.client,
    }
  }

  async saveChallengeSecret(hmac: Buffer, secret: string): Promise<void> {
    const sealed = encryptJson(secret)
    await this.db.query(
      `UPDATE login_challenges
       SET payload = $2, nonce = $3
       WHERE challenge_hmac = $1 AND payload IS NULL`,
      [hmac, sealed.payload, sealed.nonce],
    )
  }

  async failLoginChallenge(hmac: Buffer): Promise<number> {
    const result = await this.db.query<{ attempts: number }>(
      `UPDATE login_challenges
       SET attempts = attempts + 1,
           used_at = CASE WHEN attempts + 1 >= 5 THEN COALESCE(used_at, now()) ELSE used_at END
       WHERE challenge_hmac = $1 AND used_at IS NULL
       RETURNING attempts`,
      [hmac],
    )
    return result.rows[0]?.attempts ?? 5
  }

  async useLoginChallenge(hmac: Buffer): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE login_challenges
       SET used_at = now()
       WHERE challenge_hmac = $1 AND used_at IS NULL AND expires_at > now()`,
      [hmac],
    )
    return (result.rowCount ?? 0) > 0
  }

  async replaceBackupCodes(userId: string, codeHmacs: Buffer[]): Promise<void> {
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      await client.query('DELETE FROM totp_backup_codes WHERE user_id = $1', [userId])
      for (const codeHmac of codeHmacs) {
        await client.query(
          'INSERT INTO totp_backup_codes (user_id, code_hmac) VALUES ($1, $2)',
          [userId, codeHmac],
        )
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async consumeBackupCode(userId: string, codeHmac: Buffer): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE totp_backup_codes
       SET used_at = now()
       WHERE user_id = $1 AND code_hmac = $2 AND used_at IS NULL`,
      [userId, codeHmac],
    )
    return (result.rowCount ?? 0) > 0
  }

  async subscriptionFor(userId: string): Promise<Entitlement & {
    stripeCustomerId: string | null
    stripeSubscriptionId: string | null
    currentPeriodEnd: string | null
  }> {
    const result = await this.db.query<{
      email_payload: Buffer
      email_nonce: Buffer
      status: string | null
      plan: string | null
      seat_quantity: number | null
      operator_quantity: number | null
      viewer_addon_quantity: number | null
      stripe_customer_id: string | null
      stripe_subscription_id: string | null
      current_period_end: Date | null
    }>(
      `SELECT users.email_payload,
              users.email_nonce,
              subscriptions.status,
              subscriptions.plan,
              subscriptions.seat_quantity,
              subscriptions.operator_quantity,
              subscriptions.viewer_addon_quantity,
              subscriptions.stripe_customer_id,
              subscriptions.stripe_subscription_id,
              subscriptions.current_period_end
       FROM users
       LEFT JOIN subscriptions ON subscriptions.user_id = users.id
       WHERE users.id = $1`,
      [userId],
    )
    const row = result.rows[0]
    if (!row) {
      return {
        ...entitledPlan(null, null, null, null),
        stripeCustomerId: null,
        stripeSubscriptionId: null,
        currentPeriodEnd: null,
      }
    }
    const email = decryptJson<string>(row.email_payload, row.email_nonce)
    const entitled = entitledPlan(email, row.status, row.plan, row.seat_quantity, row.operator_quantity, row.viewer_addon_quantity)
    return {
      ...entitled,
      stripeCustomerId: row.stripe_customer_id,
      stripeSubscriptionId: row.stripe_subscription_id,
      currentPeriodEnd: row.current_period_end ? new Date(row.current_period_end).toISOString() : null,
    }
  }

  async workspaceRoleCounts(userId: string): Promise<{ operators: number; viewers: number }> {
    const result = await this.db.query<{ role: string; count: string }>(
      `SELECT role, count(*)::text AS count
       FROM memberships
       WHERE org_id = $1 AND role IN ('operator', 'viewer')
       GROUP BY role`,
      [userId],
    )
    const counts = { operators: 0, viewers: 0 }
    for (const row of result.rows) {
      if (row.role === 'operator') counts.operators = Number(row.count)
      if (row.role === 'viewer') counts.viewers = Number(row.count)
    }
    return counts
  }

  async saveStripeCustomer(userId: string, customerId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO subscriptions (user_id, stripe_customer_id, status)
       VALUES ($1, $2, 'none')
       ON CONFLICT (user_id) DO UPDATE
       SET stripe_customer_id = COALESCE(subscriptions.stripe_customer_id, EXCLUDED.stripe_customer_id),
           updated_at = now()`,
      [userId, customerId],
    )
  }

  async applySubscription(effect: {
    customerId: string
    subscriptionId: string | null
    status: string
    currentPeriodEnd: Date | null
    overrideRisk?: boolean
    plan?: 'free' | 'pro' | 'team' | null
    quantity?: number | null
    priceId?: string | null
    operatorQuantity?: number | null
    viewerAddonQuantity?: number | null
  }): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE subscriptions
       SET status = $2,
           stripe_subscription_id = COALESCE($3, stripe_subscription_id),
           current_period_end = COALESCE($4, current_period_end),
           plan = COALESCE($6, plan),
           seat_quantity = COALESCE($7, seat_quantity),
           price_id = COALESCE($8, price_id),
           operator_quantity = COALESCE($9, operator_quantity),
           viewer_addon_quantity = COALESCE($10, viewer_addon_quantity),
           updated_at = now()
       WHERE stripe_customer_id = $1
         AND (
           $5::boolean
           OR status NOT IN ('disputed', 'refunded', 'fraud_warning')
           OR $2 IN ('canceled', 'disputed', 'refunded', 'fraud_warning')
         )`,
      [
        effect.customerId,
        effect.status,
        effect.subscriptionId,
        effect.currentPeriodEnd,
        effect.overrideRisk === true,
        effect.plan ?? null,
        effect.quantity ?? null,
        effect.priceId ?? null,
        effect.operatorQuantity ?? null,
        effect.viewerAddonQuantity ?? null,
      ],
    )
    return (result.rowCount ?? 0) > 0
  }

  async alertCandidates(): Promise<{ id: string; email: string; lastAlertAt: string | null }[]> {
    const result = await this.db.query<{
      id: string
      email_payload: Buffer
      email_nonce: Buffer
      last_alert_at: Date | null
    }>(
      `SELECT users.id, users.email_payload, users.email_nonce, users.last_alert_at
       FROM users
       WHERE users.last_alert_at IS NULL OR users.last_alert_at < now() - interval '7 days'
       ORDER BY users.last_alert_at NULLS FIRST, users.created_at DESC
       LIMIT 50`,
    )
    return result.rows.map((row) => ({
      id: row.id,
      email: decryptJson<string>(row.email_payload, row.email_nonce),
      lastAlertAt: row.last_alert_at ? new Date(row.last_alert_at).toISOString() : null,
    }))
  }

  async claimAlert(userId: string): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE users
       SET last_alert_at = now()
       WHERE id = $1
         AND (last_alert_at IS NULL OR last_alert_at < now() - interval '7 days')`,
      [userId],
    )
    return (result.rowCount ?? 0) > 0
  }

  async restoreAlert(userId: string, lastAlertAt: string | null): Promise<void> {
    await this.db.query('UPDATE users SET last_alert_at = $2 WHERE id = $1', [userId, lastAlertAt])
  }

  async criticalRecipients(): Promise<{ id: string; email: string }[]> {
    const result = await this.db.query<{ id: string; email_payload: Buffer; email_nonce: Buffer }>(
      `SELECT users.id, users.email_payload, users.email_nonce
       FROM users
       WHERE EXISTS (SELECT 1 FROM sites WHERE sites.user_id = users.id)
       UNION
       SELECT client.id, owner.email_payload, owner.email_nonce
       FROM orgs client
       JOIN orgs firm ON firm.id = client.parent_org_id
       JOIN users owner ON owner.id = firm.owner_user_id
       WHERE client.kind = 'client'
         AND EXISTS (SELECT 1 FROM sites WHERE sites.user_id = client.id)`,
    )
    return result.rows.map((row) => ({
      id: row.id,
      email: decryptJson<string>(row.email_payload, row.email_nonce),
    }))
  }

  async criticalFindingKeys(userId: string): Promise<Set<string>> {
    const result = await this.db.query<{ finding_hmac: Buffer }>(
      'SELECT finding_hmac FROM critical_alerts WHERE user_id = $1',
      [userId],
    )
    return new Set(result.rows.map((row) => Buffer.from(row.finding_hmac).toString('hex')))
  }

  async criticalMessagesToday(userId: string): Promise<number> {
    const result = await this.db.query<{ count: string }>(
      `SELECT COUNT(DISTINCT sent_at)::text AS count
       FROM critical_alerts
       WHERE user_id = $1 AND sent_at > now() - interval '1 day'`,
      [userId],
    )
    return Number(result.rows[0]?.count ?? 0)
  }

  async claimCriticalFindings(userId: string, hmacs: Buffer[], dailyCap: number): Promise<Buffer[]> {
    if (hmacs.length === 0) return []
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      const count = await client.query<{ count: string }>(
        `SELECT COUNT(DISTINCT sent_at)::text AS count
         FROM critical_alerts
         WHERE user_id = $1 AND sent_at > now() - interval '1 day'`,
        [userId],
      )
      if (Number(count.rows[0]?.count ?? 0) >= dailyCap) {
        await client.query('COMMIT')
        return []
      }
      const claimed: Buffer[] = []
      for (const hmac of hmacs) {
        const inserted = await client.query<{ finding_hmac: Buffer }>(
          `INSERT INTO critical_alerts (user_id, finding_hmac)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING
           RETURNING finding_hmac`,
          [userId, hmac],
        )
        const row = inserted.rows[0]
        if (row) claimed.push(Buffer.from(row.finding_hmac))
      }
      await client.query('COMMIT')
      return claimed
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async releaseCriticalFindings(userId: string, hmacs: Buffer[]): Promise<void> {
    for (const hmac of hmacs) {
      await this.db.query(
        'DELETE FROM critical_alerts WHERE user_id = $1 AND finding_hmac = $2',
        [userId, hmac],
      )
    }
  }

  private async readNetwork(userId: string, bssid: string): Promise<NetworkRecord | null> {
    const hmac = bssidHmac(normalizeBssid(bssid))
    const existing = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      'SELECT payload, nonce FROM networks WHERE user_id = $1 AND bssid_hmac = $2',
      [userId, hmac],
    )
    if (!existing.rowCount) return null
    return asRecord(existing.rows[0])
  }

  private async cachedPostalCode(userId: string, lat: number | null, lon: number | null): Promise<string | null> {
    const parts = await this.cachedPlaceParts(userId, lat, lon)
    return parts?.postalCode ?? null
  }

  private async cachedPlaceParts(userId: string, lat: number | null, lon: number | null): Promise<PlaceParts | null> {
    if (lat == null || lon == null) return null
    const key = userKey(userId, `geo:${postalCellKey(lat, lon)}`)
    try {
      const cached = await this.redis.get(key)
      if (cached != null) {
        try {
          return unpack<PlaceParts>(cached)
        } catch {
          await this.redis.del(key)
        }
      }
      const parts = await lookupPlaceParts(lat, lon)
      await this.redis.set(key, pack(parts), 'EX', 30 * 24 * 60 * 60)
      return parts
    } catch {
      return null
    }
  }

  async wipe(userId: string): Promise<string[]> {
    const held = new Set(await openHoldCategories(this.db, userId))
    let cursor = '0'
    do {
      const [next, keys] = await this.redis.scan(cursor, 'MATCH', userKey(userId, '*'), 'COUNT', 200)
      cursor = next
      if (keys.length) await this.redis.del(...keys)
    } while (cursor !== '0')
    if (!held.has('radios')) {
      await this.db.query('DELETE FROM networks WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM devices WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM cells WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM applied_scans WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM range_snapshot WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM site_catalog WHERE user_id = $1', [userId])
      await this.db.query('DELETE FROM site_anchors WHERE user_id = $1', [userId])
    }
    await wipePersonal(this.db, userId, held)
    return [...held]
  }

  async consentFor(userId: string) {
    return consentFor(this.db, userId)
  }

  async acceptLegal(userId: string, bornOn: string, tosVersion: string, privacyVersion: string) {
    return acceptLegal(this.db, userId, bornOn, tosVersion, privacyVersion)
  }

  async profileFor(userId: string) {
    return profileFor(this.db, userId)
  }

  async saveProfile(userId: string, profile: AccountProfile) {
    return saveProfile(this.db, userId, profile)
  }

  async anchorFor(userId: string, siteId: string) {
    return siteAnchorFor(this.db, userId, siteId)
  }

  async saveAnchor(userId: string, siteId: string, draft: AnchorDraft) {
    const owned = (await this.sites(userId)).some((site) => site.id === siteId)
    if (!owned) return null
    return saveSiteAnchor(this.db, userId, siteId, draft)
  }

  async anchorScans(userId: string, siteId: string) {
    return recentAnchorScans(this.db, userId, siteId)
  }

  async issueAnalyticsCode(userId: string): Promise<string> {
    const code = randomBytes(32).toString('base64url')
    await this.redis.set(`analytics:code:${code}`, userId, 'EX', 60)
    return code
  }

  async redeemAnalyticsCode(code: string): Promise<string | null> {
    if (!code || code.length > 200) return null
    const userId = await this.redis.getdel(`analytics:code:${code}`)
    return userId || null
  }

  async deleteAccount(userId: string): Promise<void> {
    const vaults = await this.db.query<{ id: string }>(
      'SELECT id FROM orgs WHERE owner_user_id = $1 AND id <> $1',
      [userId],
    )
    if ((await this.wipe(userId)).length === 0) await deleteUser(this.db, userId)
    for (const vault of vaults.rows) {
      if ((await this.wipe(vault.id)).length === 0) await deleteUser(this.db, vault.id)
    }
  }

  async saveDeviceProfile(userId: string, details: unknown): Promise<void> {
    await saveDeviceProfile(this.db, userId, details)
  }

  async replaceLanHosts(userId: string, hosts: { ip: string }[]): Promise<void> {
    await replaceLanInventory(this.db, userId, hosts as Parameters<typeof replaceLanInventory>[2])
  }

  async replaceLanInventory(userId: string, hosts: Parameters<typeof replaceLanInventory>[2], siteId: string | null = null) {
    return replaceLanInventory(this.db, userId, hosts, siteId)
  }

  async lanChanges(userId: string, siteId: string | null = null) {
    return readLanChanges(this.db, userId, siteId)
  }

  async lanHosts(userId: string) {
    return listLanHosts(this.db, userId)
  }

  async sites(userId: string) {
    return listSites(this.db, userId)
  }

  async saveSite(userId: string, site: SiteRecord) {
    await saveSite(this.db, userId, site)
  }

  async siteOwnerIds(): Promise<string[]> {
    const result = await this.db.query<{ user_id: string }>('SELECT DISTINCT user_id FROM sites')
    return result.rows.map((row) => row.user_id)
  }

  async createSite(userId: string, value: unknown) {
    return createSite(this.db, userId, value)
  }

  async updateSite(userId: string, siteId: string, value: unknown) {
    return updateSite(this.db, userId, siteId, value)
  }

  async deleteSite(userId: string, siteId: string) {
    const removed = await deleteSite(this.db, userId, siteId)
    if (removed) await deleteSiteMedia(this.db, userId, siteId, new Set(await openHoldCategories(this.db, userId)))
    return removed
  }

  async isSuspended(userId: string) {
    return isSuspended(this.db, userId)
  }

  async suspendAccount(userId: string, byUserId: string, reason: string) {
    await suspendAccount(this.db, userId, byUserId, reason)
  }

  async openHold(userId: string, categories: HoldCategory[]) {
    return openHold(this.db, userId, categories)
  }

  async closeHolds(userId: string) {
    return closeHolds(this.db, userId)
  }

  async openHoldCategories(userId: string) {
    return openHoldCategories(this.db, userId)
  }

  async countSiteRows(table: 'cameras' | 'camera_clips' | 'plate_reads' | 'person_visits', userId: string, siteId: string) {
    return countSiteRows(this.db, table, userId, siteId)
  }

  async setRecordingSign(userId: string, siteId: string, posted: boolean) {
    return setRecordingSign(this.db, userId, siteId, posted)
  }

  async applySiteRegion(userId: string, siteId: string, country: string | null, region: string | null) {
    return applySiteRegion(this.db, userId, siteId, country, region)
  }

  async createCamera(userId: string, siteId: string, label: string, device: CameraRecord['device']) {
    return createCamera(this.db, userId, siteId, label, device)
  }

  async cameras(userId: string, siteId: string | null) {
    return listCameras(this.db, userId, siteId)
  }

  async setAimBlocked(userId: string, cameraId: string, blocked: boolean) {
    return setAimBlocked(this.db, userId, cameraId, blocked)
  }

  async setRecordMode(userId: string, cameraId: string, mode: CameraRecord['recordMode']) {
    return setRecordMode(this.db, userId, cameraId, mode)
  }

  async saveClip(userId: string, clip: ClipMeta, video: Uint8Array) {
    await saveClip(this.db, userId, clip, video)
  }

  async clips(userId: string, siteId: string) {
    return listClips(this.db, userId, siteId)
  }

  async clipBytes(userId: string, clipId: string) {
    return clipBytes(this.db, userId, clipId)
  }

  async deleteClip(userId: string, clipId: string) {
    return deleteClip(this.db, userId, clipId)
  }

  async presentClipIds(userId: string, ids: string[]) {
    return presentClipIds(this.db, userId, ids)
  }

  async saveStill(userId: string, cameraId: string, jpeg: Uint8Array) {
    await saveStill(this.db, userId, cameraId, jpeg)
  }

  async stillBytes(userId: string, cameraId: string) {
    return stillBytes(this.db, userId, cameraId)
  }

  async savePlate(userId: string, plate: PlateRecord) {
    await savePlate(this.db, userId, plate)
  }

  async plates(userId: string, siteId: string, actorId: string) {
    return listPlates(this.db, userId, siteId, actorId)
  }

  async logPlateAccess(userId: string, actorId: string, siteId: string, action: 'list' | 'store') {
    await logPlateAccess(this.db, userId, actorId, siteId, action)
  }

  async saveVisit(userId: string, visit: VisitRecord) {
    await saveVisit(this.db, userId, visit)
  }

  async visits(userId: string, siteId: string) {
    return listVisits(this.db, userId, siteId)
  }

  async writeAimAudit(audit: {
    operatorUserId: string
    userId: string
    siteId: string
    cameraId: string
    outcome: 'look' | 'ok' | 'block'
  }) {
    await writeAimAudit(this.db, audit)
  }

  async dispositions(userId: string) {
    return listDispositions(this.db, userId)
  }

  async saveDisposition(userId: string, value: unknown) {
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      const saved = await saveDisposition(client, userId, value)
      await client.query('COMMIT')
      return saved
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  }

  async deleteDisposition(userId: string, kind: string, id: string) {
    await deleteDisposition(this.db, userId, kind, id)
  }

  async reviewFor(userId: string) {
    return readReview(this.db, userId)
  }

  async reviewById(userId: string, reviewId: string) {
    return readReviewById(this.db, userId, reviewId)
  }

  async reviews(userId: string) {
    return listReviews(this.db, userId)
  }

  async findingEvents(userId: string, limit: number | null, siteId: string | null = null) {
    return listFindingEvents(this.db, userId, limit, siteId)
  }

  async readingSummaries(userId: string, limit: number, siteId: string | null = null) {
    return readingSummaries(this.db, userId, limit, siteId)
  }

  async compactScans(userId: string, siteId: string | null = null) {
    return collectCompactScans(this.db, userId, siteId)
  }

  async tombstones(userId: string): Promise<Set<string>> {
    return tombstoneSet(this.db, userId)
  }

  async saveReview(userId: string, digest: Parameters<typeof saveReview>[2]) {
    return saveReview(this.db, userId, digest)
  }

  async placeRecords(userId: string, siteId: string | null = null) {
    return listPlaceRecords(this.db, userId, 24, siteId)
  }

  async savePlaceRecord(userId: string, run: Parameters<typeof savePlaceRecord>[2]) {
    return savePlaceRecord(this.db, userId, run)
  }

  async walks(userId: string, siteId: string) {
    return listWalks(this.db, userId, siteId)
  }

  async lanInventories(userId: string, siteId: string | null) {
    return listLanInventories(this.db, userId, siteId)
  }

  async lanDevices(userId: string, siteId: string) {
    return listLanDevices(this.db, userId, siteId)
  }

  async replay(userId: string, from: string, to: string, siteId: string) {
    return replayScans(this.db, userId, from, to, siteId)
  }

  async track(userId: string, from: string, to: string, siteId: string) {
    return trackFixes(this.db, userId, from, to, siteId)
  }

  async score(userId: string) {
    return readScore(this.db, userId)
  }

  async removeDrive(userId: string, driveId: string) {
    return deleteDrive(this.db, userId, driveId)
  }

  async removeRadio(userId: string, bssid: string) {
    await hideSubject(this.db, userId, 'ap', bssid)
  }

  async removeAdvertiser(userId: string, address: string) {
    await hideSubject(this.db, userId, 'adv', address)
  }

  async retention(userId: string) {
    return retentionFor(this.db, userId)
  }

  async setRetention(userId: string, days: unknown) {
    const window = parseObservationWindow(days)
    if (!window) return null
    await saveRetention(this.db, userId, window)
    return retentionFor(this.db, userId)
  }

  async units(userId: string) {
    return unitsFor(this.db, userId)
  }

  async setUnits(userId: string, system: unknown) {
    const parsed = parseUnitSystem(system)
    if (!parsed) return null
    await saveUnits(this.db, userId, parsed)
    return parsed
  }

  async prune() {
    await pruneRetention(this.db)
  }

  async labels(userId: string) {
    return listLabels(this.db, userId)
  }

  async saveLabels(userId: string, labels: { id: string; name: string }[]) {
    await saveLabels(this.db, userId, labels)
    return listLabels(this.db, userId)
  }

  async questions(userId: string) {
    return listQuestions(this.db, userId)
  }

  async rememberQuestion(userId: string, question: string, answer: string, excerpt: string) {
    return saveQuestion(this.db, userId, question, answer, excerpt)
  }

  async reviewCandidates() {
    return reviewCandidates(this.db)
  }

  async ownedConsentFor(userId: string) {
    return ownedConsentFor(this.db, userId)
  }

  async saveOwnedConsent(userId: string, consent: { addresses: boolean; details: boolean; intrusion: boolean }) {
    return saveOwnedConsent(this.db, userId, consent)
  }

  async decoyConnections(userId: string, siteId: string) {
    return listDecoyConnections(this.db, userId, siteId)
  }

  async saveExtraDecoys(userId: string, siteId: string, value: unknown) {
    const site = (await this.sites(userId)).find((item) => item.id === siteId) ?? null
    if (!site) return null
    const extraDecoys = await saveExtraDecoys(this.db, userId, site, value)
    return { extraDecoys }
  }

  async fileIntrusion(userId: string, siteId: string, ssid: unknown, bssid: unknown, connections: unknown) {
    const site = (await this.sites(userId)).find((item) => item.id === siteId) ?? null
    if (!site) return null
    if (!claimMatches(site, ssid, bssid)) return 'claim' as const
    return fileIntrusion(this.db, userId, site, connections)
  }

  async searchWifi(userId: string, filter: { zip?: string | null; state?: string | null; city?: string | null; country?: string | null; region?: string | null; locality?: string | null; postal?: string | null }) {
    return searchWifi(this.db, userId, filter)
  }

  async askExcerpt(userId: string, _dataset: 'wifi' | 'account', question: string) {
    const [networks, devices, cells, owned, wifiRows, bluetoothRows] = await Promise.all([
      this.catalog(userId),
      this.devices(userId),
      this.cells(userId),
      listLanHosts(this.db, userId),
      this.db.query<{ payload: Buffer; nonce: Buffer }>(
        'SELECT payload, nonce FROM wifi_places WHERE user_id = $1 ORDER BY last_seen DESC LIMIT 80',
        [userId],
      ),
      this.db.query<{ payload: Buffer; nonce: Buffer }>(
        'SELECT payload, nonce FROM bluetooth_places WHERE user_id = $1 ORDER BY last_seen DESC LIMIT 80',
        [userId],
      ),
    ])
    const wifi = wifiRows.rows.flatMap((row) => {
      try {
        return [decryptJson<AskWifiRow>(row.payload, row.nonce)]
      } catch {
        return []
      }
    })
    const bluetooth = bluetoothRows.rows.flatMap((row) => {
      try {
        return [decryptJson<AskBluetoothRow>(row.payload, row.nonce)]
      } catch {
        return []
      }
    })
    return buildAskExcerpt({ question, wifi, bluetooth, cells, networks, devices, owned })
  }

  async summary(userId: string, siteId: string): Promise<{
    count: number
    openCount: number
    snapshot: RangeSnapshot
  }> {
    const networks = await this.siteNetworks(userId, siteId)
    const snapshot = await this.range(userId, siteId)
    return { count: networks.length, openCount: openRows(networks).length, snapshot }
  }

  private async cacheHeard(userId: string, siteId: string, snapshot: RangeSnapshot): Promise<void> {
    const ttl = Math.max(1, Math.ceil(snapshot.scanPeriodSeconds))
    await this.redis.set(userKey(userId, `range:heard:${siteId}`), pack(snapshot), 'EX', ttl)
    await this.redis.del(userKey(userId, `range:circle:${siteId}`))
  }

  private async cacheRange(userId: string, siteId: string, snapshot: RangeSnapshot, heard: NetworkRecord[]): Promise<void> {
    const ttl = Math.max(1, Math.ceil(snapshot.scanPeriodSeconds))
    const networks = await this.rawSiteRows<NetworkRecord>(userId, siteId, 'network')
    const circle = circleFor(networks, snapshot)
    await this.redis.set(userKey(userId, `range:heard:${siteId}`), pack(snapshot), 'EX', ttl)
    await this.redis.set(userKey(userId, `range:circle:${siteId}`), pack(circle), 'EX', ttl)
    for (const network of heard) {
      const hmac = bssidHmac(network.bssid).toString('hex')
      await this.redis.set(userKey(userId, `ap:${siteId}:${hmac}`), pack(network), 'EX', 300)
    }
  }

  private async readSnapshot(userId: string, siteId: string): Promise<RangeSnapshot> {
    const result = await this.db.query<{ payload: Buffer; nonce: Buffer }>(
      'SELECT payload, nonce FROM range_snapshot WHERE user_id = $1 AND site_id = $2',
      [userId, siteId],
    )
    if (!result.rowCount) return emptyRange()
    return completeSnapshot(decryptJson<RangeSnapshot>(result.rows[0].payload, result.rows[0].nonce))
  }

  async resolveScope(userId: string, requestedOrgId: string | null): Promise<OrgScope> {
    return resolveMembership(this.db, userId, requestedOrgId)
  }

  async orgsFor(userId: string): Promise<OrgSummary[]> {
    return listVisibleOrgs(this.db, userId)
  }

  async workspaceMemberCount(orgId: string): Promise<number> {
    return memberCount(this.db, orgId)
  }

  async addClientWorkspace(scope: OrgScope, name: string): Promise<OrgSummary> {
    return createClientOrg(this.db, scope, name)
  }

  async inviteToWorkspace(scope: OrgScope, email: string, role: 'operator' | 'viewer'): Promise<string> {
    const client = await this.db.connect()
    let token = ''
    try {
      await client.query('BEGIN')
      token = await createOrgInvite(client, scope, email, role)
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
    try {
      await sendOrgInvite(email, token)
    } catch {
      await expireInviteToken(this.db, token)
      throw new ApiError(502, 'the invite email could not be sent')
    }
    return token
  }

  async acceptWorkspaceInvite(userId: string, email: string, token: string): Promise<string | null> {
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      const orgId = await acceptOrgInvite(client, userId, email, token)
      await client.query('COMMIT')
      return orgId
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async workspaceRoster(scope: OrgScope): Promise<{ members: RosterMember[]; invites: RosterInvite[] }> {
    return listRoster(this.db, scope)
  }

  async removeWorkspaceMember(scope: OrgScope, userId: string): Promise<boolean> {
    return removeOrgMember(this.db, scope, userId)
  }

  async cancelWorkspaceInvite(scope: OrgScope, inviteId: string): Promise<boolean> {
    return cancelOrgInvite(this.db, scope, inviteId)
  }

  async membershipCovered(scope: OrgScope, entitlement: Entitlement): Promise<boolean> {
    return membershipCovered(this.db, scope, entitlement)
  }

  async billingContact(dataUserId: string): Promise<{ id: string; email: string } | null> {
    const org = await this.db.query<{ owner_user_id: string; parent_org_id: string | null; kind: string }>(
      'SELECT owner_user_id, parent_org_id, kind FROM orgs WHERE id = $1',
      [dataUserId],
    )
    const row = org.rows[0]
    if (!row) return this.userById(dataUserId)
    let owner = row.owner_user_id
    if (row.kind === 'client' && row.parent_org_id) {
      const parent = await this.db.query<{ owner_user_id: string }>(
        'SELECT owner_user_id FROM orgs WHERE id = $1',
        [row.parent_org_id],
      )
      if (parent.rows[0]) owner = parent.rows[0].owner_user_id
    }
    return this.userById(owner)
  }

  async saveApiToken(hmac: Buffer, orgId: string, label: string): Promise<void> {
    await this.db.query(
      `INSERT INTO api_tokens (token_hmac, org_id, label) VALUES ($1, $2, $3)`,
      [hmac, orgId, label],
    )
  }

  async apiTokenFor(hmac: Buffer): Promise<{ hmac: Buffer; orgId: string; billingUserId: string } | null> {
    const result = await this.db.query<{ org_id: string }>(
      `SELECT org_id FROM api_tokens WHERE token_hmac = $1 AND revoked_at IS NULL`,
      [hmac],
    )
    const row = result.rows[0]
    if (!row) return null
    const contact = await this.billingContact(row.org_id)
    if (!contact) return null
    return { hmac, orgId: row.org_id, billingUserId: contact.id }
  }

  async touchApiToken(hmac: Buffer): Promise<void> {
    await this.db.query('UPDATE api_tokens SET last_used_at = now() WHERE token_hmac = $1', [hmac])
  }

  async apiTokens(orgId: string): Promise<{ label: string; createdAt: string; lastUsedAt: string | null }[]> {
    const result = await this.db.query<{ label: string; created_at: Date; last_used_at: Date | null }>(
      `SELECT label, created_at, last_used_at FROM api_tokens
       WHERE org_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [orgId],
    )
    return result.rows.map((row) => ({
      label: row.label,
      createdAt: new Date(row.created_at).toISOString(),
      lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    }))
  }

  async revokeApiToken(orgId: string, label: string): Promise<boolean> {
    const result = await this.db.query(
      `UPDATE api_tokens SET revoked_at = now()
       WHERE org_id = $1 AND label = $2 AND revoked_at IS NULL`,
      [orgId, label],
    )
    return (result.rowCount ?? 0) > 0
  }

  async destinationRecords(orgId: string): Promise<StoredDestination[]> {
    return readDestinations(this.db, orgId)
  }

  async destinationSummary(orgId: string) {
    return listDestinations(this.db, orgId)
  }

  async addAlertDestination(orgId: string, kind: string, target: string) {
    return addDestination(this.db, orgId, kind, target)
  }

  async removeAlertDestination(orgId: string, id: string): Promise<boolean> {
    return removeDestination(this.db, orgId, id)
  }

  async noteDestination(id: string, error: string | null): Promise<void> {
    await markDestination(this.db, id, error)
  }

  async occupantRooms(userId: string) {
    return listOccupantRooms(this.db, userId)
  }

  async saveOccupantRoom(userId: string, value: unknown) {
    return saveOccupantRoom(this.db, userId, value)
  }

  async deleteOccupantRoom(userId: string, roomId: string) {
    return deleteOccupantRoom(this.db, userId, roomId)
  }

  async occupantAlerts(userId: string, siteId: string | null, since: string | null) {
    return listOccupantAlerts(this.db, userId, siteId, since)
  }

  async saveOccupantAlerts(userId: string, value: unknown) {
    return insertOccupantAlerts(this.db, userId, value)
  }

  async occupantSettings(userId: string) {
    return readOccupantSettings(this.db, userId)
  }

  async saveOccupantSettings(userId: string, value: unknown) {
    return saveOccupantSettings(this.db, userId, value)
  }
}
