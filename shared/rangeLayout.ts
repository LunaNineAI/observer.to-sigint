import { joinedChoice, joinedSsid } from './anchor.js'
import { eastNorthMeters, latLonFromEastNorth } from './height.js'
import { distanceFromRssi } from './pathloss.js'
import { DEFAULT_SITE_RADIUS_M } from './sites.js'

const RING_STEP_PX = 130
const RING_BASE_PX = 110
const ANGLE_GAP = Math.PI / 9
const BSSID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i
const REDACTED_BSSID = new Set(['00:00:00:00:00:00', '02:00:00:00:00:00'])

export const RANGE_OUTER_PX = (5 - 1) * RING_STEP_PX + RING_BASE_PX

export const PHONE_ID = 'phone'

// A joined signal this close draws the device on the placed pin.
export const DEVICE_SNAP_M = 3

export interface RangeAnchor {
  bssid: string
  lat: number
  lon: number
  deviceLat: number | null
  deviceLon: number | null
  deviceObservedAt?: string | null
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

// The placed device pin is where this device sits relative to the access point.
// Later movement is the change in GPS since that pin was saved.
export function activeDevice(
  phone: { lat: number | null; lon: number | null } | null,
  anchor: Pick<RangeAnchor, 'deviceLat' | 'deviceLon' | 'deviceObservedAt'> | null,
  history: { observedAt: string; lat: number | null; lon: number | null }[] = [],
): { lat: number; lon: number } | null {
  const pin = anchor ? pair(anchor.deviceLat, anchor.deviceLon) : null
  const live = pair(phone?.lat, phone?.lon)
  if (!pin) return live
  if (!live) return pin
  const sample = gpsAt(history, anchor?.deviceObservedAt ?? null)
  if (!sample) return pin
  const shift = eastNorthMeters(sample.lat, sample.lon, live.lat, live.lon)
  return latLonFromEastNorth(pin.lat, pin.lon, shift.east, shift.north)
}

// The placed access point is the indoor reference. A strong latest signal sits on
// that pin. A weaker signal keeps the path-loss gap toward the GPS point, and
// never goes past it. Returns null when the signal is missing or too weak to
// correct without a GPS point, so the caller keeps activeDevice.
export function blendedDevice(
  pin: { lat: number; lon: number },
  gps: { lat: number; lon: number } | null,
  rssi: number,
): { lat: number; lon: number } | null {
  if (!Number.isFinite(rssi)) return null
  const range = distanceFromRssi(rssi, null)
  if (range <= DEVICE_SNAP_M) return { lat: pin.lat, lon: pin.lon }
  if (!gps) return null
  const offset = eastNorthMeters(pin.lat, pin.lon, gps.lat, gps.lon)
  const gpsDistance = Math.hypot(offset.east, offset.north)
  if (gpsDistance < 1e-6) return { lat: gps.lat, lon: gps.lon }
  const travel = Math.min(range, gpsDistance)
  const scale = travel / gpsDistance
  return latLonFromEastNorth(pin.lat, pin.lon, offset.east * scale, offset.north * scale)
}

export function joinedRssi(
  networks: { bssid: string; lastRssi: number }[],
  bssid: string | null | undefined,
): number | null {
  const id = bssid?.trim().toLowerCase() ?? ''
  if (!id) return null
  for (const network of networks) {
    if (network.bssid.trim().toLowerCase() !== id) continue
    if (Number.isFinite(network.lastRssi)) return network.lastRssi
  }
  return null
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
  hold?: RangePoint[]
}): RangePoint[] {
  const active = deviceOrigin(input.phone, input.anchor)
  const accessPoint = input.anchor ? pair(input.anchor.lat, input.anchor.lon) : null
  // The access point is the reference. This device is drawn from that pin.
  // With no pin, this device stays at the center and radios are drawn around it.
  const origin = accessPoint ?? active
  const located = origin
    ? input.spots.flatMap((spot) => {
      const place = locationOf(spot, input.anchor, input.fixes)
      if (!place) return []
      const offset = eastNorthMeters(origin.lat, origin.lon, place.lat, place.lon)
      return [{ spot, ...offset, meters: Math.hypot(offset.east, offset.north) }]
    })
    : []
  const deviceOffset = origin && active ? eastNorthMeters(origin.lat, origin.lon, active.lat, active.lon) : null
  const deviceMeters = deviceOffset ? Math.hypot(deviceOffset.east, deviceOffset.north) : 0

  if (!origin || (located.length === 0 && deviceMeters < 1)) {
    const device = { id: PHONE_ID, x: 0, y: 0, located: false }
    const placed = placeUnlocated(input.spots, device, [], input.hold)
    return [device, ...input.spots.map((spot) => placed.get(spot.id)!)]
  }

  const scaleM = Math.max(DEFAULT_SITE_RADIUS_M, deviceMeters, ...located.map((item) => item.meters), 1)
  const placed = new Map<string, RangePoint>()
  const device = pointAt(PHONE_ID, deviceOffset?.east ?? 0, deviceOffset?.north ?? 0, scaleM, true)
  for (const item of located) {
    placed.set(item.spot.id, pointAt(item.spot.id, item.east, item.north, scaleM, true))
  }
  const blocked: number[] = []
  for (const item of placed.values()) {
    if (Math.hypot(item.x - device.x, item.y - device.y) < 1) continue
    blocked.push(Math.atan2(item.y - device.y, item.x - device.x))
  }

  const unlocated = input.spots.filter((spot) => !placed.has(spot.id))
  for (const [id, point] of placeUnlocated(unlocated, device, blocked, input.hold)) {
    placed.set(id, point)
  }

  return [
    device,
    ...input.spots.map((spot) => placed.get(spot.id)!),
    { id: 'bound-north', x: 0, y: -RANGE_OUTER_PX, located: false, bound: true },
    { id: 'bound-east', x: RANGE_OUTER_PX, y: 0, located: false, bound: true },
    { id: 'bound-south', x: 0, y: RANGE_OUTER_PX, located: false, bound: true },
    { id: 'bound-west', x: -RANGE_OUTER_PX, y: 0, located: false, bound: true },
  ]
}

