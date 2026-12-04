import { boundaryCenter, type SiteBoundary, type SiteRecord } from '../../shared/sites.js'
import {
  addressSearchLine,
  assertAddressQueries,
  businessQueries,
  mergeBusinesses,
  businessListStale,
  type NearbyBusiness,
  type NearbyBusinessList,
  type PublicAddress,
} from '../../shared/nearbyBusiness.js'
import { BusinessSearchClient } from './businessLookup.js'
import { lookupNearbyPlaces, type NearbyPlace } from './geocode.js'

export interface BusinessStore {
  sites(userId: string): Promise<SiteRecord[]>
  saveSite(userId: string, site: SiteRecord): Promise<void>
  siteOwnerIds(): Promise<string[]>
}

export interface BusinessSources {
  now?: () => Date
  web?: ((address: PublicAddress) => Promise<NearbyBusiness[]>) | null
  places?: (lat: number, lon: number, radiusM: number) => Promise<NearbyPlace[]>
}

const inflight = new Set<string>()
const LOOKUP_CAP = 25

function lookupRadius(boundary: SiteBoundary): number {
  const radius = boundary.kind === 'radius' ? boundary.radiusM : boundary.corridorM
  if (!Number.isFinite(radius)) return 150
  return Math.max(20, Math.min(200, Math.round(radius)))
}

function defaultWeb(): ((address: PublicAddress) => Promise<NearbyBusiness[]>) | null {
  const apiKey = process.env.DEEPSEEK_API_KEY?.trim()
  if (!apiKey) return null
  const client = new BusinessSearchClient({ apiKey, model: process.env.DEEPSEEK_MODEL })
  return (address) => client.lookup(address)
}

async function collect(site: SiteRecord, sources: BusinessSources): Promise<NearbyBusinessList> {
  if (!site.address) throw new Error('business lookup needs an address')
  const address = site.address
  assertAddressQueries(address, businessQueries(address))
  const web = sources.web === undefined ? defaultWeb() : sources.web
  let fromWeb: NearbyBusiness[] = []
  let webOk = false
  if (web) {
    try {
      fromWeb = await web(address)
      webOk = true
    } catch {
      webOk = false
    }
  }
  const center = boundaryCenter(site.boundary)
  let fromMap: NearbyBusiness[] = []
  let mapOk = false
  if (center) {
    try {
      const places = await (sources.places ?? lookupNearbyPlaces)(center.lat, center.lon, lookupRadius(site.boundary))
      fromMap = places.map((place) => ({
        name: place.name,
        category: place.category,
        relation: 'nearby' as const,
        source: 'map' as const,
      }))
      mapOk = true
    } catch {
      mapOk = false
    }
  }
  if (!webOk && !mapOk) throw new Error('business lookup failed')
  return {
    query: addressSearchLine(address),
    fetchedAt: (sources.now ?? (() => new Date()))().toISOString(),
    businesses: mergeBusinesses(fromWeb, fromMap),
  }
}

export async function refreshSiteBusinesses(
  store: BusinessStore,
  userId: string,
  siteId: string,
  sources: BusinessSources = {},
): Promise<boolean> {
  const key = `${userId}:${siteId}`
  if (inflight.has(key)) return false
  inflight.add(key)
  try {
    const site = (await store.sites(userId)).find((item) => item.id === siteId)
    if (!site?.address) return false
    const now = (sources.now ?? (() => new Date()))().getTime()
    if (!businessListStale(site.nearbyBusinesses, site.address, now)) return false
    const list = await collect(site, sources)
    const latest = (await store.sites(userId)).find((item) => item.id === siteId)
    if (!latest?.address || addressSearchLine(latest.address) !== addressSearchLine(site.address)) return false
    await store.saveSite(userId, { ...latest, nearbyBusinesses: list })
    return true
  } catch {
    console.error('business lookup failed')
    return false
  } finally {
    inflight.delete(key)
  }
}

export async function refreshDueBusinesses(store: BusinessStore, sources: BusinessSources = {}): Promise<number> {
  let updated = 0
  const owners = await store.siteOwnerIds()
  for (const userId of owners) {
    if (updated >= LOOKUP_CAP) break
    const sites = await store.sites(userId)
    for (const site of sites) {
      if (updated >= LOOKUP_CAP) break
      if (!site.address || !businessListStale(site.nearbyBusinesses, site.address, (sources.now ?? (() => new Date()))().getTime())) continue
      if (await refreshSiteBusinesses(store, userId, site.id, sources)) updated += 1
    }
  }
  return updated
}
