import { zipCode } from '../../shared/places.js'
import { cleanPostalCode } from '../../shared/postal.js'
import { buildingFromOverpass, type BuildingFootprint } from '../../shared/building.js'
import { publicPhone, publicPlaceCategory, publicPlaceName, publicStreet } from '../../shared/nearbyBusiness.js'
import { haversineMeters } from './geo.js'

export interface PlaceLookup {
  address: string
  crossStreets: string[]
  elevationM: number | null
  postalCode: string | null
  country: string | null
  region: string | null
  locality: string | null
}

const USER_AGENT = 'Observer.to/0.1 (local observer)'

interface NominatimResponse {
  display_name?: string
  address?: {
    house_number?: string
    road?: string
    city?: string
    town?: string
    village?: string
    hamlet?: string
    state?: string
    postcode?: string
    country_code?: string
  }
}

export interface PlaceParts {
  postalCode: string | null
  city: string | null
  state: string | null
  countryCode: string | null
}

export function placePartsFrom(body: unknown): PlaceParts {
  const empty = { postalCode: null, city: null, state: null, countryCode: null }
  if (!body || typeof body !== 'object') return empty
  const address = (body as NominatimResponse).address
  if (!address) return { ...empty, postalCode: postalCodeFrom(body) }
  const city = address.city || address.town || address.village || address.hamlet || null
  const country = typeof address.country_code === 'string' ? address.country_code.trim().toUpperCase() : null
  return {
    postalCode: postalCodeFrom(body),
    city: city?.trim() || null,
    state: address.state?.trim() || null,
    countryCode: country || null,
  }
}

export function elevationFrom(body: unknown): number | null {
  if (!body || typeof body !== 'object') return null
  const listed = (body as { elevation?: unknown }).elevation
  const value = Array.isArray(listed) ? listed[0] : null
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.round(value * 10) / 10
}

export function postalCodeFrom(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const address = (body as { address?: { postcode?: unknown } }).address
  if (!address || typeof address !== 'object') return null
  return cleanPostalCode(address.postcode)
}

interface OverpassElement {
  tags?: { name?: string; [key: string]: string | undefined }
  center?: { lat: number; lon: number }
  geometry?: { lat: number; lon: number }[]
}

export async function lookupPlace(lat: number, lon: number): Promise<PlaceLookup> {
  const [located, crossStreets, elevationM] = await Promise.all([
    reverseAddress(lat, lon),
    nearestRoads(lat, lon).catch(() => [] as string[]),
    groundElevation(lat, lon),
  ])
  return {
    address: located.address,
    crossStreets,
    elevationM,
    postalCode: located.postalCode,
    country: located.country,
    region: located.region,
    locality: located.locality,
  }
}

export async function lookupBuilding(lat: number, lon: number): Promise<BuildingFootprint | null> {
  const query = `[out:json][timeout:8];way(around:40,${lat},${lon})["building"];out geom;`
  try {
    const settled = await Promise.allSettled(OVERPASS_ENDPOINTS.map((endpoint) => overpass(endpoint, query)))
    const valid = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
    for (const body of valid) {
      const building = buildingFromOverpass(lat, lon, body)
      if (building) return building
    }
    return null
  } catch {
    return null
  }
}

export async function lookupPostalCode(lat: number, lon: number): Promise<{ code: string | null; lookedUp: boolean }> {
  try {
    const body = await fetchNominatim(lat, lon)
    return { code: postalCodeFrom(body), lookedUp: true }
  } catch {
    return { code: null, lookedUp: false }
  }
}

export async function lookupPlaceParts(lat: number, lon: number): Promise<PlaceParts | null> {
  const body = await fetchNominatim(lat, lon)
  return placePartsFrom(body)
}

export interface SitePlaceParts extends PlaceParts {
  areaPostalCode: string | null
}

export function postalAreaQuery(lat: number, lon: number): string {
  const point = coordinatePair(lat, lon)
  if (!point) throw new Error('postal area lookup needs a coordinate')
  return `[out:json][timeout:8];is_in(${point})->.a;relation(pivot.a)["boundary"="postal_code"];out tags;`
}

export function postalAreaCode(body: unknown): string | null {
  const elements = body && typeof body === 'object' && Array.isArray((body as { elements?: unknown }).elements)
    ? (body as { elements: unknown[] }).elements
    : []
  const zips = new Set<string>()
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    const tags = (element as { tags?: unknown }).tags
    if (!tags || typeof tags !== 'object') continue
    const record = tags as Record<string, unknown>
    if (record.boundary !== 'postal_code') continue
    const code = oneZip(record.postal_code ?? record['addr:postcode'])
    if (code) zips.add(code)
  }
  if (zips.size !== 1) return null
  return [...zips][0] ?? null
}

