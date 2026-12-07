import { zipCode } from '../../shared/places.js'
import { buildingFromOverpass, type BuildingFootprint } from '../../shared/building.js'
import { publicStreet } from '../../shared/nearbyBusiness.js'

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
const CENSUS_HOSTS = new Set(['geocoding.geo.census.gov', 'tigerweb.geo.census.gov'])
const USGS_HOSTS = new Set(['epqs.nationalmap.gov'])
const STRUCTURE_HOSTS = new Set(['services2.arcgis.com'])
const STRUCTURE_PATH = '/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query'
const TIGER_MAP = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Current/MapServer'
const TIGER_ROADS = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer'
const FEET_TO_METERS = 0.3048

export interface PlaceParts {
  postalCode: string | null
  city: string | null
  state: string | null
  countryCode: string | null
}

export interface CensusPlace {
  state: string | null
  stateName: string | null
  locality: string | null
}

export const PLACE_RADIUS_M = 800

export interface NearbyPlace {
  name: string
  category: string | null
  lat: number | null
  lon: number | null
  street: string | null
  phone: string | null
}

let zctaLayerCache: number | null = null
let roadLayerCache: number | null = null

export function censusPlaceFrom(body: unknown): CensusPlace {
  const empty = { state: null, stateName: null, locality: null }
  const stateRow = oneGeography(body, 'States')
  if (!stateRow) return empty
  const stusab = textOf(stateRow.STUSAB)
  const state = /^[A-Z]{2}$/.test(stusab) ? stusab : null
  const rawName = textOf(stateRow.NAME)
  const stateName = /^[\p{L}][\p{L} .'-]{0,40}$/u.test(rawName) ? rawName : null
  const place = oneGeography(body, 'Incorporated Places') ?? oneGeography(body, 'Census Designated Places')
  const base = textOf(place?.BASENAME)
  const locality = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,79}$/u.test(base) ? base : null
  return { state, stateName, locality }
}

export function zctaFromQuery(body: unknown): string | null {
  const codes = new Set<string>()
  for (const feature of featuresOf(body)) {
    const code = zipCode(textOf(feature.ZCTA5) || textOf(feature.GEOID) || textOf(feature.BASENAME))
    if (code) codes.add(code)
  }
  if (codes.size !== 1) return null
  return [...codes][0] ?? null
}

export function tigerLayerId(body: unknown, kind: 'zcta' | 'roads'): number | null {
  if (!body || typeof body !== 'object' || 'error' in body) return null
  const layers = (body as { layers?: unknown }).layers
  if (!Array.isArray(layers)) return null
  const matches = layers.flatMap((layer) => {
    if (!layer || typeof layer !== 'object') return []
    const name = (layer as { name?: unknown }).name
    const id = (layer as { id?: unknown }).id
    if (typeof name !== 'string' || !layerNumber(id)) return []
    if (kind === 'zcta') {
      if (!/ZIP Code Tabulation Areas$/i.test(name) || /label/i.test(name)) return []
      return [id]
    }
    return name === 'Local Roads' ? [id] : []
  })
  if (matches.length !== 1) return null
  return matches[0] ?? null
}

export function roadNamesFrom(body: unknown): string[] {
  const names: string[] = []
  for (const feature of featuresOf(body)) {
    const name = publicStreet(textOf(feature.NAME) || textOf(feature.BASENAME))
    if (!name || names.includes(name)) continue
    names.push(name)
    if (names.length === 2) break
  }
  return names
}

export function elevationFrom(body: unknown): number | null {
  if (!body || typeof body !== 'object') return null
  const raw = (body as { value?: unknown }).value
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN
  if (!Number.isFinite(value) || value <= -1000 || value > 9000) return null
  return Math.round(value * 10) / 10
}

export function buildingFromStructures(lat: number, lon: number, body: unknown): BuildingFootprint | null {
  const features = structureFeatures(body)
  if (features.length === 0) return null
  const elements = features.flatMap((feature) => {
    const ring = ringFrom(feature.geometry)
    if (!ring) return []
    const height = heightMeters(feature.attributes?.HEIGHT)
    const address = publicStreet(textOf(feature.attributes?.PROP_ADDR))
    return [{
      geometry: ring,
      tags: {
        ...(address ? { 'addr:street': address } : {}),
        ...(height != null ? { height: String(height) } : {}),
      },
    }]
  })
  if (elements.length === 0) return null
  return buildingFromOverpass(lat, lon, { elements })
}

export async function lookupPlace(lat: number, lon: number): Promise<PlaceLookup> {
  const point = coordinate(lat, lon)
  if (!point) throw new Error('address lookup needs a coordinate')
  const [located, crossStreets, elevationM] = await Promise.all([
    censusPlace(point),
    nearestRoads(point).catch(() => [] as string[]),
    groundElevation(point),
  ])
  const address = [located.locality, located.stateName].filter((part): part is string => Boolean(part)).join(', ')
  if (!address) throw new Error('address lookup returned no place')
  return {
    address,
    crossStreets,
    elevationM,
    postalCode: located.postalCode,
    country: located.countryCode,
    region: located.state,
    locality: located.locality,
  }
}

