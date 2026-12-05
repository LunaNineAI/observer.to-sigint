import type { RadioFix } from './anchor.js'
import { sameRouter } from './accessPoints.js'
import { assumeWifi } from './assumedProduct.js'
import { haversineMeters } from './geo.js'
import { eastNorthMeters, latLonFromEastNorth } from './height.js'
import { accessPointRangeM, distanceFromRssi, MAX_RANGE_M } from './pathloss.js'
import { STILL_MPS } from './travel.js'
import type { ScenePing } from './types.js'

export interface DrawnRadio {
  lat: number
  lon: number
  fix: RadioFix | null
  distanceM: number | null
  anchored: boolean
  moving: boolean
}

const SPAN_M = 12
export const PICTURE_GAP_M = 8

function still(speed: number | null): boolean {
  return speed == null || speed <= STILL_MPS
}

function withinSpan(pings: ScenePing[], extra: ScenePing): boolean {
  if (extra.lat == null || extra.lon == null) return true
  for (const ping of pings) {
    if (ping.lat == null || ping.lon == null) continue
    if (haversineMeters(ping.lat, ping.lon, extra.lat, extra.lon) > SPAN_M) return false
  }
  return true
}

export function trailingDwell(pings: ScenePing[]): ScenePing[] {
  const dwell: ScenePing[] = []
  for (let index = pings.length - 1; index >= 0; index -= 1) {
    const ping = pings[index]
    if (!still(ping.speedMps) || !withinSpan(dwell, ping)) break
    dwell.push(ping)
  }
  return dwell.reverse()
}

export const RSSI_HOLD_DB = 6
export const LOCAL_AP_DBM = -67

export function rssiMonotone(values: number[]): boolean {
  if (values.length < 3) return false
  let up = true
  let down = true
  for (let index = 1; index < values.length; index += 1) {
    const delta = values[index] - values[index - 1]
    if (delta <= 0) up = false
    if (delta >= 0) down = false
  }
  return up || down
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}

function steady(values: number[]): boolean {
  return rssiMonotone(values)
}

// One sitting cannot observe bearing. A stable hash keeps each access point on its own slot.
export function bearingDeg(bssid: string): number {
  let hash = 2166136261
  for (let index = 0; index < bssid.length; index += 1) {
    hash ^= bssid.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 360
}

// Place a radio around a corrected observer. The angle comes from the hardware
// address. The distance comes from the latest signal. The stored fix is not touched.
export function accessPointReachM(radio: {
  bssid: string
  ssid?: string
  hidden?: boolean
  vendorOuis?: string[]
  rssi: number
  band?: string | null
}): number | null {
  const assumed = assumeWifi({
    bssid: radio.bssid,
    ssid: radio.ssid ?? '',
    hidden: radio.hidden,
    vendorOuis: radio.vendorOuis,
  })
  if (assumed?.category !== 'Access Point') return null
  return accessPointRangeM(radio.rssi, radio.band)
}

export function signalPlace(
  origin: { lat: number; lon: number },
  id: string,
  rssi: number,
  radiusM?: number | null,
): { lat: number; lon: number; radiusM: number } | null {
  const address = id.trim().toLowerCase()
  if (!address || !Number.isFinite(rssi)) return null
  const radius = radiusM != null && Number.isFinite(radiusM) && radiusM > 0
    ? Math.min(800, Math.max(0.3, radiusM))
    : distanceFromRssi(rssi, null)
  const radians = (bearingDeg(address) * Math.PI) / 180
  const place = latLonFromEastNorth(origin.lat, origin.lon, Math.sin(radians) * radius, Math.cos(radians) * radius)
  return { lat: place.lat, lon: place.lon, radiusM: radius }
}

// Draw a radio around the corrected device. A stored coordinate stays put when
// that device is missing. The result is a picture only.
export function placeAround<T extends DrawnRadio>(
  plot: T | null,
  origin: { lat: number; lon: number } | null,
  id: string,
  rssi: number | null,
  radiusM?: number | null,
): T | DrawnRadio | null {
  if (plot?.anchored || !origin || rssi == null) return plot
  const place = signalPlace(origin, id, rssi, radiusM)
  if (!place) return plot
  const drawn = {
    lat: place.lat,
    lon: place.lon,
    fix: null,
    distanceM: place.radiusM,
    anchored: false,
    moving: plot?.moving ?? false,
  }
  if (!plot) return drawn
  return { ...plot, ...drawn }
}

function insideDrawRadius(
  lat: number | null,
  lon: number | null,
  origin: { lat: number; lon: number } | null,
  radiusM: number,
): boolean {
  if (lat == null || lon == null || !origin) return false
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radiusM)) return false
  return haversineMeters(origin.lat, origin.lon, lat, lon) <= radiusM
}

