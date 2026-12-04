import { UNNAMED_BLUETOOTH } from './accessPoints.js'
import { haversineMeters } from './geo.js'
import { eastNorthMeters, latLonFromEastNorth } from './height.js'
import { DEFAULT_TX_DBM, PATH_EXPONENT } from './pathloss.js'
import { findRotatingAddresses } from './rotation.js'
import { DEFAULT_SITE_RADIUS_M } from './sites.js'

export const ANCHOR_RADIUS_M = DEFAULT_SITE_RADIUS_M
export const MIN_BASELINE_M = 10
export const MIN_EXPONENT = 1.6
export const MAX_EXPONENT = 4
export const MIN_CALIBRATION_M = 2
export const GPS_SLACK_M = 10
export const RANGE_ERROR_FRACTION = 0.25
export const MAX_RANGE_SAMPLES = 8
export const RANGE_EXPAND = 1.15
export const MAX_SOLVE_RANGE_M = ANCHOR_RADIUS_M * 4

const BSSID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i

export interface RadioFix {
  lat: number
  lon: number
  radiusM: number
}

export interface PlacedAnchor {
  ssid: string
  bssid: string
  lat: number
  lon: number
  deviceLat: number | null
  deviceLon: number | null
  deviceObservedAt: string | null
}

export interface StoredAnchor {
  status: 'unset' | 'skipped' | 'placed'
  ssid: string | null
  bssid: string | null
  lat: number | null
  lon: number | null
  deviceLat: number | null
  deviceLon: number | null
  deviceObservedAt: string | null
  placedAt: string | null
}

export type AnchorDraft =
  | { status: 'skipped' }
  | {
      status: 'placed'
      ssid: string
      bssid: string
      lat: number
      lon: number
      deviceLat?: number
      deviceLon?: number
      deviceObservedAt?: string | null
    }

export interface AnchorPin {
  bssid: string
  lat: number
  lon: number
}

export interface AnchorScan {
  observedAt: string
  lat: number | null
  lon: number | null
  wifi: { bssid: string; rssi: number }[]
  bluetooth: { address: string; name: string | null; rssi: number }[]
}

export interface AnchorSolution {
  exponent: number
  fixes: Record<string, RadioFix>
  distances: Record<string, number>
}

export interface AnchorOverlay {
  anchor: PlacedAnchor | null
  fixes: Record<string, RadioFix>
  distances: Record<string, number>
}

export interface HeardNetwork {
  bssid: string
  ssid: string
  rssi: number
}

export interface ScanOffer {
  lat: number
  lon: number
  observedAt: string
  networks: HeardNetwork[]
}

interface Hearing {
  at: number
  lat: number
  lon: number
  rssi: number
}

interface RangeSample {
  lat: number
  lon: number
  rangeM: number
  east: number
  north: number
}

interface LocalPoint {
  east: number
  north: number
}

export function unsetAnchor(): StoredAnchor {
  return {
    status: 'unset',
    ssid: null,
    bssid: null,
    lat: null,
    lon: null,
    deviceLat: null,
    deviceLon: null,
    deviceObservedAt: null,
    placedAt: null,
  }
}

export function emptyAnchorOverlay(): AnchorOverlay {
  return { anchor: null, fixes: {}, distances: {} }
}

export function placedAnchor(anchor: StoredAnchor): PlacedAnchor | null {
  if (anchor.status !== 'placed' || !anchor.bssid || anchor.lat == null || anchor.lon == null) return null
  const device = coordinatePair(anchor.deviceLat, anchor.deviceLon)
  return {
    ssid: anchor.ssid ?? '',
    bssid: anchor.bssid,
    lat: anchor.lat,
    lon: anchor.lon,
    deviceLat: device?.lat ?? null,
    deviceLon: device?.lon ?? null,
    deviceObservedAt: device && anchor.deviceObservedAt ? anchor.deviceObservedAt : null,
  }
}