export async function lookupBuilding(lat: number, lon: number): Promise<BuildingFootprint | null> {
  const point = coordinate(lat, lon)
  if (!point) return null
  try {
    const url = new URL(`https://services2.arcgis.com${STRUCTURE_PATH}`)
    url.searchParams.set('geometry', `${point.lon},${point.lat}`)
    url.searchParams.set('geometryType', 'esriGeometryPoint')
    url.searchParams.set('inSR', '4326')
    url.searchParams.set('spatialRel', 'esriSpatialRelIntersects')
    url.searchParams.set('outFields', 'PROP_ADDR,HEIGHT')
    url.searchParams.set('returnGeometry', 'true')
    url.searchParams.set('outSR', '4326')
    url.searchParams.set('resultRecordCount', '4')
    url.searchParams.set('f', 'json')
    const body = await readJson(url, STRUCTURE_HOSTS, STRUCTURE_PATH)
    return buildingFromStructures(lat, lon, body)
  } catch {
    return null
  }
}

export async function lookupPostalCode(lat: number, lon: number): Promise<{ code: string | null; lookedUp: boolean }> {
  try {
    return { code: await fetchZcta(lat, lon), lookedUp: true }
  } catch {
    return { code: null, lookedUp: false }
  }
}

export async function lookupPlaceParts(lat: number, lon: number): Promise<PlaceParts | null> {
  const point = coordinate(lat, lon)
  if (!point) return null
  return censusPlace(point)
}

export interface SitePlaceParts extends PlaceParts {
  areaPostalCode: string | null
}

export async function lookupSitePlace(lat: number, lon: number): Promise<SitePlaceParts | null> {
  const parts = await lookupPlaceParts(lat, lon)
  if (!parts?.state && !parts?.postalCode) return null
  return { ...parts, countryCode: 'US', areaPostalCode: parts?.postalCode ?? null }
}

export async function lookupNearbyPlaces(lat: number, lon: number, radiusM: number): Promise<NearbyPlace[]> {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radiusM)) return []
  return []
}

async function censusPlace(point: Coordinate): Promise<PlaceParts & { stateName: string | null }> {
  const [census, postalCode] = await Promise.all([
    fetchCensus(point),
    fetchZcta(point.lat, point.lon).catch(() => null),
  ])
  const place = censusPlaceFrom(census)
  return {
    postalCode,
    city: place.locality,
    state: place.state,
    stateName: place.stateName,
    countryCode: place.state || postalCode ? 'US' : null,
  }
}

async function fetchCensus(point: Coordinate): Promise<unknown> {
  const url = new URL('https://geocoding.geo.census.gov/geocoder/geographies/coordinates')
  url.searchParams.set('x', String(point.lon))
  url.searchParams.set('y', String(point.lat))
  url.searchParams.set('benchmark', 'Public_AR_Current')
  url.searchParams.set('vintage', 'Current_Current')
  url.searchParams.set('format', 'json')
  return readJson(url, CENSUS_HOSTS)
}

async function fetchZcta(lat: number, lon: number): Promise<string | null> {
  const point = coordinate(lat, lon)
  if (!point) return null
  const layer = await layerId(TIGER_MAP, 'zcta')
  const url = new URL(`${TIGER_MAP}/${layer}/query`)
  url.searchParams.set('geometry', `${point.lon},${point.lat}`)
  url.searchParams.set('geometryType', 'esriGeometryPoint')
  url.searchParams.set('inSR', '4326')
  url.searchParams.set('spatialRel', 'esriSpatialRelIntersects')
  url.searchParams.set('outFields', 'ZCTA5,GEOID,BASENAME')
  url.searchParams.set('returnGeometry', 'false')
  url.searchParams.set('f', 'json')
  return zctaFromQuery(await readJson(url, CENSUS_HOSTS))
}

async function nearestRoads(point: Coordinate): Promise<string[]> {
  const layer = await layerId(TIGER_ROADS, 'roads')
  const box = envelope(point, 40)
  if (!box) return []
  const url = new URL(`${TIGER_ROADS}/${layer}/query`)
  url.searchParams.set('where', '1=1')
  url.searchParams.set('geometry', box)
  url.searchParams.set('geometryType', 'esriGeometryEnvelope')
  url.searchParams.set('inSR', '4326')
  url.searchParams.set('spatialRel', 'esriSpatialRelIntersects')
  url.searchParams.set('outFields', 'NAME,BASENAME')
  url.searchParams.set('returnGeometry', 'false')
  url.searchParams.set('f', 'json')
  return roadNamesFrom(await readJson(url, CENSUS_HOSTS))
}

async function groundElevation(point: Coordinate): Promise<number | null> {
  try {
    const url = new URL('https://epqs.nationalmap.gov/v1/json')
    url.searchParams.set('x', String(point.lon))
    url.searchParams.set('y', String(point.lat))
    url.searchParams.set('wkid', '4326')
    url.searchParams.set('units', 'Meters')
    return elevationFrom(await readJson(url, USGS_HOSTS))
  } catch {
    return null
  }
}