export async function lookupSitePlace(lat: number, lon: number): Promise<SitePlaceParts | null> {
  const body = await fetchNominatim(lat, lon)
  const parts = placePartsFrom(body)
  return { ...parts, areaPostalCode: await lookupPostalArea(lat, lon) }
}

function oneZip(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const zips = new Set(value.split(/[;,\s]+/).flatMap((part) => {
    const code = zipCode(part)
    return code ? [code] : []
  }))
  if (zips.size !== 1) return null
  return [...zips][0] ?? null
}

function coordinatePair(lat: number, lon: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const pair = `${trimCoord(lat)},${trimCoord(lon)}`
  return /^-?\d+\.\d{6},-?\d+\.\d{6}$/.test(pair) ? pair : null
}

async function lookupPostalArea(lat: number, lon: number): Promise<string | null> {
  let query: string
  try {
    query = postalAreaQuery(lat, lon)
  } catch {
    return null
  }
  try {
    const settled = await Promise.allSettled(OVERPASS_ENDPOINTS.map((endpoint) => overpass(endpoint, query)))
    const valid = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
    const codes = new Set(valid.flatMap((body) => {
      const code = postalAreaCode(body)
      return code ? [code] : []
    }))
    if (codes.size !== 1) return null
    return [...codes][0] ?? null
  } catch {
    return null
  }
}

async function groundElevation(lat: number, lon: number): Promise<number | null> {
  try {
    const url = new URL('https://api.open-meteo.com/v1/elevation')
    url.searchParams.set('latitude', String(lat))
    url.searchParams.set('longitude', String(lon))
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    return elevationFrom(await response.json())
  } catch {
    return null
  }
}

async function reverseAddress(lat: number, lon: number): Promise<{ address: string; postalCode: string | null; country: string | null; region: string | null; locality: string | null }> {
  const body = await fetchNominatim(lat, lon)
  const located = placePartsFrom(body)
  const city = body.address?.city || body.address?.town || body.address?.village || body.address?.hamlet
  const parts = [body.address?.house_number, body.address?.road, city].filter(Boolean)
  const address = parts.length > 0 ? parts.join(' ') : body.display_name
  if (!address) throw new Error('address lookup returned no place')
  return {
    address,
    postalCode: located.postalCode,
    country: located.countryCode,
    region: located.state,
    locality: located.city,
  }
}

async function fetchNominatim(lat: number, lon: number): Promise<NominatimResponse> {
  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('lat', String(lat))
  url.searchParams.set('lon', String(lon))
  url.searchParams.set('addressdetails', '1')
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw new Error(`address lookup failed (${response.status})`)
  return (await response.json()) as NominatimResponse
}

const OVERPASS_ENDPOINTS = [
  'https://overpass.openstreetmap.fr/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

export const PLACE_RADIUS_M = 800
const PLACE_LIMIT = 80

export interface NearbyPlace {
  name: string
  category: string | null
  lat: number | null
  lon: number | null
  street: string | null
  phone: string | null
}

export function nearbyPlaceQuery(lat: number, lon: number, radiusM: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new Error('nearby place lookup needs a coordinate')
  }
  const radius = Math.max(20, Math.min(PLACE_RADIUS_M, Math.round(radiusM)))
  const point = `${radius},${trimCoord(lat)},${trimCoord(lon)}`
  const amenity = '["name"]["amenity"~"^(cafe|restaurant|bar|fast_food|bank|pharmacy|fuel|clinic|dentist)$"]'
  return `[out:json][timeout:8];(node(around:${point})["name"]["shop"];node(around:${point})${amenity};node(around:${point})["name"]["office"];way(around:${point})["name"]["shop"];way(around:${point})${amenity};way(around:${point})["name"]["office"];);out center;`
}

function trimCoord(value: number): string {
  return (Math.round(value * 1e6) / 1e6).toFixed(6)
}

function tagText(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''
}

function streetFromTags(tags: Record<string, unknown>): string | null {
  const house = tagText(tags['addr:housenumber'])
  const street = tagText(tags['addr:street'])
  const unit = tagText(tags['addr:unit'])
  const city = tagText(tags['addr:city'])
  const region = tagText(tags['addr:state'])
  const postal = tagText(tags['addr:postcode'])
  const number = [house, street].filter(Boolean).join(' ')
  const withUnit = unit && number ? `${number} ${unit}` : number
  const tail = [city, [region, postal].filter(Boolean).join(' ')].filter(Boolean).join(', ')
  return publicStreet([withUnit, tail].filter(Boolean).join(', ')) ?? publicStreet([number, tail].filter(Boolean).join(', '))
}