export function anchorDraft(value: unknown): AnchorDraft | null {
  if (!value || typeof value !== 'object') return null
  const body = value as {
    status?: unknown
    ssid?: unknown
    bssid?: unknown
    lat?: unknown
    lon?: unknown
    deviceLat?: unknown
    deviceLon?: unknown
    deviceObservedAt?: unknown
  }
  if (body.status === 'skipped') return { status: 'skipped' }
  if (body.status !== 'placed') return null
  if (typeof body.ssid !== 'string') return null
  if (typeof body.bssid !== 'string' || !BSSID.test(body.bssid.trim())) return null
  if (typeof body.lat !== 'number' || typeof body.lon !== 'number') return null
  if (!inRange(body.lat, body.lon)) return null
  const device = deviceDraft(body)
  if (device === false) return null
  return {
    status: 'placed',
    ssid: body.ssid.trim().slice(0, 64),
    bssid: body.bssid.trim().toLowerCase(),
    lat: body.lat,
    lon: body.lon,
    ...device,
  }
}

function inRange(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180
}

function coordinatePair(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !inRange(lat, lon)) return null
  return { lat, lon }
}

function deviceDraft(body: { deviceLat?: unknown; deviceLon?: unknown; deviceObservedAt?: unknown }): { deviceLat: number; deviceLon: number; deviceObservedAt: string | null } | Record<string, never> | false {
  const hasLat = body.deviceLat != null
  const hasLon = body.deviceLon != null
  if (!hasLat && !hasLon) return {}
  const point = coordinatePair(body.deviceLat, body.deviceLon)
  if (!point) return false
  const observed = typeof body.deviceObservedAt === 'string' ? body.deviceObservedAt.trim().slice(0, 40) : ''
  return { deviceLat: point.lat, deviceLon: point.lon, deviceObservedAt: observed || null }
}

function collectHeard(networks: { bssid: string; ssid: string; rssi: number }[]): HeardNetwork[] {
  const found = new Map<string, HeardNetwork>()
  for (const network of networks) {
    const bssid = network.bssid?.trim().toLowerCase() ?? ''
    if (!BSSID.test(bssid) || !Number.isFinite(network.rssi)) continue
    const current = found.get(bssid)
    if (!current || network.rssi > current.rssi) {
      found.set(bssid, { bssid, ssid: (network.ssid ?? '').trim().slice(0, 64), rssi: network.rssi })
    }
  }
  return [...found.values()].sort((a, b) => b.rssi - a.rssi || a.bssid.localeCompare(b.bssid))
}

export function latestHeardNetworks(history: { networks: { bssid: string; ssid: string; rssi: number }[] }[]): HeardNetwork[] {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const networks = collectHeard(history[index]?.networks ?? [])
    if (networks.length > 0) return networks
  }
  return []
}

export function latestScanFix(history: {
  observedAt: string
  lat: number | null
  lon: number | null
}[]): { lat: number; lon: number; observedAt: string } | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const ping = history[index]
    if (ping.lat == null || ping.lon == null || !inRange(ping.lat, ping.lon)) continue
    return { lat: ping.lat, lon: ping.lon, observedAt: ping.observedAt }
  }
  return null
}

export function scanOffer(history: {
  observedAt: string
  lat: number | null
  lon: number | null
  networks: { bssid: string; ssid: string; rssi: number }[]
}[]): ScanOffer | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const ping = history[index]
    if (ping.lat == null || ping.lon == null || !inRange(ping.lat, ping.lon)) continue
    const networks = collectHeard(ping.networks)
    if (networks.length === 0) continue
    return { lat: ping.lat, lon: ping.lon, observedAt: ping.observedAt, networks }
  }
  return null
}

const REDACTED_BSSID = new Set(['00:00:00:00:00:00', '02:00:00:00:00:00'])

export function joinedSsid(value: string | null | undefined): string {
  const trimmed = value?.trim() ?? ''
  if (!trimmed || trimmed === '<unknown ssid>' || trimmed === '0x') return ''
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1).trim()
  return trimmed
}

