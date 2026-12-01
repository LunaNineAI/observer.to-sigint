import { cleanPostalCode } from '../../shared/postal.js'
import { buildingFromOverpass, type BuildingFootprint } from '../../shared/building.js'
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
