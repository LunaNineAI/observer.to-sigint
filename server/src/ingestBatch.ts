import type pg from 'pg'
import { cellKeyOf, collapseCells, collapseDevices, mergeCell, mergeDevice } from '../../shared/radios.js'
import { collapseScan, mergeRecord, mergeSiteRecord } from '../../shared/merge.js'
import { adoptStationaryPins, cleanSiteId, filedSiteId } from '../../shared/siteScope.js'
import { addPostalCode, postalCellKey, samePostalCell } from '../../shared/postal.js'
import { compactScan } from '../../shared/replay.js'
import { pingFrom, trimHistory } from '../../shared/scene.js'
import { scoreStep, walkAlreadyEarned, walkAward, type ScoreAward, type ScoreState } from '../../shared/score.js'
import {
  evilTwinNotices,
  interfaceNoise,
  newAdvertiserNotices,
  observeSite,
  takePushedEvents,
  bssidMayTakePlace,
  sitesForSighting,
  walksBeforeSighting,
  type EvilTwinNotice,
  type NewAdvertiserNotice,
  type SiteRecord,
  type SiteSighting,
  type SiteWalk,
} from '../../shared/sites.js'
import { insertFindingEvents, type FindingInsert } from './findingLog.js'
import { isHidden, optionalUuid, tombstoneSet } from './archive.js'
import { bssidHmac, decryptJson, encryptJson } from './crypto.js'
import { listSites } from './defender.js'
import type { PlaceParts } from './geocode.js'
import { nextBluetoothPlace, nextWifiPlace, siteAnchorsFor, worldPlace, type StoredBluetoothPlace, type StoredWifiPlace } from './personal.js'
import { stampMobility } from '../../shared/mobility.js'
import { dwellRssi } from '../../shared/stationary.js'
import { lastAdopted, resolveFix, STILL_MPS, type HeardPin, type TravelSample } from '../../shared/travel.js'
import type { ScenePing } from '../../shared/types.js'
import { commitScore, lockScore } from './scores.js'
import type { ScanInput } from './store.js'
import type { CellRecord, DeviceRecord, Fix, NetworkRecord } from './types.js'

const CHUNK = 400

function sampleFromPing(ping: {
  observedAt: string
  lat: number | null
  lon: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  speedMps?: number | null
}): TravelSample {
  return {
    observedAt: ping.observedAt,
    lat: ping.lat,
    lon: ping.lon,
    altitudeM: ping.altitudeM ?? null,
    verticalAccuracyM: ping.verticalAccuracyM ?? null,
    relativeM: ping.relativeM ?? null,
    speedMps: ping.speedMps ?? null,
  }
}

function sampleFromFix(fix: Fix, observedAt: string, speedMps: number | null): TravelSample {
  return {
    observedAt,
    lat: fix.lat,
    lon: fix.lon,
    altitudeM: fix.altitudeM,
    verticalAccuracyM: fix.verticalAccuracyM,
    relativeM: fix.relativeM,
    speedMps,
  }
}

function staticPins(
  networks: { bssid: string; rssi: number }[],
  devices: { address: string; rssi: number }[],
  networkRows: Map<string, NetworkRecord>,
  deviceRows: Map<string, DeviceRecord>,
): HeardPin[] {
  const pins: HeardPin[] = []
  for (const ap of networks) {
    const existing = networkRows.get(bssidHmac(ap.bssid).toString('hex'))
    if (existing?.mobility !== 'static') continue
    pins.push({ rssi: ap.rssi, lat: existing.bestLat, lon: existing.bestLon, mobility: 'static' })
  }
  for (const device of devices) {
    const existing = deviceRows.get(bssidHmac(device.address).toString('hex'))
    if (existing?.mobility !== 'static') continue
    pins.push({ rssi: device.rssi, lat: existing.bestLat, lon: existing.bestLon, mobility: 'static' })
  }
  return pins
}

export interface PreparedScan {
  scan: ScanInput
  placeParts: PlaceParts | null
}

export interface AppliedObservation {
  heard: NetworkRecord[]
  devices: DeviceRecord[]
  evilTwins: EvilTwinNotice[]
  newAdvertisers: NewAdvertiserNotice[]
  postalCode: string | null
  fix: Fix
  speedMps: number | null
  siteId: string | null
  rawPing: ReturnType<typeof pingFrom>
}

interface SealedRow {
  payload: Buffer
  nonce: Buffer
}

interface SiteBundle {
  networks: Map<string, NetworkRecord>
  devices: Map<string, DeviceRecord>
  cells: Map<string, CellRecord>
}

interface PlaceUpdate<T> {
  body: T
  firstSeen: string
  lastSeen: string
}