export function joinedChoice(
  networks: { bssid: string; ssid: string }[],
  joined: { ssid?: string | null; bssid?: string | null } | null,
): string | null {
  if (!joined || networks.length === 0) return null
  const bssid = realBssid(joined.bssid)
  if (bssid) {
    const match = networks.find((network) => network.bssid.toLowerCase() === bssid)
    if (match) return match.bssid
  }
  const name = joinedSsid(joined.ssid)
  if (!name) return null
  const exact = networks.find((network) => network.ssid === name)
  if (exact) return exact.bssid
  const folded = name.toLocaleLowerCase()
  return networks.find((network) => network.ssid.toLocaleLowerCase() === folded)?.bssid ?? null
}

export interface NetworkChoice {
  bssid: string
  ssid: string
  rssi: number | null
}

export interface NetworkDecision {
  selected: NetworkChoice | null
  choices: HeardNetwork[]
  unheardSsid: string | null
  ask: boolean
  ambiguousName: boolean
}

function realBssid(value: string | null | undefined): string | null {
  const bssid = value?.trim().toLowerCase() ?? ''
  if (!BSSID.test(bssid) || REDACTED_BSSID.has(bssid)) return null
  return bssid
}

function sameNetworkName(ssid: string, name: string): boolean {
  return ssid === name || ssid.toLocaleLowerCase() === name.toLocaleLowerCase()
}

export function joinedNetworkDecision(
  networks: HeardNetwork[],
  joined: { ssid?: string | null; bssid?: string | null } | null,
): NetworkDecision {
  const choices = collectHeard(networks)
  const bssid = realBssid(joined?.bssid)
  if (bssid) {
    const heard = choices.find((network) => network.bssid === bssid)
    return {
      selected: { bssid, ssid: joinedSsid(joined?.ssid) || heard?.ssid || '', rssi: heard?.rssi ?? null },
      choices,
      unheardSsid: null,
      ask: false,
      ambiguousName: false,
    }
  }
  const name = joinedSsid(joined?.ssid)
  if (name) {
    const matches = choices.filter((network) => sameNetworkName(network.ssid, name))
    if (matches.length === 1) {
      return { selected: matches[0], choices, unheardSsid: null, ask: false, ambiguousName: false }
    }
    if (matches.length > 1) {
      return { selected: null, choices: matches, unheardSsid: null, ask: true, ambiguousName: true }
    }
    return { selected: null, choices, unheardSsid: name, ask: choices.length > 0, ambiguousName: false }
  }
  if (choices.length === 0) {
    return { selected: null, choices, unheardSsid: null, ask: false, ambiguousName: false }
  }
  return { selected: null, choices, unheardSsid: null, ask: true, ambiguousName: false }
}

export function eligibleWifi(bssid: string, anchorBssid: string): boolean {
  const id = bssid.trim().toLowerCase()
  return BSSID.test(id) && id !== anchorBssid.trim().toLowerCase()
}

export function eligibleBluetooth(name: string | null | undefined, address: string, rotating: ReadonlySet<string>): boolean {
  const trimmed = name?.trim() ?? ''
  const id = address.trim().toLowerCase()
  if (!trimmed || trimmed === UNNAMED_BLUETOOTH || !id) return false
  return !rotating.has(id)
}

export function rawExponent(pin: { lat: number; lon: number }, hearing: { lat: number; lon: number; rssi: number }): number | null {
  if (!Number.isFinite(hearing.rssi) || hearing.rssi >= DEFAULT_TX_DBM) return null
  const distance = haversineMeters(pin.lat, pin.lon, hearing.lat, hearing.lon)
  if (distance < MIN_CALIBRATION_M || distance > ANCHOR_RADIUS_M) return null
  const exponent = (DEFAULT_TX_DBM - hearing.rssi) / (10 * Math.log10(distance))
  if (!Number.isFinite(exponent) || exponent < MIN_EXPONENT || exponent > MAX_EXPONENT) return null
  return exponent
}

