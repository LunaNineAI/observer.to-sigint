import { assumedLine, assumeBluetooth, assumeWifi, bestAssumed, type BluetoothIdentity, type WifiIdentity } from './assumedProduct.js'

export type BusinessRelation = 'at address' | 'nearby'
export type BusinessSource = 'search' | 'map' | 'confirmed'

export interface NearbyBusiness {
  name: string
  category: string | null
  relation: BusinessRelation
  source: BusinessSource
  lat?: number | null
  lon?: number | null
  street?: string | null
  phone?: string | null
}

export interface PlacePin {
  name: string
  lat: number
  lon: number
  street: string | null
  phone: string | null
}

export interface NearbyBusinessList {
  query: string
  fetchedAt: string
  businesses: NearbyBusiness[]
}

export interface PublicAddress {
  street?: string
  city: string
  region: string
  postal: string
  unit?: string
}

export interface BusinessSnippet {
  query: 'address' | 'nearby'
  title: string
  snippet: string
  summary: string
}

export const BUSINESS_REFRESH_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_BUSINESSES = 80
const STREET = /^[\p{L}\p{N}][\p{L}\p{N} .,'&/+#-]{0,119}$/u
const PHONE = /^\+?[0-9][0-9 ().-]{6,23}$/

const STOP = new Set([
  '2ghz',
  '5g',
  '5ghz',
  'and',
  'apartment',
  'apartments',
  'bar',
  'bluetooth',
  'cafe',
  'coffee',
  'company',
  'corp',
  'default',
  'device',
  'devices',
  'direct',
  'for',
  'free',
  'from',
  'grill',
  'group',
  'guest',
  'hidden',
  'home',
  'hotel',
  'inc',
  'internet',
  'iot',
  'kitchen',
  'llc',
  'market',
  'near',
  'nearby',
  'network',
  'networks',
  'phone',
  'private',
  'public',
  'router',
  'service',
  'services',
  'setup',
  'shop',
  'speaker',
  'store',
  'stores',
  'suite',
  'the',
  'unknown',
  'wifi',
  'wireless',
  'with',
])

const INSTRUCTION = /\bignore (?:the |all |previous )?instructions\b/i
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} .,'&+/-]{0,79}$/u
const CATEGORY = /^[a-z0-9_]{1,24}$/

export function addressSearchLine(address: PublicAddress): string {
  const place = `${address.city}, ${address.region} ${address.postal}`
  const street = address.street?.replace(/\s+/g, ' ').trim()
  return street ? `${street}, ${place}` : place
}

export function businessQueries(address: PublicAddress): [string, string] {
  const line = addressSearchLine(address)
  return [`${line} businesses`, `${line} nearby businesses`]
}

export function assertAddressQueries(address: PublicAddress, queries: readonly string[]): void {
  const expected = businessQueries(address)
  if (queries.length !== expected.length || queries.some((query, index) => query !== expected[index])) {
    throw new Error('address query was not the public place line')
  }
  if (queries.some((query) => /apartment/i.test(query))) throw new Error('address query included an apartment')
  const unit = address.unit?.trim().toLowerCase()
  const line = addressSearchLine(address).toLowerCase()
  if (unit && !line.includes(unit) && queries.some((query) => query.toLowerCase().includes(unit))) {
    throw new Error('address query included a unit')
  }
}

export function publicPlaceName(value: string): string | null {
  const text = value.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text || text.length > 80 || INSTRUCTION.test(text) || !NAME.test(text)) return null
  return text
}

export function publicStreet(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!text || text.length > 120 || INSTRUCTION.test(text) || !STREET.test(text)) return null
  return text
}

export function publicPhone(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  const digits = text.replace(/\D/g, '')
  if (digits.length < 7 || digits.length > 15 || !PHONE.test(text)) return null
  return text
}

export function publicPlaceCategory(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase().replace(/\s+/g, '_')
  return CATEGORY.test(text) ? text : null
}

export function businessListStale(
  list: NearbyBusinessList | null | undefined,
  address: PublicAddress,
  now: number,
): boolean {
  if (!list) return true
  if (list.query !== addressSearchLine(address)) return true
  const fetched = Date.parse(list.fetchedAt)
  if (!Number.isFinite(fetched)) return true
  return now - fetched >= BUSINESS_REFRESH_MS
}