export async function applyScanBatch(
  client: pg.PoolClient,
  userId: string,
  prepared: PreparedScan[],
  actorId: string,
  postalAt: (lat: number, lon: number) => Promise<string | null>,
  siteHistory: ReadonlyMap<string, ScenePing[]> = new Map(),
): Promise<{
  applied: AppliedObservation[]
  enrichNetworks: NetworkRecord[]
  enrichDevices: DeviceRecord[]
  alertCritical: boolean
}> {
  const pending = uniqueScans(prepared)
  if (pending.length === 0) return { applied: [], enrichNetworks: [], enrichDevices: [], alertCritical: false }
  const accepted = await claimScans(client, userId, pending.map((item) => item.scan.scanId))
  const scans = pending.filter((item) => accepted.has(item.scan.scanId.toLowerCase()))
  if (scans.length === 0) return { applied: [], enrichNetworks: [], enrichDevices: [], alertCritical: false }

  const collapsed = scans.map((item) => ({
    item,
    networks: collapseScan(item.scan.networks),
    devices: collapseDevices(item.scan.devices ?? []),
    cells: collapseCells(item.scan.cells ?? []),
  }))
  const networkHmacs: string[] = []
  const deviceHmacs: string[] = []
  const cellHmacs: string[] = []
  const seenNetwork = new Set<string>()
  const seenDevice = new Set<string>()
  const seenCell = new Set<string>()
  for (const scan of collapsed) {
    for (const network of scan.networks) remember(seenNetwork, networkHmacs, bssidHmac(network.bssid).toString('hex'))
    for (const device of scan.devices) remember(seenDevice, deviceHmacs, bssidHmac(device.address).toString('hex'))
    for (const cell of scan.cells) remember(seenCell, cellHmacs, bssidHmac(cellKeyOf(cell)).toString('hex'))
  }

  networkHmacs.sort()
  deviceHmacs.sort()
  cellHmacs.sort()
  const hidden = await tombstoneSet(client, userId)
  const networks = await loadSealed(client, 'networks', 'bssid_hmac', userId, networkHmacs)
  const devices = await loadSealed(client, 'devices', 'address_hmac', userId, deviceHmacs)
  const cells = await loadSealed(client, 'cells', 'cell_hmac', userId, cellHmacs)
  const wifiPlaces = await loadSealed(client, 'wifi_places', 'bssid_hmac', userId, networkHmacs)
  const bluetoothPlaces = await loadSealed(client, 'bluetooth_places', 'address_hmac', userId, deviceHmacs)
  const siteState = await loadSites(client, userId)
  const siteAnchors = await siteAnchorsFor(client, userId)
  const placeClaims = [...siteState.sites.values()].flatMap((site) => site.claims)
  const score = await lockScore(client, userId)

  const networkRows = decodeRows<NetworkRecord>(networks)
  const deviceRows = decodeRows<DeviceRecord>(devices)
  const cellRows = decodeRows<CellRecord>(cells)
  const wifiRows = decodeRows<StoredWifiPlace>(wifiPlaces)
  const bluetoothRows = decodeRows<StoredBluetoothPlace>(bluetoothPlaces)
  const postalCache = new Map<string, Promise<string | null>>()
  const bestPostal = (lat: number | null, lon: number | null, scanLat: number | null, scanLon: number | null, scanPostal: string | null) => {
    if (lat == null || lon == null) return Promise.resolve(null)
    if (scanLat != null && scanLon != null && samePostalCell(scanLat, scanLon, lat, lon)) return Promise.resolve(scanPostal)
    const key = postalCellKey(lat, lon)
    const pendingLookup = postalCache.get(key)
    if (pendingLookup) return pendingLookup
    const lookup = postalAt(lat, lon)
    postalCache.set(key, lookup)
    return lookup
  }

  const applied: AppliedObservation[] = []
  const wifiTouched = new Map<string, PlaceUpdate<StoredWifiPlace>>()
  const bluetoothTouched = new Map<string, PlaceUpdate<StoredBluetoothPlace>>()
  const heardNetworks = new Set<string>()
  const heardDevices = new Set<string>()
  const heardCells = new Set<string>()
  const awards: ScoreAward[] = []
  let scoreState: ScoreState = score
  const changedSites = new Map<string, SiteRecord>()
  const walkSnapshots = new Map<string, { siteId: string; walk: SiteWalk; name: string }>()
  const loggedFindings: FindingInsert[] = []
  const declaredSites = [...new Set(collapsed.flatMap((scan) => {
    const siteId = cleanSiteId(scan.item.scan.siteId)
    return siteId && siteState.sites.has(siteId) ? [siteId] : []
  }))]
  const siteBundles = new Map<string, SiteBundle>()
  for (const siteId of declaredSites) {
    siteBundles.set(siteId, {
      networks: decodeRows(await loadSiteSealed(client, userId, siteId, 'network', networkHmacs)),
      devices: decodeRows(await loadSiteSealed(client, userId, siteId, 'device', deviceHmacs)),
      cells: decodeRows(await loadSiteSealed(client, userId, siteId, 'cell', cellHmacs)),
    })
  }
  const siteTouched = new Map<string, { networks: Set<string>; devices: Set<string>; cells: Set<string> }>()
  const siteDwell = new Map<string, ScenePing[]>()
  let activeSite: string | null | undefined
  let dwellHistory: ScenePing[] = []
  let trusted = lastAdopted([])
  let trustedAccuracy: number | null = null
  const resolved = new Map<string, Pick<Fix, 'lat' | 'lon' | 'altitudeM' | 'verticalAccuracyM' | 'relativeM'> & { speedMps: number | null }>()
  const filedByScan = new Map<string, string | null>()

  function enterSite(next: string | null): void {
    if (next === activeSite) return
    if (typeof activeSite === 'string') siteDwell.set(activeSite, dwellHistory)
    activeSite = next
    dwellHistory = next ? [...(siteDwell.get(next) ?? siteHistory.get(next) ?? [])] : []
    trusted = lastAdopted(dwellHistory.map(sampleFromPing))
    trustedAccuracy = null
    if (!next && trusted == null && scoreState.last?.lat != null && scoreState.last.lon != null) trusted = scoreState.last
    if (trusted) scoreState = { ...scoreState, last: trusted }
  }

  for (const scan of collapsed) {
    const source = scan.item.scan
    const declared = cleanSiteId(source.siteId)
    enterSite(declared && siteState.sites.has(declared) ? declared : null)
    const seenAt = new Date(source.observedAt).toISOString()
    const candidate: Fix = {
      lat: source.lat,
      lon: source.lon,
      accuracy: source.accuracy,
      altitudeM: source.altitudeM,
      verticalAccuracyM: source.verticalAccuracyM,
      relativeM: source.relativeM,
    }
    const pinBundle = declared ? siteBundles.get(declared) : null
    const choice = resolveFix(
      trusted,
      sampleFromFix(candidate, seenAt, source.speedMps),
      staticPins(
        scan.networks.filter((ap) => !isHidden(hidden, 'ap', ap.bssid)),
        scan.devices.filter((device) => !isHidden(hidden, 'adv', device.address)),
        pinBundle?.networks ?? networkRows,
        pinBundle?.devices ?? deviceRows,
      ),
    )
    const held = choice.held
    const fix: Fix = choice.adopted
      ? candidate
      : {
        lat: choice.sample.lat,
        lon: choice.sample.lon,
        accuracy: held ? trustedAccuracy : candidate.accuracy,
        altitudeM: choice.sample.altitudeM,
        verticalAccuracyM: choice.sample.verticalAccuracyM,
        relativeM: choice.sample.relativeM,
      }
    const speedMps = choice.adopted ? source.speedMps : held ? trusted?.speedMps ?? null : source.speedMps
    resolved.set(source.scanId, {
      lat: fix.lat,
      lon: fix.lon,
      altitudeM: fix.altitudeM,
      verticalAccuracyM: fix.verticalAccuracyM,
      relativeM: fix.relativeM,
      speedMps,
    })
    const postalCode = choice.adopted ? scan.item.placeParts?.postalCode ?? null : null
    const filed = choice.adopted
      ? filedSiteId([...siteState.sites.values()], { lat: fix.lat, lon: fix.lon, siteId: declared })
      : null
    filedByScan.set(source.scanId, filed)
    const siteAnchor = filed ? siteAnchors.get(filed) : null
    const anchorBssid = siteAnchor?.status === 'placed' ? siteAnchor.bssid : null
    const bundle = filed ? siteBundles.get(filed) ?? null : null
    const touched = filed
      ? siteTouched.get(filed) ?? { networks: new Set<string>(), devices: new Set<string>(), cells: new Set<string>() }
      : null
    if (filed && touched && !siteTouched.has(filed)) siteTouched.set(filed, touched)
    const heard: NetworkRecord[] = []
    const observedDevices: DeviceRecord[] = []
    const newBssids: string[] = []
    const newCellKeys: string[] = []
    const phoneStill = speedMps == null || speedMps <= STILL_MPS
    for (const ap of scan.networks) {
      if (isHidden(hidden, 'ap', ap.bssid)) continue
      const hmac = bssidHmac(ap.bssid).toString('hex')
      const existing = networkRows.get(hmac) ?? null
      const mergedRecord = mergeRecord(existing, ap, fix, seenAt, {
        still: phoneStill,
        medianRssi: phoneStill ? dwellRssi(dwellHistory, [ap.bssid]) : null,
      })
      const claimedAp = bssidMayTakePlace(mergedRecord.bssid, placeClaims, anchorBssid)
      const merged = claimedAp
        ? {
          ...mergedRecord,
          postalCodes: addPostalCode(
            addPostalCode(existing?.postalCodes, postalCode),
            await bestPostal(mergedRecord.bestLat, mergedRecord.bestLon, fix.lat, fix.lon, postalCode),
          ),
        }
        : mergedRecord
      if (!existing) newBssids.push(merged.bssid)
      networkRows.set(hmac, merged)
      heardNetworks.add(hmac)
      heard.push(merged)
      if (bundle && touched) {
        const siteMerged = mergeSiteRecord(bundle.networks.get(hmac) ?? null, ap, fix, seenAt, {
          still: phoneStill,
          medianRssi: phoneStill ? dwellRssi(dwellHistory, [ap.bssid]) : null,
        })
        bundle.networks.set(hmac, siteMerged)
        touched.networks.add(hmac)
      }
    }
    for (const device of scan.devices) {
      if (isHidden(hidden, 'adv', device.address)) continue
      const hmac = bssidHmac(device.address).toString('hex')
      const existing = deviceRows.get(hmac) ?? null
      const mergedDevice = mergeDevice(existing, device, fix, seenAt)
      const merged = {
        ...mergedDevice,
        postalCodes: addPostalCode(
          addPostalCode(existing?.postalCodes, postalCode),
          await bestPostal(mergedDevice.bestLat, mergedDevice.bestLon, fix.lat, fix.lon, postalCode),
        ),
      }
      deviceRows.set(hmac, merged)
      heardDevices.add(hmac)
      observedDevices.push(merged)
      if (bundle && touched) {
        bundle.devices.set(hmac, mergeDevice(bundle.devices.get(hmac) ?? null, device, fix, seenAt))
        touched.devices.add(hmac)
      }
    }
    for (const cell of scan.cells) {
      const key = cellKeyOf(cell)
      const hmac = bssidHmac(key).toString('hex')
      const existing = cellRows.get(hmac) ?? null
      if (!existing) newCellKeys.push(key)
      cellRows.set(hmac, mergeCell(existing, cell, fix, seenAt))
      heardCells.add(hmac)
      if (bundle && touched) {
        bundle.cells.set(hmac, mergeCell(bundle.cells.get(hmac) ?? null, cell, fix, seenAt))
        touched.cells.add(hmac)
      }
    }
    const place = choice.adopted ? worldPlace(scan.item.placeParts) : null
    for (const network of heard) {
      if (!bssidMayTakePlace(network.bssid, placeClaims, anchorBssid)) continue
      const hmac = bssidHmac(network.bssid).toString('hex')
      const next = nextWifiPlace(wifiTouched.get(hmac)?.body ?? wifiRows.get(hmac) ?? null, network, place)
      if (!next) continue
      const previous = wifiTouched.get(hmac)
      wifiTouched.set(hmac, {
        body: next,
        firstSeen: previous && previous.firstSeen < network.firstSeen ? previous.firstSeen : network.firstSeen,
        lastSeen: previous && previous.lastSeen > network.lastSeen ? previous.lastSeen : network.lastSeen,
      })
    }
    for (const device of observedDevices) {
      const hmac = bssidHmac(device.address).toString('hex')
      const next = nextBluetoothPlace(bluetoothTouched.get(hmac)?.body ?? bluetoothRows.get(hmac) ?? null, device, place)
      if (!next) continue
      const previous = bluetoothTouched.get(hmac)
      bluetoothTouched.set(hmac, {
        body: next,
        firstSeen: previous && previous.firstSeen < device.firstSeen ? previous.firstSeen : device.firstSeen,
        lastSeen: previous && previous.lastSeen > device.lastSeen ? previous.lastSeen : device.lastSeen,
      })
    }
    const awardCount = awards.length
    const folded = foldSites(siteState, changedSites, walkSnapshots, {
      at: seenAt,
      lat: fix.lat,
      lon: fix.lon,
      heard: heard.map((network) => ({
        bssid: network.bssid,
        ssid: network.ssid,
        security: network.security,
        channel: network.channel,
        rssi: network.lastRssi,
        capabilities: network.capabilities,
        vendorOuis: network.vendorOuis,
        band: network.band,
      })),
      heardDevices: observedDevices.map((device) => ({
        address: device.address,
        name: device.name,
        addressType: device.addressType,
        serviceUuids: device.serviceUuids,
      })),
      noise: interfaceNoise({
        interfaceNoise: source.interfaceNoiseDbm,
        interfaceBand: source.interfaceBand,
        interfaceChannel: source.interfaceChannel,
      }),
      siteId: source.siteId,
    }, awards, loggedFindings)
    const twins = folded.evilTwins
    const siteAwards = awards.slice(awardCount)
    if (siteAwards.length > 0) {
      scoreState = {
        ...scoreState,
        points: scoreState.points + siteAwards.reduce((sum, award) => sum + award.points, 0),
      }
    }
    const step = scoreStep(scoreState, {
      scanId: source.scanId,
      observedAt: seenAt,
      lat: fix.lat,
      lon: fix.lon,
      altitudeM: fix.altitudeM,
      verticalAccuracyM: fix.verticalAccuracyM,
      relativeM: fix.relativeM,
      speedMps,
      newBssids,
      newCellKeys,
    })
    scoreState = step.state
    if (filed || !declared) {
      if (choice.adopted) {
        trusted = choice.sample
        trustedAccuracy = source.accuracy
      } else if (held && trusted) {
        trusted = { ...trusted, observedAt: seenAt }
      }
      if (trusted && (choice.adopted || held)) scoreState = { ...scoreState, last: trusted }
    }
    awards.push(...step.awards)
    applied.push({
      heard,
      devices: observedDevices,
      evilTwins: twins,
      newAdvertisers: folded.newAdvertisers,
      postalCode,
      fix,
      speedMps,
      siteId: filed,
      rawPing: pingFrom({
        ...source,
        siteId: filed,
        lat: fix.lat,
        lon: fix.lon,
        altitudeM: fix.altitudeM,
        verticalAccuracyM: fix.verticalAccuracyM,
        relativeM: fix.relativeM,
        speedMps,
        devices: scan.devices,
        cells: scan.cells,
      }),
    })
    if (filed || !declared) dwellHistory = trimHistory([...dwellHistory, applied[applied.length - 1].rawPing])
  }
  if (typeof activeSite === 'string') siteDwell.set(activeSite, dwellHistory)

  for (const [siteId, touched] of siteTouched) {
    const bundle = siteBundles.get(siteId)
    if (!bundle) continue
    const shifted = new Map(adoptStationaryPins([...bundle.networks.values()], siteDwell.get(siteId) ?? []).map((record) => [
      bssidHmac(record.bssid).toString('hex'),
      record,
    ]))
    for (const [hmac, record] of shifted) {
      if (touched.networks.has(hmac)) bundle.networks.set(hmac, record)
    }
    await writeSiteCatalog(client, userId, siteId, 'network', touched.networks, bundle.networks)
    await writeSiteCatalog(client, userId, siteId, 'device', touched.devices, bundle.devices)
    await writeSiteCatalog(client, userId, siteId, 'cell', touched.cells, bundle.cells)
  }

  const labeled = stampMobility(
    [...heardNetworks].flatMap((hmac) => {
      const row = networkRows.get(hmac)
      return row ? [row] : []
    }),
    [...heardDevices].flatMap((hmac) => {
      const row = deviceRows.get(hmac)
      return row ? [row] : []
    }),
    dwellHistory,
  )
  for (const network of labeled.networks) networkRows.set(bssidHmac(network.bssid).toString('hex'), network)
  for (const device of labeled.devices) deviceRows.set(bssidHmac(device.address).toString('hex'), device)

  await writeSealed(client, 'networks', 'bssid_hmac', userId, heardNetworks, networkRows)
  await writeSealed(client, 'devices', 'address_hmac', userId, heardDevices, deviceRows)
  await writeSealed(client, 'cells', 'cell_hmac', userId, heardCells, cellRows)
  await writePlaces(client, 'wifi_places', 'bssid_hmac', userId, wifiTouched)
  await writePlaces(client, 'bluetooth_places', 'address_hmac', userId, bluetoothTouched)
  await writeScans(client, userId, actorId, scans.map((item) => {
    const fix = resolved.get(item.scan.scanId)
    const siteId = filedByScan.get(item.scan.scanId) ?? null
    return { ...(fix ? { ...item.scan, ...fix } : item.scan), siteId }
  }))
  await writeSites(client, userId, [...changedSites.values()], [...walkSnapshots.values()])
  await insertFindingEvents(client, userId, loggedFindings)
  await commitScore(client, userId, scoreState, awards)
  return {
    applied,
    enrichNetworks: [...heardNetworks].flatMap((hmac) => {
      const row = networkRows.get(hmac)
      return row ? [row] : []
    }),
    enrichDevices: [...heardDevices].flatMap((hmac) => {
      const row = deviceRows.get(hmac)
      return row ? [row] : []
    }),
    alertCritical: loggedFindings.some((row) => row.event.severity === 'critical' || row.event.kind === 'intrusion'),
  }
}