/** Picture position for In range. A live radio other than the pinned access point sits on the received-power ring. */
export function rangeDrawPoint(input: {
  broadcasting: boolean
  anchored: boolean
  saved: { lat: number; lon: number } | null
  origin: { lat: number; lon: number } | null
  radiusM: number
  id: string
  rssi: number | null
}): { lat: number; lon: number } | null {
  if (!input.broadcasting) {
    if (!insideDrawRadius(input.saved?.lat ?? null, input.saved?.lon ?? null, input.origin, input.radiusM)) return null
    return input.saved
  }
  if (input.anchored) return input.saved
  const plot = input.saved
    ? { lat: input.saved.lat, lon: input.saved.lon, fix: null, distanceM: null, anchored: false, moving: false }
    : null
  const drawn = placeAround(plot, input.origin, input.id, input.rssi)
  if (!drawn) return null
  return { lat: drawn.lat, lon: drawn.lon }
}

/** A named place wins over the range ring. An anchored radio stays on its pin. */
export function drawPicture<T extends DrawnRadio>(input: {
  plot: T | null
  origin: { lat: number; lon: number } | null
  id: string
  rssi: number | null
  reachM: number | null
  pin: { lat: number; lon: number } | null
}): T | DrawnRadio | null {
  const drawn = placeAround(input.plot, input.origin, input.id, input.rssi, input.reachM)
  if (!drawn || drawn.anchored || !input.pin) return drawn
  return { ...drawn, lat: input.pin.lat, lon: input.pin.lon, distanceM: input.reachM ?? drawn.distanceM }
}

function clampDisk(east: number, north: number, maxM: number): { east: number; north: number } {
  const distance = Math.hypot(east, north)
  if (distance <= maxM || distance < 1e-6) return { east, north }
  const scale = maxM / distance
  return { east: east * scale, north: north * scale }
}

/** Push room-scale picture dots apart without leaving the 30 m disk. */
export function separatePicture<T extends { id: string; lat: number; lon: number }>(
  spots: readonly T[],
  origin: { lat: number; lon: number } | null,
  active: ReadonlySet<string>,
): T[] {
  if (!origin || active.size < 2) return [...spots]
  const local = spots.map((spot) => {
    const offset = eastNorthMeters(origin.lat, origin.lon, spot.lat, spot.lon)
    return { spot, east: offset.east, north: offset.north }
  })
  const indexById = new Map(local.map((item, index) => [item.spot.id, index]))
  const ids = [...active].filter((id) => indexById.has(id)).sort()
  for (let pass = 0; pass < 12; pass += 1) {
    let moved = false
    for (let leftIndex = 0; leftIndex < ids.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < ids.length; rightIndex += 1) {
        const left = local[indexById.get(ids[leftIndex]) ?? -1]
        const right = local[indexById.get(ids[rightIndex]) ?? -1]
        if (!left || !right) continue
        let dx = right.east - left.east
        let dy = right.north - left.north
        let distance = Math.hypot(dx, dy)
        if (distance >= PICTURE_GAP_M) continue
        if (distance < 1e-3) {
          const radians = (bearingDeg(right.spot.id) * Math.PI) / 180
          dx = Math.sin(radians)
          dy = Math.cos(radians)
          distance = 1
        }
        const push = (PICTURE_GAP_M - Math.min(distance, PICTURE_GAP_M)) / 2
        const scale = push / distance
        left.east -= dx * scale
        left.north -= dy * scale
        right.east += dx * scale
        right.north += dy * scale
        const leftDisk = clampDisk(left.east, left.north, MAX_RANGE_M)
        const rightDisk = clampDisk(right.east, right.north, MAX_RANGE_M)
        left.east = leftDisk.east
        left.north = leftDisk.north
        right.east = rightDisk.east
        right.north = rightDisk.north
        moved = true
      }
    }
    if (!moved) break
  }
  return local.map((item) => {
    if (!active.has(item.spot.id)) return item.spot
    const place = latLonFromEastNorth(origin.lat, origin.lon, item.east, item.north)
    return { ...item.spot, lat: place.lat, lon: place.lon }
  })
}

interface Hearing {
  lat: number | null
  lon: number | null
  rssi: number
}

function hearingsFrom(dwell: ScenePing[]): Map<string, Hearing[]> {
  const hearings = new Map<string, Hearing[]>()
  for (const ping of dwell) {
    for (const network of ping.networks) {
      const id = network.bssid.trim().toLowerCase()
      if (!id) continue
      const list = hearings.get(id) ?? []
      list.push({ lat: ping.lat, lon: ping.lon, rssi: network.rssi })
      hearings.set(id, list)
    }
  }
  return hearings
}

function fixFrom(id: string, hearings: Hearing[]): RadioFix | null {
  if (hearings.length < 3 || steady(hearings.map((hearing) => hearing.rssi))) return null
  const located = hearings.filter((hearing) => hearing.lat != null && hearing.lon != null)
  if (located.length < 3) return null
  const first = located.slice(0, 3)
  const lat = median(first.map((hearing) => hearing.lat ?? 0))
  const lon = median(first.map((hearing) => hearing.lon ?? 0))
  const range = distanceFromRssi(median(first.map((hearing) => hearing.rssi)), null)
  const radians = (bearingDeg(id) * Math.PI) / 180
  const place = latLonFromEastNorth(lat, lon, Math.sin(radians) * range, Math.cos(radians) * range)
  return { lat: place.lat, lon: place.lon, radiusM: range }
}