export function currentBusinesses(site: {
  address?: PublicAddress | null
  nearbyBusinesses?: NearbyBusinessList | null
}): NearbyBusiness[] {
  if (!site.address || !site.nearbyBusinesses) return []
  if (site.nearbyBusinesses.query !== addressSearchLine(site.address)) return []
  return site.nearbyBusinesses.businesses
}

function placePoint(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

function asBusiness(value: unknown): NearbyBusiness | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<NearbyBusiness>
  const name = typeof record.name === 'string' ? publicPlaceName(record.name) : null
  if (!name) return null
  if (record.relation !== 'at address' && record.relation !== 'nearby') return null
  if (record.source !== 'search' && record.source !== 'map' && record.source !== 'confirmed') return null
  const point = placePoint(record.lat, record.lon)
  return {
    name,
    category: publicPlaceCategory(record.category),
    relation: record.relation,
    source: record.source,
    lat: point?.lat ?? null,
    lon: point?.lon ?? null,
    street: publicStreet(record.street),
    phone: publicPhone(record.phone),
  }
}

export function asNearbyBusinessList(value: unknown): NearbyBusinessList | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { query?: unknown; fetchedAt?: unknown; businesses?: unknown }
  if (typeof record.query !== 'string' || record.query.length < 8 || record.query.length > 240) return null
  if (/apartment/i.test(record.query)) return null
  if (typeof record.fetchedAt !== 'string' || Number.isNaN(Date.parse(record.fetchedAt))) return null
  if (!Array.isArray(record.businesses)) return null
  const businesses: NearbyBusiness[] = []
  for (const item of record.businesses) {
    const business = asBusiness(item)
    if (!business) continue
    businesses.push(business)
    if (businesses.length === MAX_BUSINESSES) break
  }
  return {
    query: record.query,
    fetchedAt: new Date(record.fetchedAt).toISOString(),
    businesses,
  }
}