function remember(seen: Set<string>, list: string[], hmac: string): void {
  if (seen.has(hmac)) return
  seen.add(hmac)
  list.push(hmac)
}

function uniqueScans(prepared: PreparedScan[]): PreparedScan[] {
  const seen = new Set<string>()
  const unique: PreparedScan[] = []
  for (const item of prepared) {
    const id = item.scan.scanId.toLowerCase()
    if (seen.has(id)) continue
    seen.add(id)
    unique.push(item)
  }
  return unique
}

async function claimScans(client: pg.PoolClient, userId: string, scanIds: string[]): Promise<Set<string>> {
  const rows = await queryChunks(
    client,
    `INSERT INTO applied_scans (user_id, scan_id)
     SELECT $1, t.scan_id::uuid
     FROM unnest($2::text[]) AS t(scan_id)
     ON CONFLICT DO NOTHING
     RETURNING scan_id::text AS scan_id`,
    [userId],
    [scanIds],
  )
  return new Set(rows.map((row) => String(row.scan_id).toLowerCase()))
}

async function loadSealed(
  client: pg.PoolClient,
  table: 'networks' | 'devices' | 'cells' | 'wifi_places' | 'bluetooth_places',
  column: 'bssid_hmac' | 'address_hmac' | 'cell_hmac',
  userId: string,
  hmacs: string[],
): Promise<Map<string, SealedRow>> {
  const rows = await queryChunks(
    client,
    `SELECT encode(${column}, 'hex') AS hmac, payload, nonce
     FROM ${table}
     WHERE user_id = $1
       AND ${column} IN (SELECT decode(x, 'hex') FROM unnest($2::text[]) AS x)
     ORDER BY ${column}
     FOR UPDATE`,
    [userId],
    [hmacs],
  )
  const loaded = new Map<string, SealedRow>()
  for (const row of rows) {
    loaded.set(String(row.hmac), { payload: row.payload as Buffer, nonce: row.nonce as Buffer })
  }
  return loaded
}

