import { groupAccessPoints, groupAdvertisers, type AccessPoint, type AdvertiserGroup } from './accessPoints.js'
import { stampMobility } from './mobility.js'
import { collapseScan, mergeSiteRecord, normalizeBssid } from './merge.js'
import { addPostalCode, cleanPostalCode, samePostalCell } from './postal.js'
import { circleFor, snapshotFrom } from './range.js'
import { cellKeyOf, mergeCell, mergeDevice, normalizeMac } from './radios.js'
import { inferScene, pingFrom, stripPing, trimHistory } from './scene.js'
import { openRows } from './security.js'
import { lastAdopted, resolveFix, type HeardPin, type TravelSample } from './travel.js'
import type { CellRecord, DeviceRecord, Fix, NetworkRecord, OpenRow, RangeSnapshot, Room, ScanAp, ScanCell, ScanDevice, ScenePing } from './types.js'

export interface JournalScan {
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
  accountId?: string | null
  siteId?: string | null
  orgId?: string | null
  uploaded?: boolean
}

export interface LocalCatalog {
  networks: NetworkRecord[]
  devices: DeviceRecord[]
  cells: CellRecord[]
  history: RangeSnapshot['history']
  heardBssids: string[]
  phone: Fix
  postalCodes: string[]
  foldedScanIds: string[]
  syncedBssids: string[]
  speedMps: number | null
  rooms: Room[]
  accountId?: string
  recorderAccountId?: string
  scopeSiteId?: string
}

export interface PresentedCatalog {
  range: RangeSnapshot
  circle: NetworkRecord[]
  networks: NetworkRecord[]
  accessPoints: AccessPoint[]
  advertisers: AdvertiserGroup[]
  openRows: OpenRow[]
  count: number
}

function emptyFix(): Fix {
  return {
    lat: null,
    lon: null,
    accuracy: null,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
  }
}