function elementPoint(element: { lat?: unknown; lon?: unknown; center?: { lat?: unknown; lon?: unknown } }): { lat: number; lon: number } | null {
  const lat = typeof element.lat === 'number' ? element.lat : element.center?.lat
  const lon = typeof element.lon === 'number' ? element.lon : element.center?.lon
  if (typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

export function placesFromOverpass(body: unknown, origin?: { lat: number; lon: number } | null): NearbyPlace[] {
  const elements = body && typeof body === 'object' && Array.isArray((body as { elements?: unknown }).elements)
    ? (body as { elements: unknown[] }).elements
    : []
  const places: NearbyPlace[] = []
  const seen = new Set<string>()
  for (const element of elements) {
    if (!element || typeof element !== 'object') continue
    const record = element as { lat?: unknown; lon?: unknown; center?: { lat?: unknown; lon?: unknown }; tags?: unknown }
    const tags = record.tags
    if (!tags || typeof tags !== 'object') continue
    const rawName = (tags as { name?: unknown }).name
    const name = typeof rawName === 'string' ? publicPlaceName(rawName) : null
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const tagRecord = tags as Record<string, unknown>
    const point = elementPoint(record)
    places.push({
      name,
      category: publicPlaceCategory(tagRecord.amenity) ?? publicPlaceCategory(tagRecord.shop) ?? publicPlaceCategory(tagRecord.office),
      lat: point?.lat ?? null,
      lon: point?.lon ?? null,
      street: streetFromTags(tagRecord),
      phone: publicPhone(tagRecord.phone) ?? publicPhone(tagRecord['contact:phone']),
    })
  }
  if (origin && Number.isFinite(origin.lat) && Number.isFinite(origin.lon)) {
    places.sort((left, right) => {
      const leftDistance = left.lat == null || left.lon == null ? Number.POSITIVE_INFINITY : haversineMeters(origin.lat, origin.lon, left.lat, left.lon)
      const rightDistance = right.lat == null || right.lon == null ? Number.POSITIVE_INFINITY : haversineMeters(origin.lat, origin.lon, right.lat, right.lon)
      return leftDistance - rightDistance || left.name.localeCompare(right.name)
    })
  }
  return places.slice(0, PLACE_LIMIT)
}

export async function lookupNearbyPlaces(lat: number, lon: number, radiusM: number): Promise<NearbyPlace[]> {
  const query = nearbyPlaceQuery(lat, lon, radiusM)
  const settled = await Promise.allSettled(OVERPASS_ENDPOINTS.map((endpoint) => overpass(endpoint, query)))
  const valid = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  if (valid.length === 0) throw new Error('nearby place lookup failed')
  const withNames = valid.find((body) => placesFromOverpass(body).length > 0)
  return placesFromOverpass(withNames ?? valid[0], { lat, lon })
}

async function nearestRoads(lat: number, lon: number): Promise<string[]> {
  const query = `[out:json][timeout:6];way(around:40,${lat},${lon})["highway"]["name"];out tags center;`
  const settled = await Promise.allSettled(OVERPASS_ENDPOINTS.map((endpoint) => overpass(endpoint, query)))
  const valid = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const withNames = valid.find((body) => (body.elements ?? []).some((element) => element.tags?.name && element.center))
  if (!withNames && valid.length === 0) throw new Error('cross street lookup failed')
  return rankRoads(lat, lon, withNames ?? valid[0])
}

async function overpass(endpoint: string, query: string): Promise<{ elements?: OverpassElement[]; osm3s?: { timestamp_osm_base?: string } }> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'text/plain' },
    body: query,
    signal: AbortSignal.timeout(7000),
  })
  if (!response.ok) throw new Error(`cross street lookup failed (${response.status})`)
  const body = (await response.json()) as { elements?: OverpassElement[]; osm3s?: { timestamp_osm_base?: string } }
  if (!/^\d{4}-\d{2}-\d{2}/.test(body.osm3s?.timestamp_osm_base ?? '')) {
    throw new Error('cross street lookup returned an unusable result')
  }
  return body
}

function rankRoads(lat: number, lon: number, body: { elements?: OverpassElement[] }): string[] {
  const ranked = (body.elements ?? [])
    .map((element) => {
      const name = element.tags?.name?.trim()
      if (!name || !element.center) return null
      return {
        name,
        distance: haversineMeters(lat, lon, element.center.lat, element.center.lon),
      }
    })
    .filter((item): item is { name: string; distance: number } => item !== null)
    .sort((a, b) => a.distance - b.distance)
  const names: string[] = []
  for (const item of ranked) {
    if (!names.includes(item.name)) names.push(item.name)
    if (names.length === 2) break
  }
  return names
}