function decodeRows<T>(rows: Map<string, SealedRow>): Map<string, T> {
  const decoded = new Map<string, T>()
  for (const [hmac, row] of rows) decoded.set(hmac, decryptJson<T>(row.payload, row.nonce))
  return decoded
}

async function loadSites(client: pg.PoolClient, userId: string): Promise<{
  sites: Map<string, SiteRecord>
  walks: Map<string, SiteWalk[]>
}> {
  const sites = new Map((await listSites(client, userId)).map((site) => [site.id, site]))
  const walks = new Map<string, SiteWalk[]>()
  if (sites.size === 0) return { sites, walks }
  const rows = await client.query<{ site_id: string; payload: Buffer; nonce: Buffer }>(
    `SELECT site_id::text AS site_id, payload, nonce
     FROM (
       SELECT site_id, payload, nonce,
              row_number() OVER (PARTITION BY site_id ORDER BY walked_at DESC) AS n
       FROM site_walks
       WHERE user_id = $1 AND site_id = ANY($2::uuid[])
     ) recent
     WHERE n <= 100`,
    [userId, [...sites.keys()]],
  )
  for (const row of rows.rows) {
    try {
      const walk = asWalk(decryptJson(row.payload, row.nonce))
      if (!walk) continue
      const list = walks.get(row.site_id) ?? []
      list.push(walk)
      walks.set(row.site_id, list)
    } catch {
      continue
    }
  }
  return { sites, walks }
}

