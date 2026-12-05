import { groupAccessPoints, groupAdvertisers } from './accessPoints.js'
import { haversineMeters } from './geo.js'
import { inferScene } from './scene.js'
import type { SignalKind } from './sources.js'
import { stillAccessPoints } from './stationary.js'
import type { DeviceRecord, Mobility, MotionTrack, NetworkRecord, ScenePing, SecurityLabel } from './types.js'

export const MOBILITY_SEPARATION_M = 250
export const MOBILITY_LOUD_DB = 8
export const MOBILITY_PEAK_DBM = -60
export const MOBILITY_TIGHT_M = 30

export type MotionFilter = 'static' | 'moving'

interface PlacePoint {
  lat: number | null
  lon: number | null
  rssi: number
}

export interface SceneLabels {
  stillBssids: Set<string>
  movingWifi: Set<string>
  movingBle: Set<string>
  fixedBle: Set<string>
  carriedBle: Set<string>
}

export function showsMobility(mobility: Mobility, selected: ReadonlySet<MotionFilter>): boolean {
  if (mobility === 'unknown') return selected.size > 0
  return selected.has(mobility)
}

export function radioVisible(input: {
  mobility: Mobility
  broadcasting: boolean
  motion: ReadonlySet<MotionFilter>
  showQuiet: boolean
}): boolean {
  if (!showsMobility(input.mobility, input.motion)) return false
  if (input.showQuiet) return !input.broadcasting
  return input.broadcasting
}

export type FilterLayer = 'wifi' | 'bluetooth' | 'cell'

export function layerVisible(input: {
  layer: FilterLayer
  security?: SecurityLabel | null
  mobility: Mobility
  broadcasting: boolean
  kinds: ReadonlySet<SignalKind>
  motion: ReadonlySet<MotionFilter>
  showQuiet: boolean
  hidden: ReadonlySet<SecurityLabel>
}): boolean {
  if (!input.kinds.has(input.layer)) return false
  if (input.layer === 'cell') return true
  if (!radioVisible(input)) return false
  if (input.layer === 'wifi' && input.security != null && input.hidden.has(input.security)) return false
  return true
}

export function roomLayerVisible(input: {
  originKind: SignalKind
  security?: SecurityLabel | null
  kinds: ReadonlySet<SignalKind>
  hidden: ReadonlySet<SecurityLabel>
}): boolean {
  if (!input.kinds.has(input.originKind)) return false
  if (input.originKind === 'wifi' && input.security != null && input.hidden.has(input.security)) return false
  return true
}

export function cellInRange(
  cell: {
    siteLat: number | null
    siteLon: number | null
    bestLat: number | null
    bestLon: number | null
    lastLat: number | null
    lastLon: number | null
  },
  phone: { lat: number | null; lon: number | null } | null,
  radiusM: number,
): { lat: number; lon: number } | null {
  if (cell.siteLat != null && cell.siteLon != null && insideRadius(cell.siteLat, cell.siteLon, phone, radiusM)) {
    return { lat: cell.siteLat, lon: cell.siteLon }
  }
  const lat = cell.bestLat ?? cell.lastLat
  const lon = cell.bestLon ?? cell.lastLon
  if (lat != null && lon != null && insideRadius(lat, lon, phone, radiusM)) return { lat, lon }
  return null
}

export function isBroadcasting(ids: readonly string[], heard: ReadonlySet<string> | null): boolean {
  if (heard == null) return true
  return ids.some((id) => heard.has(id.toLowerCase()))
}

interface SweepPing {
  networks?: readonly { bssid: string }[]
  devices?: readonly { address: string }[]
}

function heardIds(values: readonly string[]): Set<string> {
  const ids = new Set<string>()
  for (const value of values) {
    const id = value.trim().toLowerCase()
    if (id) ids.add(id)
  }
  return ids
}

/** Latest sweep, unioned with ids already on the range snapshot. No sweep yet means nothing is quiet. */
export function sweepHeard(
  history: readonly SweepPing[],
  extraWifi: readonly string[],
  extraBluetooth: readonly string[],
): { wifi: ReadonlySet<string> | null; bluetooth: ReadonlySet<string> | null } {
  const latest = history.at(-1)
  if (!latest) return { wifi: null, bluetooth: null }
  return {
    wifi: heardIds([...(latest.networks ?? []).map((network) => network.bssid), ...extraWifi]),
    bluetooth: heardIds([...(latest.devices ?? []).map((device) => device.address), ...extraBluetooth]),
  }
}