export function calibrateExponent(pin: { lat: number; lon: number }, hearings: { lat: number; lon: number; rssi: number }[]): number {
  const values = hearings.flatMap((hearing) => {
    const exponent = rawExponent(pin, hearing)
    return exponent == null ? [] : [exponent]
  }).sort((a, b) => a - b)
  if (values.length === 0) return PATH_EXPONENT
  return values[Math.floor(values.length / 2)]
}

export function calibratedRangeM(rssi: number, exponent: number): number | null {
  if (!Number.isFinite(rssi) || !Number.isFinite(exponent) || exponent <= 0) return null
  if (rssi >= DEFAULT_TX_DBM) return 0.3
  const raw = 10 ** ((DEFAULT_TX_DBM - rssi) / (10 * exponent))
  if (!Number.isFinite(raw) || raw > MAX_SOLVE_RANGE_M) return null
  return Math.max(0.3, raw)
}

export function rotatingBluetoothAddresses(scans: AnchorScan[]): Set<string> {
  const history = scans.map((scan) => ({
    observedAt: scan.observedAt,
    lat: scan.lat,
    lon: scan.lon,
    speedMps: null,
    wifiOn: false,
    bluetoothOn: true,
    cellOn: false,
    networks: [] as { bssid: string; ssid: string; rssi: number }[],
    devices: scan.bluetooth.flatMap((device) => {
      const address = device.address?.trim().toLowerCase() ?? ''
      if (!address || !Number.isFinite(device.rssi)) return []
      return [{
        address,
        addressType: 'random' as const,
        name: device.name,
        rssi: device.rssi,
        txPower: null,
        serviceUuids: [] as string[],
      }]
    }),
    cells: [],
  }))
  return new Set(findRotatingAddresses(history)
    .filter((group) => group.kind === 'bluetooth')
    .flatMap((group) => group.addresses.map((address) => address.toLowerCase())))
}

export function solveRanges(pin: { lat: number; lon: number }, samples: { lat: number; lon: number; rangeM: number }[]): RadioFix | null {
  const near = samples.filter((sample) => (
    Number.isFinite(sample.lat)
    && Number.isFinite(sample.lon)
    && Number.isFinite(sample.rangeM)
    && sample.rangeM > 0
    && haversineMeters(pin.lat, pin.lon, sample.lat, sample.lon) <= ANCHOR_RADIUS_M
  ))
  const spread = spreadSamples(near)
  if (spread.length < 2) return null
  const local = spread.map((sample) => {
    const { east, north } = eastNorthMeters(pin.lat, pin.lon, sample.lat, sample.lon)
    return { ...sample, east, north }
  })
  const point = local.length === 2 ? twoPoint(local[0], local[1]) : manyPoint(local)
  if (!point) return null
  const place = latLonFromEastNorth(pin.lat, pin.lon, point.east, point.north)
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return null
  if (haversineMeters(pin.lat, pin.lon, place.lat, place.lon) > MAX_SOLVE_RANGE_M) return null
  return {
    lat: place.lat,
    lon: place.lon,
    radiusM: uncertainty(point, local),
  }
}