function asWalk(value: unknown): SiteWalk | null {
  if (!value || typeof value !== 'object') return null
  const walk = value as SiteWalk
  if (typeof walk.startedAt !== 'string' || !Array.isArray(walk.heard)) return null
  if (!Array.isArray(walk.heardDevices)) walk.heardDevices = []
  return walk
}

function foldSites(
  state: { sites: Map<string, SiteRecord>; walks: Map<string, SiteWalk[]> },
  changed: Map<string, SiteRecord>,
  snapshots: Map<string, { siteId: string; walk: SiteWalk; name: string }>,
  sighting: SiteSighting,
  awards: ScoreAward[],
  logged: FindingInsert[],
): { evilTwins: EvilTwinNotice[]; newAdvertisers: NewAdvertiserNotice[] } {
  if (sighting.lat == null || sighting.lon == null) return { evilTwins: [], newAdvertisers: [] }
  const notices: EvilTwinNotice[] = []
  const advertisers: NewAdvertiserNotice[] = []
  for (const site of sitesForSighting([...state.sites.values()], sighting)) {
    const siteId = site.id
    const stored = state.walks.get(siteId) ?? []
    const prior = walksBeforeSighting(site, sighting.at, stored)
    const taken = takePushedEvents(() => observeSite(site, sighting, prior))
    const next = taken.value
    if (next === site) continue
    notices.push(...evilTwinNotices(site, next))
    advertisers.push(...newAdvertiserNotices(site, next))
    for (const event of taken.events) logged.push({ siteId, site: next.name, event })
    state.sites.set(siteId, next)
    changed.set(siteId, next)
    if (next.lastWalk) {
      const walks = state.walks.get(siteId) ?? []
      const index = walks.findIndex((walk) => walk.startedAt === next.lastWalk?.startedAt)
      if (index >= 0) walks[index] = next.lastWalk
      else walks.unshift(next.lastWalk)
      state.walks.set(siteId, walks.slice(0, 100))
      snapshots.set(`${siteId}\0${next.lastWalk.startedAt}`, { siteId, walk: next.lastWalk, name: next.name })
    }
    const earlierHeard = prior.reduce((sum, walk) => sum + walk.heard.length, 0)
    const award = walkAward({
      siteId,
      heardBeacons: next.lastWalk?.heard.length ?? 0,
      alreadyEarned: walkAlreadyEarned(site.lastWalk?.heard.length ?? 0, earlierHeard),
    })
    if (award) awards.push(award)
  }
  return { evilTwins: notices, newAdvertisers: advertisers }
}

