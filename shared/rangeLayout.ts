import { joinedChoice, joinedSsid } from './anchor.js'
import { eastNorthMeters } from './height.js'
import { DEFAULT_SITE_RADIUS_M } from './sites.js'

const RING_STEP_PX = 130
const RING_BASE_PX = 110
const ANGLE_GAP = Math.PI / 9
const BSSID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i
const REDACTED_BSSID = new Set(['00:00:00:00:00:00', '02:00:00:00:00:00'])

export const RANGE_OUTER_PX = (5 - 1) * RING_STEP_PX + RING_BASE_PX

export interface RangeAnchor {
  bssid: string
  lat: number
  lon: number
  deviceLat: number | null
  deviceLon: number | null
}

export interface RangeFix {
  lat: number
  lon: number
  radiusM: number
}

export interface RangeSpot {
  id: string
  rssi: number
  kind: 'wifi' | 'bluetooth'
  addresses: string[]
}

export interface RangePoint {
  id: string
  x: number
  y: number
  located: boolean
  bound?: boolean
}

export function deviceOrigin(
  phone: { lat: number | null; lon: number | null } | null,
  anchor: RangeAnchor | null,
): { lat: number; lon: number } | null {
  const live = pair(phone?.lat, phone?.lon)
  if (live) return live
  return anchor ? pair(anchor.deviceLat, anchor.deviceLon) : null
}

export function connectedBssid(
  networks: { bssid: string; ssid: string }[],
  joined: { ssid?: string | null; bssid?: string | null } | null,
  anchorBssid: string | null,
): string | null {
  const live = joinedChoice(networks, joined)
  if (live) return live
  if (reportsJoin(joined)) return null
  const id = anchorBssid?.trim().toLowerCase() ?? ''
  if (!id) return null
  return networks.find((network) => network.bssid.trim().toLowerCase() === id)?.bssid ?? null
}

export function rangeLayout(input: {
  phone: { lat: number | null; lon: number | null } | null
  anchor: RangeAnchor | null
  fixes: Record<string, RangeFix>
  spots: RangeSpot[]
}): RangePoint[] {
  const origin = deviceOrigin(input.phone, input.anchor)
  const located = origin
    ? input.spots.flatMap((spot) => {
      const place = locationOf(spot, input.anchor, input.fixes)
      if (!place) return []
      const offset = eastNorthMeters(origin.lat, origin.lon, place.lat, place.lon)
      return [{ spot, ...offset, meters: Math.hypot(offset.east, offset.north) }]
    })
    : []

  if (!origin || located.length === 0) {
    return input.spots.map((spot, index) => ({
      id: spot.id,
      located: false,
      ...evenPoint(index, input.spots.length, spot.rssi),
    }))
  }

  const scaleM = Math.max(DEFAULT_SITE_RADIUS_M, ...located.map((item) => item.meters))
  const placed = new Map<string, RangePoint>()
  const blocked: number[] = []
  for (const item of located) {
    const x = (item.east / scaleM) * RANGE_OUTER_PX
    const y = (-item.north / scaleM) * RANGE_OUTER_PX
    placed.set(item.spot.id, { id: item.spot.id, x, y, located: true })
    if (item.meters >= 1) blocked.push(Math.atan2(y, x))
  }

  const unlocated = input.spots.filter((spot) => !placed.has(spot.id))
  unlocated.forEach((spot, index) => {
    const distance = ringDistance(spot.rssi)
    const start = (index / Math.max(unlocated.length, 1)) * Math.PI * 2 - Math.PI / 2
    const angle = nearestOpen(start, blocked)
    blocked.push(angle)
    placed.set(spot.id, {
      id: spot.id,
      x: Math.cos(angle) * distance,
      y: Math.sin(angle) * distance,
      located: false,
    })
  })

  return [
    ...input.spots.map((spot) => placed.get(spot.id)!),
    { id: 'bound-north', x: 0, y: -RANGE_OUTER_PX, located: false, bound: true },
    { id: 'bound-east', x: RANGE_OUTER_PX, y: 0, located: false, bound: true },
    { id: 'bound-south', x: 0, y: RANGE_OUTER_PX, located: false, bound: true },
    { id: 'bound-west', x: -RANGE_OUTER_PX, y: 0, located: false, bound: true },
  ]
}

function reportsJoin(joined: { ssid?: string | null; bssid?: string | null } | null): boolean {
  if (!joined) return false
  const bssid = joined.bssid?.trim().toLowerCase() ?? ''
  if (BSSID.test(bssid) && !REDACTED_BSSID.has(bssid)) return true
  return joinedSsid(joined.ssid).length > 0
}

function pair(lat: number | null | undefined, lon: number | null | undefined): { lat: number; lon: number } | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { lat, lon }
}

function locationOf(
  spot: RangeSpot,
  anchor: RangeAnchor | null,
  fixes: Record<string, RangeFix>,
): { lat: number; lon: number } | null {
  if (anchor && spot.kind === 'wifi' && spot.addresses.some((id) => same(id, anchor.bssid))) {
    const pin = pair(anchor.lat, anchor.lon)
    if (pin) return pin
  }
  const prefix = spot.kind === 'wifi' ? 'wifi' : 'bluetooth'
  let best: RangeFix | null = null
  for (const address of spot.addresses) {
    const fix = fixes[`${prefix}:${address.trim().toLowerCase()}`]
    if (!fix || !pair(fix.lat, fix.lon)) continue
    if (!best || fix.radiusM < best.radiusM) best = fix
  }
  return best ? { lat: best.lat, lon: best.lon } : null
}

function same(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

function ringDistance(rssi: number): number {
  const ring = rssi >= -50 ? 4 : rssi >= -60 ? 3 : rssi >= -70 ? 2 : 1
  return (5 - ring) * RING_STEP_PX + RING_BASE_PX
}

function evenPoint(index: number, count: number, rssi: number): { x: number; y: number } {
  const distance = ringDistance(rssi)
  const angle = (index / Math.max(count, 1)) * Math.PI * 2 - Math.PI / 2
  return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance }
}

function nearestOpen(angle: number, blocked: number[]): number {
  if (clear(angle, blocked)) return angle
  const step = Math.PI / 36
  for (let stepIndex = 1; stepIndex <= 36; stepIndex += 1) {
    for (const sign of [1, -1]) {
      const next = angle + sign * stepIndex * step
      if (clear(next, blocked)) return next
    }
  }
  return angle
}

function clear(angle: number, blocked: number[]): boolean {
  return blocked.every((item) => angleBetween(angle, item) >= ANGLE_GAP)
}

function angleBetween(left: number, right: number): number {
  const turn = Math.PI * 2
  const delta = Math.abs(left - right) % turn
  return Math.min(delta, turn - delta)
}