export function insideRadius(
  lat: number | null,
  lon: number | null,
  phone: { lat: number | null; lon: number | null } | null,
  radiusM: number,
): boolean {
  if (lat == null || lon == null || phone?.lat == null || phone.lon == null) return false
  return haversineMeters(phone.lat, phone.lon, lat, lon) <= radiusM
}

export function lastPlace<T extends { lastSeen: string; lastLat: number | null; lastLon: number | null }>(
  items: readonly T[],
): { lat: number; lon: number } | null {
  const ordered = [...items].sort((left, right) => right.lastSeen.localeCompare(left.lastSeen))
  for (const item of ordered) {
    if (item.lastLat != null && item.lastLon != null) return { lat: item.lastLat, lon: item.lastLon }
  }
  return null
}

export function staticPlace<T extends { bestLat: number | null; bestLon: number | null; lastSeen: string; lastLat: number | null; lastLon: number | null }>(
  items: readonly T[],
): { lat: number; lon: number } | null {
  for (const item of items) {
    if (item.bestLat != null && item.bestLon != null) return { lat: item.bestLat, lon: item.bestLon }
  }
  return lastPlace(items)
}

function located(points: readonly PlacePoint[]): { lat: number; lon: number; rssi: number }[] {
  return points.flatMap((point) => (
    point.lat != null && point.lon != null ? [{ lat: point.lat, lon: point.lon, rssi: point.rssi }] : []
  ))
}

function spanMeters(points: readonly { lat: number; lon: number }[]): number {
  let span = 0
  for (let left = 0; left < points.length; left += 1) {
    for (let right = left + 1; right < points.length; right += 1) {
      span = Math.max(span, haversineMeters(points[left].lat, points[left].lon, points[right].lat, points[right].lon))
    }
  }
  return span
}

export function similarPath(points: readonly PlacePoint[]): boolean {
  const loudest = located(points)
  if (loudest.length < 2) return false
  const peak = Math.max(...loudest.map((point) => point.rssi))
  if (peak < MOBILITY_PEAK_DBM) return false
  const loud = loudest.filter((point) => point.rssi >= peak - MOBILITY_LOUD_DB)
  return loud.length >= 2 && spanMeters(loud) >= MOBILITY_SEPARATION_M
}

export function tightCluster(points: readonly PlacePoint[]): boolean {
  const places = located(points)
  return places.length >= 2 && spanMeters(places) <= MOBILITY_TIGHT_M
}

export function notedMobility(
  previous: Mobility | null | undefined,
  points: readonly PlacePoint[],
  options: { staticWhenLocated: boolean; firmStatic?: boolean },
): Mobility {
  if (similarPath(points)) return 'moving'
  if (options.firmStatic) return 'static'
  if (previous === 'static') return 'static'
  if (options.staticWhenLocated && points.some((point) => point.lat != null && point.lon != null)) return 'static'
  return 'unknown'
}

function trackAddress(id: string): { kind: 'wifi' | 'ble'; address: string } | null {
  if (id === 'phone' || id.startsWith('shadow:')) return null
  if (id.startsWith('track:')) return null
  const at = id.lastIndexOf('@')
  const head = at >= 0 ? id.slice(0, at) : id
  if (head.startsWith('wifi:')) return { kind: 'wifi', address: head.slice(5).toLowerCase() }
  if (head.startsWith('bluetooth:')) return { kind: 'ble', address: head.slice('bluetooth:'.length).toLowerCase() }
  if (head.startsWith('ble:')) return { kind: 'ble', address: head.slice(4).toLowerCase() }
  return null
}

function pairedTrack(id: string): { wifi: string; ble: string } | null {
  if (!id.startsWith('track:')) return null
  const body = id.slice('track:'.length)
  const at = body.lastIndexOf('@')
  const pair = (at >= 0 ? body.slice(0, at) : body).split('+')
  if (!pair[0] || !pair[1]) return null
  return { wifi: pair[0].toLowerCase(), ble: pair[1].toLowerCase() }
}

function rememberMover(labels: SceneLabels, mover: MotionTrack) {
  const pair = pairedTrack(mover.id)
  if (pair) {
    labels.movingWifi.add(pair.wifi)
    labels.movingBle.add(pair.ble)
    return
  }
  const address = trackAddress(mover.id)
  if (!address) return
  if (address.kind === 'wifi') labels.movingWifi.add(address.address)
  else labels.movingBle.add(address.address)
}