function hexSeal(value: unknown): { payload: string; nonce: string } {
  const sealed = encryptJson(value)
  return { payload: sealed.payload.toString('hex'), nonce: sealed.nonce.toString('hex') }
}

async function writeSealed<T>(
  client: pg.PoolClient,
  table: 'networks' | 'devices' | 'cells',
  column: 'bssid_hmac' | 'address_hmac' | 'cell_hmac',
  userId: string,
  keys: Set<string>,
  rows: Map<string, T>,
): Promise<void> {
  const hmacs: string[] = []
  const payloads: string[] = []
  const nonces: string[] = []
  for (const hmac of keys) {
    const row = rows.get(hmac)
    if (!row) continue
    const sealed = hexSeal(row)
    hmacs.push(hmac)
    payloads.push(sealed.payload)
    nonces.push(sealed.nonce)
  }
  await queryChunks(
    client,
    `INSERT INTO ${table} (user_id, ${column}, payload, nonce, updated_at)
     SELECT $1, decode(t.hmac, 'hex'), decode(t.payload, 'hex'), decode(t.nonce, 'hex'), now()
     FROM unnest($2::text[], $3::text[], $4::text[]) AS t(hmac, payload, nonce)
     ON CONFLICT (user_id, ${column}) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
    [userId],
    [hmacs, payloads, nonces],
  )
}

async function writePlaces<T>(
  client: pg.PoolClient,
  table: 'wifi_places' | 'bluetooth_places',
  column: 'bssid_hmac' | 'address_hmac',
  userId: string,
  places: Map<string, PlaceUpdate<T>>,
): Promise<void> {
  const hmacs: string[] = []
  const payloads: string[] = []
  const nonces: string[] = []
  const firstSeen: string[] = []
  const lastSeen: string[] = []
  for (const [hmac, place] of places) {
    const sealed = hexSeal(place.body)
    hmacs.push(hmac)
    payloads.push(sealed.payload)
    nonces.push(sealed.nonce)
    firstSeen.push(place.firstSeen)
    lastSeen.push(place.lastSeen)
  }
  await queryChunks(
    client,
    `INSERT INTO ${table} (user_id, ${column}, payload, nonce, first_seen, last_seen)
     SELECT $1, decode(t.hmac, 'hex'), decode(t.payload, 'hex'), decode(t.nonce, 'hex'),
            t.first_seen::timestamptz, t.last_seen::timestamptz
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
       AS t(hmac, payload, nonce, first_seen, last_seen)
     ON CONFLICT (user_id, ${column}) DO UPDATE SET
       payload = EXCLUDED.payload,
       nonce = EXCLUDED.nonce,
       first_seen = LEAST(${table}.first_seen, EXCLUDED.first_seen),
       last_seen = GREATEST(${table}.last_seen, EXCLUDED.last_seen)`,
    [userId],
    [hmacs, payloads, nonces, firstSeen, lastSeen],
  )
}

async function writeScans(client: pg.PoolClient, userId: string, actorId: string, scans: ScanInput[]): Promise<void> {
  const scannerIds: string[] = []
  const scannerPayloads: string[] = []
  const scannerNonces: string[] = []
  const scanners = new Map<string, { payload: string; nonce: string }>()
  const scanIds: string[] = []
  const driveIds: string[] = []
  const scanScannerIds: string[] = []
  const observed: string[] = []
  const payloads: string[] = []
  const nonces: string[] = []
  const siteIds: string[] = []
  for (const scan of scans) {
    const compact = compactScan({
      scanId: scan.scanId,
      driveId: optionalUuid(scan.driveId),
      scannerId: optionalUuid(scan.scannerId),
      scannerLabel: scan.scannerLabel,
      observedAt: scan.observedAt,
      lat: scan.lat,
      lon: scan.lon,
      altitudeM: scan.altitudeM,
      verticalAccuracyM: scan.verticalAccuracyM,
      relativeM: scan.relativeM,
      speedMps: scan.speedMps,
      siteId: scan.siteId,
      networks: scan.networks,
      devices: scan.devices,
      cells: scan.cells,
    })
    if (compact.scannerId) {
      scanners.set(compact.scannerId, hexSeal({ label: compact.scannerLabel?.trim().slice(0, 80) || 'Scanner' }))
    }
    const sealed = hexSeal(compact)
    scanIds.push(scan.scanId)
    driveIds.push(compact.driveId ?? '')
    scanScannerIds.push(compact.scannerId ?? '')
    observed.push(scan.observedAt)
    payloads.push(sealed.payload)
    nonces.push(sealed.nonce)
    siteIds.push(cleanSiteId(scan.siteId) ?? '')
  }
  for (const [scannerId, sealed] of scanners) {
    scannerIds.push(scannerId)
    scannerPayloads.push(sealed.payload)
    scannerNonces.push(sealed.nonce)
  }
  await queryChunks(
    client,
    `INSERT INTO scanners (user_id, scanner_id, payload, nonce, last_seen_at)
     SELECT $1, t.scanner_id::uuid, decode(t.payload, 'hex'), decode(t.nonce, 'hex'), now()
     FROM unnest($2::text[], $3::text[], $4::text[]) AS t(scanner_id, payload, nonce)
     ON CONFLICT (user_id, scanner_id) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, last_seen_at = now()`,
    [userId],
    [scannerIds, scannerPayloads, scannerNonces],
  )
  await queryChunks(
    client,
    `INSERT INTO scans (user_id, scan_id, drive_id, scanner_id, observed_at, payload, nonce, actor_id, site_id, site_checked)
     SELECT $1, t.scan_id::uuid, NULLIF(t.drive_id, '')::uuid, NULLIF(t.scanner_id, '')::uuid,
            t.observed_at::timestamptz, decode(t.payload, 'hex'), decode(t.nonce, 'hex'), $2::uuid,
            NULLIF(t.site_id, '')::uuid, true
     FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
       AS t(scan_id, drive_id, scanner_id, observed_at, payload, nonce, site_id)
     ON CONFLICT (user_id, scan_id) DO NOTHING`,
    [userId, actorId],
    [scanIds, driveIds, scanScannerIds, observed, payloads, nonces, siteIds],
  )
}

async function loadSiteSealed(
  client: pg.PoolClient,
  userId: string,
  siteId: string,
  kind: 'network' | 'device' | 'cell',
  hmacs: string[],
): Promise<Map<string, SealedRow>> {
  const rows = await queryChunks(
    client,
    `SELECT encode(item_hmac, 'hex') AS hmac, payload, nonce
     FROM site_catalog
     WHERE user_id = $1 AND site_id = $2::uuid AND kind = $3
       AND item_hmac IN (SELECT decode(x, 'hex') FROM unnest($4::text[]) AS x)
     ORDER BY item_hmac
     FOR UPDATE`,
    [userId, siteId, kind],
    [hmacs],
  )
  const loaded = new Map<string, SealedRow>()
  for (const row of rows) {
    loaded.set(String(row.hmac), { payload: row.payload as Buffer, nonce: row.nonce as Buffer })
  }
  return loaded
}

async function writeSiteCatalog<T>(
  client: pg.PoolClient,
  userId: string,
  siteId: string,
  kind: 'network' | 'device' | 'cell',
  keys: Set<string>,
  rows: Map<string, T>,
): Promise<void> {
  const hmacs: string[] = []
  const payloads: string[] = []
  const nonces: string[] = []
  for (const hmac of keys) {
    const row = rows.get(hmac)
    if (!row) continue
    const sealed = hexSeal(row)
    hmacs.push(hmac)
    payloads.push(sealed.payload)
    nonces.push(sealed.nonce)
  }
  await queryChunks(
    client,
    `INSERT INTO site_catalog (user_id, site_id, kind, item_hmac, payload, nonce, updated_at)
     SELECT $1, $2::uuid, $3, decode(t.hmac, 'hex'), decode(t.payload, 'hex'), decode(t.nonce, 'hex'), now()
     FROM unnest($4::text[], $5::text[], $6::text[]) AS t(hmac, payload, nonce)
     ON CONFLICT (user_id, site_id, kind, item_hmac) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
    [userId, siteId, kind],
    [hmacs, payloads, nonces],
  )
}