export function emptyCatalog(): LocalCatalog {
  return {
    networks: [],
    devices: [],
    cells: [],
    history: [],
    heardBssids: [],
    phone: emptyFix(),
    postalCodes: [],
    foldedScanIds: [],
    syncedBssids: [],
    speedMps: null,
    rooms: [],
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function seenAtOf(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return new Date().toISOString()
  return date.toISOString()
}

function fixFrom(scan: JournalScan): Fix {
  return {
    lat: numberOrNull(scan.lat),
    lon: numberOrNull(scan.lon),
    accuracy: numberOrNull(scan.accuracy),
    altitudeM: numberOrNull(scan.altitudeM),
    verticalAccuracyM: numberOrNull(scan.verticalAccuracyM),
    relativeM: numberOrNull(scan.relativeM),
  }
}

function sampleFromPing(ping: ScenePing): TravelSample {
  return {
    observedAt: ping.observedAt,
    lat: ping.lat,
    lon: ping.lon,
    altitudeM: ping.altitudeM ?? null,
    verticalAccuracyM: ping.verticalAccuracyM ?? null,
    relativeM: ping.relativeM ?? null,
    speedMps: ping.speedMps,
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

function fixFromSample(sample: TravelSample, accuracy: number | null): Fix {
  return {
    lat: sample.lat,
    lon: sample.lon,
    accuracy,
    altitudeM: sample.altitudeM,
    verticalAccuracyM: sample.verticalAccuracyM,
    relativeM: sample.relativeM,
  }
}

function heardPins(
  networks: NetworkRecord[],
  devices: DeviceRecord[],
  aps: ScanAp[],
  devs: ScanDevice[],
): HeardPin[] {
  const pins: HeardPin[] = []
  for (const ap of aps) {
    const existing = networks.find((network) => network.bssid === ap.bssid)
    if (existing?.mobility !== 'static') continue
    pins.push({ rssi: ap.rssi, lat: existing.bestLat, lon: existing.bestLon, mobility: 'static' })
  }
  for (const device of devs) {
    let address = ''
    try {
      address = normalizeMac(device.address)
    } catch {
      continue
    }
    const existing = devices.find((item) => item.address === address)
    if (existing?.mobility !== 'static') continue
    pins.push({ rssi: device.rssi, lat: existing.bestLat, lon: existing.bestLon, mobility: 'static' })
  }
  return pins
}

function collapseSafe(networks: ScanAp[]): ScanAp[] {
  const valid: ScanAp[] = []
  for (const network of networks) {
    try {
      valid.push({ ...network, bssid: normalizeBssid(network.bssid) })
    } catch {
      continue
    }
  }
  return collapseScan(valid)
}

function adoptTrusted(catalog: LocalCatalog): {
  phone: Fix
  speedMps: number | null
  trusted: TravelSample | null
  trustedAccuracy: number | null
  changed: boolean
} {
  const history = catalog.history ?? []
  let phone = catalog.phone
  let speedMps = catalog.speedMps
  let trusted = lastAdopted(history.map(sampleFromPing))
  let trustedAccuracy = phone.accuracy
  if (trusted?.lat != null && trusted.lon != null) {
    const shifted = phone.lat !== trusted.lat || phone.lon !== trusted.lon
    if (shifted) trustedAccuracy = null
    const nextPhone = fixFromSample(trusted, trustedAccuracy)
    const nextSpeed = trusted.speedMps ?? null
    const changed = nextPhone.lat !== phone.lat
      || nextPhone.lon !== phone.lon
      || nextPhone.accuracy !== phone.accuracy
      || nextPhone.altitudeM !== phone.altitudeM
      || nextPhone.verticalAccuracyM !== phone.verticalAccuracyM
      || nextPhone.relativeM !== phone.relativeM
      || nextSpeed !== speedMps
    return { phone: changed ? nextPhone : phone, speedMps: nextSpeed, trusted, trustedAccuracy, changed }
  }
  if (phone.lat != null && phone.lon != null) {
    trusted = sampleFromFix(phone, history.at(-1)?.observedAt ?? '', speedMps)
  }
  return { phone, speedMps, trusted, trustedAccuracy, changed: false }
}

function sliceOwned<T>(list: T[], owned: { value: boolean }): T[] {
  if (owned.value) return list
  owned.value = true
  return list.slice()
}

function indexBy<T>(list: readonly T[], key: (item: T) => string): Map<string, number> {
  const index = new Map<string, number>()
  list.forEach((item, at) => {
    const id = key(item)
    if (!index.has(id)) index.set(id, at)
  })
  return index
}

function placeRecord<T>(
  list: T[],
  owned: { value: boolean },
  index: Map<string, number>,
  key: string,
  merged: T,
): T[] {
  const next = sliceOwned(list, owned)
  const at = index.get(key)
  if (at == null) {
    next.unshift(merged)
    for (const [id, pos] of index) index.set(id, pos + 1)
    index.set(key, 0)
    return next
  }
  next[at] = merged
  return next
}

export function foldScans(catalog: LocalCatalog, scans: JournalScan[]): LocalCatalog {
  const folded = new Set(catalog.foldedScanIds)
  let pending = false
  for (const scan of scans) {
    if (scan.scanId && !folded.has(scan.scanId)) {
      pending = true
      break
    }
  }
  const adopted = adoptTrusted(catalog)
  if (!pending) {
    if (!adopted.changed) return catalog
    return { ...catalog, phone: adopted.phone, speedMps: adopted.speedMps }
  }
  const networksOwned = { value: false }
  const devicesOwned = { value: false }
  const cellsOwned = { value: false }
  let networks = catalog.networks
  let devices = catalog.devices ?? []
  let cells = catalog.cells ?? []
  let history = catalog.history ?? []
  let phone = adopted.phone
  let speedMps = adopted.speedMps
  let heardBssids = catalog.heardBssids
  let trusted = adopted.trusted
  let trustedAccuracy = adopted.trustedAccuracy
  let trustedSite: string | null | undefined
  const networkAt = indexBy(networks, (network) => network.bssid)
  const deviceAt = indexBy(devices, (device) => device.address)
  const cellAt = indexBy(cells, (cell) => cell.key)
  for (const scan of scans) {
    if (!scan.scanId || folded.has(scan.scanId)) continue
    const scanSite = scan.siteId ?? null
    if (trustedSite !== undefined && scanSite !== trustedSite) {
      trusted = null
      trustedAccuracy = null
      phone = emptyFix()
      speedMps = null
      history = []
    }
    trustedSite = scanSite
    const collapsed = collapseSafe(scan.networks ?? [])
    const fix = fixFrom(scan)
    const seenAt = seenAtOf(scan.observedAt)
    const choice = resolveFix(
      trusted,
      sampleFromFix(fix, seenAt, numberOrNull(scan.speedMps)),
      heardPins(networks, devices, collapsed, scan.devices ?? []),
    )
    const held = choice.held
    const stored = choice.adopted
      ? fix
      : fixFromSample(choice.sample, held ? trustedAccuracy : fix.accuracy)
    const storedSpeed = choice.adopted ? numberOrNull(scan.speedMps) : held ? trusted?.speedMps ?? null : numberOrNull(scan.speedMps)
    const heard: string[] = []
    for (const ap of collapsed) {
      const at = networkAt.get(ap.bssid)
      const existing = at == null ? null : networks[at] ?? null
      const merged = mergeSiteRecord(existing, ap, stored, seenAt)
      networks = placeRecord(networks, networksOwned, networkAt, ap.bssid, merged)
      heard.push(merged.bssid)
    }
    const ping = pingFrom({
      ...scan,
      observedAt: seenAt,
      lat: stored.lat,
      lon: stored.lon,
      altitudeM: stored.altitudeM,
      verticalAccuracyM: stored.verticalAccuracyM,
      relativeM: stored.relativeM,
      speedMps: storedSpeed,
    })
    for (const device of ping.devices) {
      try {
        const at = deviceAt.get(device.address)
        const merged = mergeDevice(at == null ? null : devices[at] ?? null, device, stored, seenAt)
        devices = placeRecord(devices, devicesOwned, deviceAt, device.address, merged)
      } catch {
        continue
      }
    }
    for (const cell of ping.cells) {
      const key = cellKeyOf(cell)
      const at = cellAt.get(key)
      const merged = mergeCell(at == null ? null : cells[at] ?? null, cell, stored, seenAt)
      cells = placeRecord(cells, cellsOwned, cellAt, key, merged)
    }
    history = trimHistory([...history, stripPing(ping)])
    if (choice.adopted) {
      trusted = choice.sample
      trustedAccuracy = fix.accuracy
      phone = stored
      speedMps = storedSpeed
    } else if (held && trusted) {
      trusted = { ...trusted, observedAt: seenAt }
    }
    heardBssids = heard
    folded.add(scan.scanId)
  }
  const stamped = stampMobility(networks, devices, history)
  return {
    networks: stamped.networks,
    devices: stamped.devices,
    cells,
    history,
    heardBssids,
    phone,
    postalCodes: catalog.postalCodes ?? [],
    foldedScanIds: [...folded],
    syncedBssids: catalog.syncedBssids,
    speedMps,
    rooms: catalog.rooms ?? [],
    accountId: catalog.accountId,
    recorderAccountId: catalog.recorderAccountId,
    scopeSiteId: catalog.scopeSiteId,
  }
}

export function scanHearsSaved(networks: { bssid: string }[], syncedBssids: string[]): boolean {
  const saved = new Set(syncedBssids.map((bssid) => bssid.toLowerCase()))
  if (saved.size === 0) return false
  return networks.some((network) => {
    try {
      return saved.has(normalizeBssid(network.bssid))
    } catch {
      return false
    }
  })
}

export function reconcileCatalog(
  catalog: LocalCatalog,
  journal: JournalScan[],
  server: { networks: NetworkRecord[]; devices?: DeviceRecord[]; cells?: CellRecord[]; snapshot: RangeSnapshot } | null,
): LocalCatalog {
  if (!server) return foldScans(catalog, journal)
  const synced = new Set(catalog.syncedBssids.map((bssid) => bssid.toLowerCase()))
  for (const network of server.networks) synced.add(network.bssid.toLowerCase())
  const uploaded = journal.filter((scan) => scan.uploaded).map((scan) => scan.scanId)
  const base: LocalCatalog = {
    networks: server.networks,
    devices: server.devices ?? [],
    cells: server.cells ?? [],
    history: server.snapshot.history ?? [],
    heardBssids: server.snapshot.heard.map((network) => network.bssid),
    phone: server.snapshot.phone,
    postalCodes: server.snapshot.postalCodes ?? [],
    foldedScanIds: uploaded,
    syncedBssids: [...synced],
    speedMps: server.snapshot.speedMps,
    rooms: server.snapshot.rooms ?? [],
    accountId: catalog.accountId,
    recorderAccountId: catalog.recorderAccountId,
    scopeSiteId: catalog.scopeSiteId,
  }
  return foldScans(base, journal.filter((scan) => !scan.uploaded))
}

export function presentCatalog(catalog: LocalCatalog): PresentedCatalog {
  const byBssid = new Map(catalog.networks.map((network) => [network.bssid, network]))
  const heard = catalog.heardBssids.flatMap((bssid) => {
    const network = byBssid.get(bssid)
    return network ? [network] : []
  })
  const byAddress = new Map((catalog.devices ?? []).map((device) => [device.address, device]))
  const latest = (catalog.history ?? []).at(-1)
  const heardDevices = (latest?.devices ?? []).flatMap((device) => {
    const record = byAddress.get(device.address)
    return record ? [record] : []
  })
  const scene = inferScene(catalog.history ?? [], catalog.rooms ?? [])
  const range = {
    ...snapshotFrom(heard, catalog.phone, catalog.speedMps, catalog.postalCodes ?? [], heardDevices),
    rooms: scene.rooms,
    movers: scene.movers,
    history: catalog.history ?? [],
  }
  const circle = circleFor(catalog.networks, range)
  return {
    range,
    circle,
    networks: catalog.networks,
    accessPoints: groupAccessPoints(catalog.networks),
    advertisers: groupAdvertisers(catalog.devices ?? []),
    openRows: openRows(catalog.networks),
    count: catalog.networks.length,
  }
}

function heardInCell(
  lat: number,
  lon: number,
  bestLat: number | null,
  bestLon: number | null,
  lastLat: number | null,
  lastLon: number | null,
): boolean {
  const best = bestLat != null && bestLon != null && samePostalCell(lat, lon, bestLat, bestLon)
  const last = lastLat != null && lastLon != null && samePostalCell(lat, lon, lastLat, lastLon)
  return best || last
}

export function stampFixPostalCode(catalog: LocalCatalog, lat: number, lon: number, code: string | null): LocalCatalog {
  if (!cleanPostalCode(code)) return catalog
  return {
    ...catalog,
    postalCodes: addPostalCode(catalog.postalCodes, code),
    networks: catalog.networks.map((network) => (
      heardInCell(lat, lon, network.bestLat, network.bestLon, network.lastLat, network.lastLon)
        ? { ...network, postalCodes: addPostalCode(network.postalCodes, code) }
        : network
    )),
    devices: (catalog.devices ?? []).map((device) => (
      heardInCell(lat, lon, device.bestLat, device.bestLon, device.lastLat, device.lastLon)
        ? { ...device, postalCodes: addPostalCode(device.postalCodes, code) }
        : device
    )),
  }
}