export function sceneLabels(pings: ScenePing[]): SceneLabels {
  const labels: SceneLabels = {
    stillBssids: new Set<string>(),
    movingWifi: new Set<string>(),
    movingBle: new Set<string>(),
    fixedBle: new Set<string>(),
    carriedBle: new Set<string>(),
  }
  for (const point of stillAccessPoints(pings)) {
    for (const id of point.bssids) labels.stillBssids.add(id.toLowerCase())
  }
  const scene = inferScene(pings)
  for (const mover of scene.movers) rememberMover(labels, mover)
  for (const room of scene.rooms) {
    for (const member of room.members) {
      const id = member.id.toLowerCase()
      if (member.kind === 'fixed') labels.fixedBle.add(id)
      if (member.kind === 'carried') labels.carriedBle.add(id)
    }
  }
  return labels
}

function storedMobility<T extends { mobility?: Mobility; lastSeen: string }>(items: readonly T[]): Mobility | null {
  const lead = [...items].sort((left, right) => right.lastSeen.localeCompare(left.lastSeen))[0]
  if (lead?.mobility === 'moving' || lead?.mobility === 'static') return lead.mobility
  return null
}

export function accessPointMobility(
  networks: readonly NetworkRecord[],
  labels: SceneLabels,
  anchored = false,
): Mobility {
  if (anchored) return 'static'
  const ids = networks.map((network) => network.bssid.toLowerCase())
  if (ids.some((id) => labels.movingWifi.has(id))) return 'moving'
  if (ids.some((id) => labels.stillBssids.has(id))) return 'static'
  const stored = storedMobility(networks)
  if (stored) return stored
  if (networks.some((network) => similarPath([
    { lat: network.bestLat, lon: network.bestLon, rssi: network.bestRssi },
    { lat: network.lastLat, lon: network.lastLon, rssi: network.lastRssi },
  ]))) return 'moving'
  if (networks.some((network) => network.bestLat != null && network.bestLon != null)) return 'static'
  return 'unknown'
}

function devicePoints(device: DeviceRecord): PlacePoint[] {
  return device.observations.map((observation) => ({
    lat: observation.lat,
    lon: observation.lon,
    rssi: observation.rssi,
  }))
}

export function advertiserMobility(devices: readonly DeviceRecord[], labels: SceneLabels): Mobility {
  const ids = devices.map((device) => device.address.toLowerCase())
  if (ids.some((id) => labels.carriedBle.has(id) || labels.movingBle.has(id))) return 'moving'
  if (ids.some((id) => labels.fixedBle.has(id))) return 'static'
  const stored = storedMobility(devices)
  if (stored) return stored
  if (devices.some((device) => device.addressType === 'random' && similarPath(devicePoints(device)))) return 'moving'
  if (devices.some((device) => similarPath([
    { lat: device.bestLat, lon: device.bestLon, rssi: device.bestRssi },
    { lat: device.lastLat, lon: device.lastLon, rssi: device.lastRssi },
  ]))) return 'moving'
  if (devices.some((device) => device.addressType === 'public' && tightCluster(devicePoints(device)))) return 'static'
  if (devices.some((device) => device.addressType === 'public' && device.bestLat != null && device.bestLon != null)) return 'static'
  return 'unknown'
}

function withMobility<T extends { mobility?: Mobility }>(record: T, mobility: Mobility): T {
  if ((record.mobility ?? 'unknown') === mobility) return record
  return { ...record, mobility }
}

export function stampMobility<N extends NetworkRecord, D extends DeviceRecord>(
  networks: N[],
  devices: D[],
  pings: ScenePing[],
): { networks: N[]; devices: D[] } {
  const labels = sceneLabels(pings)
  const wifi = new Map<string, Mobility>()
  for (const ap of groupAccessPoints(networks)) {
    const mobility = accessPointMobility(ap.networks, labels)
    for (const network of ap.networks) wifi.set(network.bssid.toLowerCase(), mobility)
  }
  const ble = new Map<string, Mobility>()
  for (const group of groupAdvertisers(devices)) {
    const mobility = advertiserMobility(group.devices, labels)
    for (const device of group.devices) ble.set(device.address.toLowerCase(), mobility)
  }
  return {
    networks: networks.map((network) => withMobility(network, wifi.get(network.bssid.toLowerCase()) ?? 'unknown')),
    devices: devices.map((device) => withMobility(device, ble.get(device.address.toLowerCase()) ?? 'unknown')),
  }
}
