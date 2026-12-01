import type { RadioFix } from './anchor.js'
import { haversineMeters } from './geo.js'
import { latLonFromEastNorth } from './height.js'
import { distanceFromRssi } from './pathloss.js'
import { STILL_MPS } from './travel.js'
import type { ScenePing } from './types.js'

const SPAN_M = 12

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

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]
  return (sorted[mid - 1] + sorted[mid]) / 2
}

function steady(values: number[]): boolean {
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

// One sitting cannot observe bearing. A stable hash keeps each access point on its own slot.
export function bearingDeg(bssid: string): number {
  let hash = 2166136261
  for (let index = 0; index < bssid.length; index += 1) {
    hash ^= bssid.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 360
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