export function heldRssi(latest: number, dwellMedian: number | null): number {
  if (dwellMedian == null || !Number.isFinite(dwellMedian)) return latest
  if (latest > dwellMedian + RSSI_HOLD_DB) return latest
  return Math.round(dwellMedian / RSSI_HOLD_DB) * RSSI_HOLD_DB
}

export function dwellRssi(pings: ScenePing[], bssids: readonly string[]): number | null {
  const wanted = new Set(bssids.map((id) => id.trim().toLowerCase()).filter(Boolean))
  if (wanted.size === 0) return null
  const values = trailingDwell(pings).flatMap((ping) => (
    ping.networks.filter((network) => wanted.has(network.bssid.trim().toLowerCase())).map((network) => network.rssi)
  ))
  if (values.length === 0) return null
  return median(values)
}

export interface StillAccessPoint {
  bssid: string
  label: string
  bssids: string[]
  mean: number
  heard: { ping: ScenePing; rssi: number }[]
}

function clusterRadios(ids: string[]): string[][] {
  const parent = ids.map((_, index) => index)
  const find = (start: number): number => {
    let index = start
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]]
      index = parent[index]
    }
    return index
  }
  for (let left = 0; left < ids.length; left += 1) {
    for (let right = left + 1; right < ids.length; right += 1) {
      if (!sameRouter(ids[left], ids[right])) continue
      const a = find(left)
      const b = find(right)
      if (a !== b) parent[a] = b
    }
  }
  const groups = new Map<number, string[]>()
  ids.forEach((id, index) => {
    const root = find(index)
    const list = groups.get(root) ?? []
    list.push(id)
    groups.set(root, list)
  })
  return [...groups.values()]
}

// A still, local access point is a room fixture. Sibling BSSIDs are one radio, so a channel hop does not look like it left.
export function stillAccessPoints(pings: ScenePing[]): StillAccessPoint[] {
  const dwell = trailingDwell(pings)
  const ids = [...new Set(dwell.flatMap((ping) => (
    ping.networks.map((network) => network.bssid.trim().toLowerCase()).filter(Boolean)
  )))]
  const points: StillAccessPoint[] = []
  for (const cluster of clusterRadios(ids)) {
    const wanted = new Set(cluster)
    const perBssid = new Map<string, { ssid: string; rssi: number[] }>()
    const heard: { ping: ScenePing; rssi: number }[] = []
    for (const ping of dwell) {
      let best: { bssid: string; rssi: number } | null = null
      for (const network of ping.networks) {
        const bssid = network.bssid.trim().toLowerCase()
        if (!wanted.has(bssid)) continue
        const stat = perBssid.get(bssid) ?? { ssid: network.ssid, rssi: [] }
        if (network.ssid) stat.ssid = network.ssid
        stat.rssi.push(network.rssi)
        perBssid.set(bssid, stat)
        if (!best || network.rssi > best.rssi) best = { bssid, rssi: network.rssi }
      }
      if (best) heard.push({ ping, rssi: best.rssi })
    }
    if (heard.length < 3 || rssiMonotone(heard.map((item) => item.rssi))) continue
    const mean = heard.reduce((sum, item) => sum + item.rssi, 0) / heard.length
    if (mean < LOCAL_AP_DBM) continue
    const lead = [...perBssid.entries()].sort((left, right) => {
      const leftMean = left[1].rssi.reduce((sum, value) => sum + value, 0) / left[1].rssi.length
      const rightMean = right[1].rssi.reduce((sum, value) => sum + value, 0) / right[1].rssi.length
      return rightMean - leftMean || left[0].localeCompare(right[0])
    })[0]
    if (!lead) continue
    points.push({
      bssid: lead[0],
      label: lead[1].ssid || lead[0],
      bssids: [...perBssid.keys()].sort(),
      mean,
      heard,
    })
  }
  return points.sort((left, right) => right.mean - left.mean || left.bssid.localeCompare(right.bssid))
}

export function stationaryFixes(pings: ScenePing[]): Record<string, RadioFix> {
  const fixes: Record<string, RadioFix> = {}
  for (const [id, hearings] of hearingsFrom(trailingDwell(pings))) {
    const fix = fixFrom(id, hearings)
    if (fix) fixes[`wifi:${id}`] = fix
  }
  return fixes
}

export function mergeStationaryFixes(existing: Record<string, RadioFix>, pings: ScenePing[]): Record<string, RadioFix> {
  const merged = { ...existing }
  for (const [key, fix] of Object.entries(stationaryFixes(pings))) {
    if (merged[key]) continue
    merged[key] = fix
  }
  return merged
}