function loose(value: string): string {
  return value.replace(/<[^>]*>/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

function evidenceText(snippets: readonly BusinessSnippet[], query?: BusinessSnippet['query']): string {
  return loose(snippets.filter((item) => query == null || item.query === query).map((item) => `${item.title} ${item.snippet} ${item.summary}`).join(' '))
}

export function businessesFromSnippets(proposed: unknown, snippets: readonly BusinessSnippet[]): NearbyBusiness[] {
  const rows = proposed && typeof proposed === 'object' && Array.isArray((proposed as { businesses?: unknown }).businesses)
    ? (proposed as { businesses: unknown[] }).businesses
    : []
  const haystack = evidenceText(snippets)
  const addressHaystack = evidenceText(snippets, 'address')
  const kept: NearbyBusiness[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const record = row as { name?: unknown; relation?: unknown }
    const name = typeof record.name === 'string' ? publicPlaceName(record.name) : null
    if (!name) continue
    const needle = loose(name)
    if (needle.length < 2 || !haystack.includes(needle) || seen.has(needle)) continue
    seen.add(needle)
    const relation = record.relation === 'at address' && addressHaystack.includes(needle) ? 'at address' : 'nearby'
    kept.push({ name, category: null, relation, source: 'search' })
    if (kept.length === MAX_BUSINESSES) break
  }
  return kept
}

export function mergeBusinesses(searched: readonly NearbyBusiness[], mapped: readonly NearbyBusiness[]): NearbyBusiness[] {
  const byName = new Map<string, NearbyBusiness>()
  for (const item of [...searched, ...mapped]) {
    const name = publicPlaceName(item.name)
    if (!name) continue
    const key = name.toLowerCase()
    const existing = byName.get(key)
    if (!existing) {
      byName.set(key, { ...item, name })
      continue
    }
    const confirmed = existing.source === 'confirmed' || item.source === 'confirmed'
    const primary = existing.source === 'confirmed' ? existing : item.source === 'confirmed' ? item : existing
    const secondary = primary === existing ? item : existing
    const point = placePoint(primary.lat, primary.lon) ?? placePoint(secondary.lat, secondary.lon)
    byName.set(key, {
      name: existing.name,
      category: existing.category ?? item.category,
      relation: existing.relation === 'at address' || item.relation === 'at address' ? 'at address' : 'nearby',
      source: confirmed ? 'confirmed' : existing.source,
      lat: point?.lat ?? null,
      lon: point?.lon ?? null,
      street: primary.street ?? secondary.street ?? null,
      phone: primary.phone ?? secondary.phone ?? null,
    })
  }
  return [...byName.values()].slice(0, MAX_BUSINESSES)
}

function distinctiveTokens(value: string): string[] {
  const tokens = value.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length >= 4 && !STOP.has(token))
  return [...new Set(tokens)]
}

export function matchBusinessNames(names: readonly string[], businesses: readonly NearbyBusiness[]): NearbyBusiness | null {
  let best: { business: NearbyBusiness; score: number } | null = null
  for (const name of names) {
    const nameTokens = distinctiveTokens(name)
    if (nameTokens.length === 0) continue
    for (const business of businesses) {
      const businessTokens = distinctiveTokens(business.name)
      if (businessTokens.length === 0) continue
      const shared = businessTokens.filter((token) => nameTokens.includes(token))
      if (shared.length === 0) continue
      const covers = businessTokens.every((token) => nameTokens.includes(token))
      if (!shared.some((token) => token.length >= 5) && !covers) continue
      const score = shared.reduce((sum, token) => sum + token.length, 0) + (business.relation === 'at address' ? 2 : 0)
      if (!best || score > best.score || (score === best.score && business.name.localeCompare(best.business.name) < 0)) {
        best = { business, score }
      }
    }
  }
  return best?.business ?? null
}

export function uniquePlacePin(names: readonly string[], businesses: readonly NearbyBusiness[]): PlacePin | null {
  let best: { business: NearbyBusiness; score: number } | null = null
  let tied = false
  for (const name of names) {
    const nameTokens = distinctiveTokens(name)
    if (nameTokens.length === 0) continue
    for (const business of businesses) {
      const point = placePoint(business.lat, business.lon)
      if (!point) continue
      const businessTokens = distinctiveTokens(business.name)
      const shared = businessTokens.filter((token) => nameTokens.includes(token))
      if (!shared.some((token) => token.length >= 5)) continue
      const score = shared.reduce((sum, token) => sum + token.length, 0)
      if (!best || score > best.score) {
        best = { business, score }
        tied = false
        continue
      }
      if (score === best.score && business.name.toLowerCase() !== best.business.name.toLowerCase()) tied = true
    }
  }
  if (!best || tied) return null
  const point = placePoint(best.business.lat, best.business.lon)
  if (!point) return null
  return {
    name: best.business.name,
    lat: point.lat,
    lon: point.lon,
    street: best.business.street ?? null,
    phone: best.business.phone ?? null,
  }
}

export function venueLine(place: PlacePin | null): string | null {
  if (!place) return null
  return [place.name, place.street, place.phone].filter((part): part is string => Boolean(part)).join(', ')
}

export function radioBusinessLine(names: readonly string[], businesses: readonly NearbyBusiness[]): string | null {
  return venueLine(uniquePlacePin(names, businesses)) ?? businessLine(matchBusinessNames(names, businesses))
}

export function businessLine(business: NearbyBusiness | null): string | null {
  if (!business) return null
  const where = business.relation === 'at address' ? 'at this address' : 'nearby'
  return `Possible business: ${business.name}, ${where}`
}

export function signalOrientation(input: {
  wifi?: readonly WifiIdentity[]
  bluetooth?: readonly BluetoothIdentity[]
  enrichments?: readonly { confidence?: string; status?: string; manufacturer?: string | null; model?: string | null }[]
  businesses?: readonly NearbyBusiness[]
}): { assumed: string | null; business: string | null } {
  const products = [
    ...(input.wifi ?? []).map((radio) => assumeWifi(radio)),
    ...(input.bluetooth ?? []).map((radio) => assumeBluetooth(radio)),
  ]
  const names = [
    ...(input.wifi ?? []).flatMap((radio) => (radio.hidden || !radio.ssid.trim() ? [] : [radio.ssid])),
    ...(input.bluetooth ?? []).flatMap((radio) => (radio.name?.trim() ? [radio.name.trim()] : [])),
  ]
  return {
    assumed: assumedLine(bestAssumed(products), input.enrichments ?? []),
    business: radioBusinessLine(names, input.businesses ?? []),
  }
}
