import { haversineMeters } from './geo.js'
import { eastNorthMeters, STORY_M } from './height.js'

export interface BuildingPoint {
  lat: number
  lon: number
}

export interface BuildingFootprint {
  lat: number
  lon: number
  ring: BuildingPoint[]
  levels: number | null
  heightM: number | null
  widthM: number
  depthM: number
  bearingDeg: number
  address: string | null
}

interface BuildingTags {
  name?: string
  'addr:housenumber'?: string
  'addr:street'?: string
  'building:levels'?: string
  height?: string
}

interface BuildingElement {
  tags?: BuildingTags
  geometry?: BuildingPoint[]
}

export function shellStoryM(building: { heightM: number | null; levels: number | null }, minimum = STORY_M): number {
  if (building.heightM != null && building.levels != null && building.levels > 0) {
    return Math.max(minimum, building.heightM / building.levels)
  }
  return minimum
}

export function ringContains(lat: number, lon: number, ring: BuildingPoint[]): boolean {
  const points = openRing(ring)
  if (points.length < 3) return false
  let inside = false
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index++) {
    const current = points[index]
    const prior = points[previous]
    const crosses = (current.lat > lat) !== (prior.lat > lat)
    if (!crosses || current.lat === prior.lat) continue
    const edgeLon = ((prior.lon - current.lon) * (lat - current.lat)) / (prior.lat - current.lat) + current.lon
    if (lon < edgeLon) inside = !inside
  }
  return inside
}

export function buildingFromOverpass(lat: number, lon: number, body: unknown): BuildingFootprint | null {
  if (!body || typeof body !== 'object') return null
  const elements = (body as { elements?: unknown }).elements
  if (!Array.isArray(elements)) return null
  const found: { building: BuildingFootprint; contains: boolean; distance: number; area: number }[] = []
  for (const element of elements) {
    const building = footprintFrom(element)
    if (!building) continue
    const contains = ringContains(lat, lon, building.ring)
    const distance = haversineMeters(lat, lon, building.lat, building.lon)
    if (!contains && distance > 40) continue
    found.push({ building, contains, distance, area: building.widthM * building.depthM })
  }
  const inside = found.filter((item) => item.contains)
  const pool = inside.length > 0 ? inside : found
  pool.sort((left, right) => inside.length > 0 ? left.area - right.area : left.distance - right.distance)
  return pool[0]?.building ?? null
}

function footprintFrom(value: unknown): BuildingFootprint | null {
  if (!value || typeof value !== 'object') return null
  const element = value as BuildingElement
  const ring = openRing(element.geometry ?? [])
  if (ring.length < 3) return null
  const measured = measureRing(ring)
  if (!measured) return null
  return {
    lat: measured.lat,
    lon: measured.lon,
    ring,
    levels: wholeLevels(element.tags?.['building:levels']),
    heightM: metersOf(element.tags?.height),
    widthM: measured.widthM,
    depthM: measured.depthM,
    bearingDeg: measured.bearingDeg,
    address: addressFrom(element.tags),
  }
}

function measureRing(ring: BuildingPoint[]): { lat: number; lon: number; widthM: number; depthM: number; bearingDeg: number } | null {
  const origin = centroid(ring)
  const points = ring.map((point) => eastNorthMeters(origin.lat, origin.lon, point.lat, point.lon))
  let longest = 0
  let bearing = 0
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index]
    const end = points[(index + 1) % points.length]
    const east = end.east - start.east
    const north = end.north - start.north
    const length = Math.hypot(east, north)
    if (length <= longest) continue
    longest = length
    bearing = (Math.atan2(east, north) * 180) / Math.PI
  }
  if (longest <= 0) return null
  const axis = ((bearing % 180) + 180) % 180
  const radians = (axis * Math.PI) / 180
  const alongEast = Math.sin(radians)
  const alongNorth = Math.cos(radians)
  let minAlong = Infinity
  let maxAlong = -Infinity
  let minPerp = Infinity
  let maxPerp = -Infinity
  for (const point of points) {
    const along = point.east * alongEast + point.north * alongNorth
    const perp = point.east * -alongNorth + point.north * alongEast
    minAlong = Math.min(minAlong, along)
    maxAlong = Math.max(maxAlong, along)
    minPerp = Math.min(minPerp, perp)
    maxPerp = Math.max(maxPerp, perp)
  }
  const alongM = Math.max(0, maxAlong - minAlong)
  const perpM = Math.max(0, maxPerp - minPerp)
  return {
    lat: origin.lat,
    lon: origin.lon,
    widthM: Math.max(alongM, perpM, 2),
    depthM: Math.max(Math.min(alongM, perpM), 2),
    bearingDeg: alongM >= perpM ? axis : (axis + 90) % 180,
  }
}

function centroid(ring: BuildingPoint[]): BuildingPoint {
  const lat = ring.reduce((sum, point) => sum + point.lat, 0) / ring.length
  const lon = ring.reduce((sum, point) => sum + point.lon, 0) / ring.length
  return { lat, lon }
}

function openRing(ring: BuildingPoint[]): BuildingPoint[] {
  const points = ring.filter((point) => Number.isFinite(point?.lat) && Number.isFinite(point?.lon))
  if (points.length < 2) return points
  const first = points[0]
  const last = points[points.length - 1]
  if (first.lat === last.lat && first.lon === last.lon) return points.slice(0, -1)
  return points
}

function addressFrom(tags: BuildingTags | undefined): string | null {
  const number = tags?.['addr:housenumber']?.trim() ?? ''
  const street = tags?.['addr:street']?.trim() ?? ''
  if (number && street) return `${number} ${street}`
  if (street) return street
  const name = tags?.name?.trim() ?? ''
  return name || null
}

function wholeLevels(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  const parsed = Number(String(value).trim())
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) return null
  return parsed
}

function metersOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value !== 'string') return null
  const match = value.trim().match(/^(\d+(?:\.\d+)?)/)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}