async function layerId(catalog: string, kind: 'zcta' | 'roads'): Promise<number> {
  const cached = kind === 'zcta' ? zctaLayerCache : roadLayerCache
  if (cached != null) return cached
  const id = tigerLayerId(await readJson(new URL(`${catalog}?f=json`), CENSUS_HOSTS), kind)
  if (id == null) throw new Error('map layer missing')
  if (kind === 'zcta') zctaLayerCache = id
  else roadLayerCache = id
  return id
}

async function readJson(url: URL, hosts: ReadonlySet<string>, pathPrefix?: string): Promise<unknown> {
  assertCensusUrl(url, hosts, pathPrefix)
  const response = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(`lookup failed (${response.status})`)
  const landed = new URL(response.url)
  assertCensusUrl(landed, hosts, pathPrefix)
  return response.json()
}

function assertCensusUrl(url: URL, hosts: ReadonlySet<string>, pathPrefix?: string): void {
  if (url.protocol !== 'https:' || !hosts.has(url.hostname)) throw new Error('lookup host refused')
  if (url.username || url.password) throw new Error('lookup host refused')
  if (pathPrefix && !url.pathname.startsWith(pathPrefix)) throw new Error('lookup host refused')
}

interface Coordinate {
  lat: number
  lon: number
}

function coordinate(lat: number, lon: number): Coordinate | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const next = { lat: Number(trimCoord(lat)), lon: Number(trimCoord(lon)) }
  if (!Number.isFinite(next.lat) || !Number.isFinite(next.lon)) return null
  return next
}

function envelope(point: Coordinate, meters: number): string | null {
  const cos = Math.cos((point.lat * Math.PI) / 180)
  const dLat = meters / 111_320
  const dLon = meters / (111_320 * Math.max(0.2, Math.abs(cos)))
  const west = point.lon - dLon
  const east = point.lon + dLon
  const south = point.lat - dLat
  const north = point.lat + dLat
  if ([west, east, south, north].some((value) => !Number.isFinite(value) || Math.abs(value) > 180)) return null
  return `${west},${south},${east},${north}`
}

function trimCoord(value: number): string {
  return (Math.round(value * 1e6) / 1e6).toFixed(6)
}

function oneGeography(body: unknown, name: string): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') return null
  const result = (body as { result?: unknown }).result
  if (!result || typeof result !== 'object') return null
  const geographies = (result as { geographies?: unknown }).geographies
  if (!geographies || typeof geographies !== 'object') return null
  const list = (geographies as Record<string, unknown>)[name]
  if (!Array.isArray(list) || list.length !== 1) return null
  const row = list[0]
  if (!row || typeof row !== 'object') return null
  return row as Record<string, unknown>
}

function featuresOf(body: unknown): Record<string, unknown>[] {
  if (!body || typeof body !== 'object' || 'error' in body) return []
  const features = (body as { features?: unknown }).features
  if (!Array.isArray(features)) return []
  return features.flatMap((feature) => {
    if (!feature || typeof feature !== 'object') return []
    const attributes = (feature as { attributes?: unknown }).attributes
    if (!attributes || typeof attributes !== 'object') return []
    return [attributes as Record<string, unknown>]
  })
}

function structureFeatures(body: unknown): { attributes?: Record<string, unknown>; geometry?: unknown }[] {
  if (!body || typeof body !== 'object' || 'error' in body) return []
  const features = (body as { features?: unknown }).features
  if (!Array.isArray(features)) return []
  return features.slice(0, 4).flatMap((feature) => {
    if (!feature || typeof feature !== 'object') return []
    const record = feature as { attributes?: unknown; geometry?: unknown }
    const attributes = record.attributes && typeof record.attributes === 'object'
      ? record.attributes as Record<string, unknown>
      : undefined
    return [{ attributes, geometry: record.geometry }]
  })
}

function ringFrom(geometry: unknown): { lat: number; lon: number }[] | null {
  if (!geometry || typeof geometry !== 'object') return null
  const rings = (geometry as { rings?: unknown }).rings
  if (!Array.isArray(rings) || !Array.isArray(rings[0])) return null
  const ring = rings[0]
  if (ring.length < 4 || ring.length > 400) return null
  const points = ring.flatMap((pair) => {
    if (!Array.isArray(pair) || pair.length < 2) return []
    const lon = pair[0]
    const lat = pair[1]
    if (typeof lat !== 'number' || typeof lon !== 'number') return []
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    return [{ lat, lon }]
  })
  return points.length >= 4 ? points : null
}

function heightMeters(value: unknown): number | null {
  const feet = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isFinite(feet) || feet < 3 || feet > 1500) return null
  return Math.round(feet * FEET_TO_METERS * 10) / 10
}

function textOf(value: unknown): string {
  if (typeof value === 'number' && Number.isInteger(value)) return String(value)
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : ''
}

function layerNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 500
}