export function solveAnchor(
  pin: AnchorPin,
  scans: AnchorScan[],
  rotating: ReadonlySet<string>,
  device?: { lat: number; lon: number; observedAt: string } | null,
): AnchorSolution {
  const anchorId = pin.bssid.trim().toLowerCase()
  const ordered = [...scans].sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
  const anchorHearings: { lat: number; lon: number; rssi: number }[] = []
  const buckets = new Map<string, { kind: 'wifi' | 'bluetooth'; id: string; hearings: Hearing[] }>()
  for (const scan of ordered) {
    const placed = device && device.observedAt && scan.observedAt === device.observedAt && inRange(device.lat, device.lon)
      ? { lat: device.lat, lon: device.lon }
      : null
    const lat = placed?.lat ?? scan.lat
    const lon = placed?.lon ?? scan.lon
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) continue
    if (haversineMeters(pin.lat, pin.lon, lat, lon) > ANCHOR_RADIUS_M) continue
    const at = Date.parse(scan.observedAt)
    const when = Number.isFinite(at) ? at : 0
    const wifi = loudest(scan.wifi.map((network) => [network.bssid, network.rssi] as const))
    const anchorRssi = wifi.get(anchorId)
    if (anchorRssi != null) anchorHearings.push({ lat, lon, rssi: anchorRssi })
    for (const [bssid, rssi] of wifi) {
      if (!eligibleWifi(bssid, anchorId)) continue
      remember(buckets, 'wifi', bssid, { at: when, lat, lon, rssi })
    }
    const bluetooth = loudest(scan.bluetooth.map((device) => [device.address, device.rssi] as const))
    const names = new Map(scan.bluetooth.map((device) => [device.address.trim().toLowerCase(), device.name]))
    for (const [address, rssi] of bluetooth) {
      if (!eligibleBluetooth(names.get(address), address, rotating)) continue
      remember(buckets, 'bluetooth', address, { at: when, lat, lon, rssi })
    }
  }
  const exponent = calibrateExponent(pin, anchorHearings)
  const fixes: Record<string, RadioFix> = {}
  const distances: Record<string, number> = {}
  for (const [key, bucket] of buckets) {
    const ranged = bucket.hearings.flatMap((hearing) => {
      const rangeM = calibratedRangeM(hearing.rssi, exponent)
      return rangeM == null ? [] : [{ lat: hearing.lat, lon: hearing.lon, rangeM }]
    })
    const latest = ranged.at(-1)
    if (latest) distances[key] = Math.round(latest.rangeM * 10) / 10
    const fix = solveRanges(pin, ranged)
    if (fix) fixes[key] = fix
  }
  return { exponent, fixes, distances }
}

function loudest(pairs: readonly (readonly [string, number])[]): Map<string, number> {
  const values = new Map<string, number>()
  for (const [raw, rssi] of pairs) {
    const id = raw?.trim().toLowerCase() ?? ''
    if (!id || !Number.isFinite(rssi)) continue
    const current = values.get(id)
    if (current == null || rssi > current) values.set(id, rssi)
  }
  return values
}

function remember(
  buckets: Map<string, { kind: 'wifi' | 'bluetooth'; id: string; hearings: Hearing[] }>,
  kind: 'wifi' | 'bluetooth',
  id: string,
  hearing: Hearing,
): void {
  const key = `${kind}:${id}`
  const bucket = buckets.get(key) ?? { kind, id, hearings: [] }
  bucket.hearings.push(hearing)
  buckets.set(key, bucket)
}

function spreadSamples<T extends { lat: number; lon: number }>(samples: T[]): T[] {
  const kept: T[] = []
  for (const sample of samples) {
    const near = kept.some((item) => haversineMeters(item.lat, item.lon, sample.lat, sample.lon) < MIN_BASELINE_M)
    if (!near) kept.push(sample)
  }
  if (kept.length <= MAX_RANGE_SAMPLES) return kept
  const step = (kept.length - 1) / (MAX_RANGE_SAMPLES - 1)
  const picked: T[] = []
  for (let index = 0; index < MAX_RANGE_SAMPLES; index += 1) picked.push(kept[Math.round(index * step)])
  return picked
}

function twoPoint(left: RangeSample, right: RangeSample): LocalPoint | null {
  const exact = intersections(left, right, 1)
  const points = exact.length > 0 ? exact : intersections(left, right, RANGE_EXPAND)
  if (points.length === 0) return null
  return nearerOrigin(points)
}