async function writeSites(
  client: pg.PoolClient,
  userId: string,
  sites: SiteRecord[],
  walks: { siteId: string; walk: SiteWalk; name: string }[],
): Promise<void> {
  const siteIds: string[] = []
  const sitePayloads: string[] = []
  const siteNonces: string[] = []
  for (const site of sites) {
    const sealed = hexSeal(site)
    siteIds.push(site.id)
    sitePayloads.push(sealed.payload)
    siteNonces.push(sealed.nonce)
  }
  await queryChunks(
    client,
    `INSERT INTO sites (user_id, site_id, payload, nonce, updated_at)
     SELECT $1, t.site_id::uuid, decode(t.payload, 'hex'), decode(t.nonce, 'hex'), now()
     FROM unnest($2::text[], $3::text[], $4::text[]) AS t(site_id, payload, nonce)
     ON CONFLICT (user_id, site_id) DO UPDATE
     SET payload = EXCLUDED.payload, nonce = EXCLUDED.nonce, updated_at = now()`,
    [userId],
    [siteIds, sitePayloads, siteNonces],
  )
  const walkSites: string[] = []
  const started: string[] = []
  const walked: string[] = []
  const walkPayloads: string[] = []
  const walkNonces: string[] = []
  for (const walk of walks) {
    const sealed = hexSeal({ ...walk.walk, name: walk.name })
    walkSites.push(walk.siteId)
    started.push(walk.walk.startedAt)
    walked.push(walk.walk.walkedAt)
    walkPayloads.push(sealed.payload)
    walkNonces.push(sealed.nonce)
  }
  await queryChunks(
    client,
    `INSERT INTO site_walks (user_id, site_id, started_at, walked_at, payload, nonce)
     SELECT $1, t.site_id::uuid, t.started_at::timestamptz, t.walked_at::timestamptz,
            decode(t.payload, 'hex'), decode(t.nonce, 'hex')
     FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
       AS t(site_id, started_at, walked_at, payload, nonce)
     ON CONFLICT (user_id, site_id, started_at) DO UPDATE
     SET walked_at = EXCLUDED.walked_at, payload = EXCLUDED.payload, nonce = EXCLUDED.nonce`,
    [userId],
    [walkSites, started, walked, walkPayloads, walkNonces],
  )
}

async function queryChunks(
  client: pg.PoolClient,
  sql: string,
  head: unknown[],
  columns: unknown[][],
): Promise<Record<string, unknown>[]> {
  const total = columns[0]?.length ?? 0
  if (total === 0) return []
  const rows: Record<string, unknown>[] = []
  for (let start = 0; start < total; start += CHUNK) {
    const slice = columns.map((column) => column.slice(start, start + CHUNK))
    const result = await client.query(sql, [...head, ...slice])
    rows.push(...(result.rows as Record<string, unknown>[]))
  }
  return rows
}