export function rotatePoints<T extends { id: string; x: number; y: number }>(points: T[], angle: number): T[] {
  if (!angle) return points
  const origin = points.find((point) => point.id === PHONE_ID) ?? { x: 0, y: 0 }
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return points.map((point) => {
    if (point.id === PHONE_ID) return point
    const dx = point.x - origin.x
    const dy = point.y - origin.y
    return {
      ...point,
      x: origin.x + dx * cos - dy * sin,
      y: origin.y + dx * sin + dy * cos,
    }
  })
}

function placeUnlocated(
  spots: RangeSpot[],
  device: { x: number; y: number },
  blocked: number[],
  hold: RangePoint[] | undefined,
): Map<string, RangePoint> {
  const placed = new Map<string, RangePoint>()
  const fresh: RangeSpot[] = []
  for (const spot of spots) {
    const angle = heldAngle(spot.id, hold)
    if (angle == null) {
      fresh.push(spot)
      continue
    }
    const kept = nearestOpen(angle, blocked)
    blocked.push(kept)
    const distance = ringDistance(spot.rssi)
    placed.set(spot.id, {
      id: spot.id,
      located: false,
      x: device.x + Math.cos(kept) * distance,
      y: device.y + Math.sin(kept) * distance,
    })
  }
  fresh.forEach((spot, index) => {
    const distance = ringDistance(spot.rssi)
    const start = (index / Math.max(fresh.length, 1)) * Math.PI * 2 - Math.PI / 2
    const angle = nearestOpen(start, blocked)
    blocked.push(angle)
    placed.set(spot.id, {
      id: spot.id,
      located: false,
      x: device.x + Math.cos(angle) * distance,
      y: device.y + Math.sin(angle) * distance,
    })
  })
  return placed
}

function heldAngle(id: string, hold: RangePoint[] | undefined): number | null {
  if (!hold) return null
  const prev = hold.find((point) => point.id === id)
  if (!prev || prev.bound || prev.id === PHONE_ID) return null
  const device = hold.find((point) => point.id === PHONE_ID)
  const dx = prev.x - (device?.x ?? 0)
  const dy = prev.y - (device?.y ?? 0)
  if (Math.hypot(dx, dy) < 1) return null
  return Math.atan2(dy, dx)
}

function pointAt(id: string, east: number, north: number, scaleM: number, located: boolean): RangePoint {
  return {
    id,
    x: (east / scaleM) * RANGE_OUTER_PX,
    y: (-north / scaleM) * RANGE_OUTER_PX,
    located,
  }
}

function gpsAt(
  history: { observedAt: string; lat: number | null; lon: number | null }[],
  observedAt: string | null,
): { lat: number; lon: number } | null {
  if (!observedAt) return null
  const sample = history.find((ping) => ping.observedAt === observedAt)
  return sample ? pair(sample.lat, sample.lon) : null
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
