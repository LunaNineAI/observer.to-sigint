import { haversineMeters } from './geo.js'
import { stationaryFixes } from './stationary.js'
import { pointInSite, sitesForSighting, type SiteBoundary } from './sites.js'
import type { NetworkRecord, ScenePing } from './types.js'

export const FRESH_FIX_MS = 5_000
export const FRESH_ACCURACY_M = 50
export const PIN_REFRESH_MS = 15 * 60 * 1000
export const PIN_SHIFT_M = 8

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function locationIsFresh(input: { ageMs: number | null; accuracyM: number | null }): boolean {
  if (input.ageMs == null || !Number.isFinite(input.ageMs) || input.ageMs < 0 || input.ageMs > FRESH_FIX_MS) return false
  if (input.accuracyM == null || !Number.isFinite(input.accuracyM) || input.accuracyM < 0 || input.accuracyM > FRESH_ACCURACY_M) return false
  return true
}

export function filedSiteId<T extends { id: string; boundary: SiteBoundary }>(
  sites: readonly T[],
  sighting: { lat: number | null; lon: number | null; siteId?: string | null },
): string | null {
  return sitesForSighting(sites, sighting)[0]?.id ?? null
}

export function soleSiteAt<T extends { id: string; boundary: SiteBoundary }>(
  sites: readonly T[],
  lat: number | null,
  lon: number | null,
): string | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  const hits = sites.filter((site) => pointInSite(lat, lon, site.boundary))
  return hits.length === 1 ? hits[0].id : null
}

export function cleanSiteId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const siteId = value.trim()
  return UUID.test(siteId) ? siteId : null
}

export function adoptStationaryPins(records: NetworkRecord[], pings: ScenePing[]): NetworkRecord[] {
  const fixes = stationaryFixes(pings)
  const seenAt = pings.at(-1)?.observedAt
  return records.map((record) => {
    const fix = fixes[`wifi:${record.bssid.trim().toLowerCase()}`]
    if (!fix || record.bestLat == null || record.bestLon == null) return record
    if (haversineMeters(record.bestLat, record.bestLon, fix.lat, fix.lon) <= PIN_SHIFT_M) return record
    return {
      ...record,
      bestLat: fix.lat,
      bestLon: fix.lon,
      bestObservedAt: seenAt ?? record.bestObservedAt ?? null,
    }
  })
}