function manyPoint(samples: RangeSample[]): LocalPoint | null {
  const fit = leastSquares(samples)
  if (fit && residualRms(fit, samples) <= Math.max(...samples.map((sample) => sample.rangeM))) return fit
  let pair: [RangeSample, RangeSample] | null = null
  let span = 0
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 1; j < samples.length; j += 1) {
      const distance = Math.hypot(samples[i].east - samples[j].east, samples[i].north - samples[j].north)
      if (distance > span) {
        span = distance
        pair = [samples[i], samples[j]]
      }
    }
  }
  return pair ? twoPoint(pair[0], pair[1]) : null
}

function intersections(left: RangeSample, right: RangeSample, scale: number): LocalPoint[] {
  const r1 = left.rangeM * scale
  const r2 = right.rangeM * scale
  const dx = right.east - left.east
  const dy = right.north - left.north
  const span = Math.hypot(dx, dy)
  if (span < 0.5) return []
  if (span > r1 + r2 + 0.05 || span < Math.abs(r1 - r2) - 0.05) return []
  const reach = (r1 * r1 - r2 * r2 + span * span) / (2 * span)
  const heightSquared = r1 * r1 - reach * reach
  if (heightSquared < -1) return []
  const height = Math.sqrt(Math.max(0, heightSquared))
  const east = left.east + (reach * dx) / span
  const north = left.north + (reach * dy) / span
  if (height < 0.5) return [{ east, north }]
  const ox = (-dy * height) / span
  const oy = (dx * height) / span
  return [
    { east: east + ox, north: north + oy },
    { east: east - ox, north: north - oy },
  ]
}

function nearerOrigin(points: LocalPoint[]): LocalPoint {
  return points.reduce((best, point) => (
    Math.hypot(point.east, point.north) < Math.hypot(best.east, best.north) ? point : best
  ))
}

function leastSquares(samples: RangeSample[]): LocalPoint | null {
  let east = samples.reduce((sum, sample) => sum + sample.east, 0) / samples.length
  let north = samples.reduce((sum, sample) => sum + sample.north, 0) / samples.length
  for (let iteration = 0; iteration < 12; iteration += 1) {
    let a00 = 0
    let a01 = 0
    let a11 = 0
    let b0 = 0
    let b1 = 0
    for (const sample of samples) {
      const dx = east - sample.east
      const dy = north - sample.north
      const distance = Math.hypot(dx, dy)
      if (distance < 0.05) continue
      const jx = dx / distance
      const jy = dy / distance
      const residual = distance - sample.rangeM
      a00 += jx * jx
      a01 += jx * jy
      a11 += jy * jy
      b0 += jx * residual
      b1 += jy * residual
    }
    const det = a00 * a11 - a01 * a01
    if (Math.abs(det) < 1e-8) return null
    let de = (a11 * b0 - a01 * b1) / det
    let dn = (a00 * b1 - a01 * b0) / det
    const step = Math.hypot(de, dn)
    if (step > 100) {
      de = (de * 100) / step
      dn = (dn * 100) / step
    }
    east -= de
    north -= dn
    if (step < 0.05) break
  }
  if (!Number.isFinite(east) || !Number.isFinite(north)) return null
  return { east, north }
}

function residualRms(point: LocalPoint, samples: RangeSample[]): number {
  const squared = samples.reduce((sum, sample) => {
    const distance = Math.hypot(point.east - sample.east, point.north - sample.north)
    const residual = distance - sample.rangeM
    return sum + residual * residual
  }, 0)
  return Math.sqrt(squared / samples.length)
}

function uncertainty(point: LocalPoint, samples: RangeSample[]): number {
  const rangeError = samples.reduce((sum, sample) => sum + Math.max(3, RANGE_ERROR_FRACTION * sample.rangeM), 0) / samples.length
  const radius = Math.hypot(GPS_SLACK_M, residualRms(point, samples), rangeError)
  return Math.round(Math.min(ANCHOR_RADIUS_M, Math.max(5, radius)) * 10) / 10
}
