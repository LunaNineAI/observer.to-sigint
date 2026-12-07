import { SAME_PLACE_M, sameRouter } from './accessPoints.js'
import { haversineMeters } from './geo.js'
import { formatSpan, type UnitSystem } from './units.js'
import { asNearbyBusinessList, type NearbyBusinessList } from './nearbyBusiness.js'
import { isUnitedStates, stateCode, zipCode } from './places.js'
import { isPrivateIpv4 } from './subnet.js'
import { normalizeExtraDecoys } from './intrusion.js'
import type { SecurityLabel } from './types.js'

export const SITE_WALK_GAP_MS = 30 * 60 * 1000
export const DEFAULT_SITE_RADIUS_M = 150
export const MIN_SITE_RADIUS_M = 50
export const MAX_SITE_RADIUS_M = 2000
export const MAX_WALK_POINTS = 500
export const WALK_POINT_GAP_M = 50
export const MIN_CORRIDOR_M = 50
export const MAX_CORRIDOR_M = 500
export const MAX_SITE_NAME = 80
export const MAX_CLAIMS = 500
export const MAX_HEARD = 2000
export const MAX_SITE_EVENTS = 200
export const DEFAULT_WALK_EVERY_DAYS = 7
export const MIN_WALK_EVERY_DAYS = 1
export const MAX_WALK_EVERY_DAYS = 90
export const MIN_SITE_FLOOR = 1
export const MAX_SITE_FLOOR = 200
export const MAX_SITE_STREET = 120
export const MAX_SITE_CITY = 80
export const MAX_SITE_UNIT = 16

export type SitePlaceKind = 'house' | 'business' | 'apartment'
export type SitePostalProblem = 'zip' | 'state' | 'country' | 'unavailable'

export interface SiteAddress {
  kind: SitePlaceKind
  street?: string
  city: string
  region: string
  postal: string
  unit?: string
}

export const SECURITY_RANK: Record<SecurityLabel, number> = {
  open: 0,
  wep: 1,
  owe: 2,
  wpa: 3,
  wpa2: 4,
  wpa3: 5,
  enterprise: 6,
}

export const SECURITY_LABELS: SecurityLabel[] = ['open', 'wep', 'owe', 'wpa', 'wpa2', 'wpa3', 'enterprise']

const SECURITY = new Set<SecurityLabel>(SECURITY_LABELS)

export function securitiesInCatalog(labels: readonly (SecurityLabel | null | undefined)[]): SecurityLabel[] {
  const found = new Set<SecurityLabel>()
  for (const label of labels) {
    if (label && SECURITY.has(label)) found.add(label)
  }
  return SECURITY_LABELS.filter((label) => found.has(label))
}

export interface SitePoint {
  lat: number
  lon: number
}

export type SiteBoundary =
  | { kind: 'radius'; lat: number; lon: number; radiusM: number }
  | { kind: 'walk'; points: SitePoint[]; corridorM: number }

export interface SiteClaim {
  ssid: string
  bssid: string | null
  baseline: SecurityLabel
  closureClass?: 'vendor_update' | 'isolate' | 'mac_setting'
  capabilities?: string
  vendorOuis?: string[]
}

export interface AdvertiserClaim {
  name: string
  address: string | null
  random: boolean | null
  serviceUuids: string[]
}

export interface BeaconFingerprint {
  security: SecurityLabel
  capabilities: string | null
  vendorOuis: string[] | null
}

export interface HeardBeacon {
  bssid: string
  ssid: string
  security: SecurityLabel
  channel?: number | null
  rssi?: number | null
  capabilities?: string | null
  vendorOuis?: string[] | null
  band?: string | null
}

export type SiteEventKind = 'arrived' | 'departed' | 'evil_twin' | 'channel' | 'open' | 'wep' | 'unclaimed' | 'open_network' | 'interference' | 'unstable' | 'fingerprint' | 'copied_name' | 'new_advertiser' | 'jam' | 'intrusion'
export type SiteSeverity = 'critical' | 'review'
export type SiteAlertKind = 'evil_twin' | 'channel' | 'open' | 'wep' | 'open_network' | 'unstable' | 'fingerprint'
export type RadioBand = '2.4' | '5'

export interface SiteAlert {
  kind: SiteAlertKind
  episode: string
}

export interface RadioSample {
  at: string
  lat: number
  lon: number
  rssi: number
}

export interface RadioArea {
  lat: number
  lon: number
  radiusM: number
}

export interface SiteRadio {
  bssid: string
  ssid: string
  channel: number | null
  security: SecurityLabel
  firstSeen: string
  lastSeen: string
  baselineChannel: number | null
  misses: number
  departedAt: string | null
  alerts: SiteAlert[]
  samples?: RadioSample[]
  area?: RadioArea | null
  walkHits?: number
  walkSeenAt?: string | null
  walkChannel?: number | null
  walkChannelChanges?: number
  channelQuiet?: boolean
  band?: RadioBand | null
  lastRssi?: number | null
  walkLoud?: boolean
  fingerprint?: BeaconFingerprint | null
  heldSsid?: string
  heldChannel?: number | null
  heldSecurity?: SecurityLabel
}

export interface SiteEvent {
  kind: SiteEventKind
  severity: SiteSeverity
  at: string
  bssid: string
  ssid: string
  channel: number | null
  detail: string
  episode: string
}

export interface EvilTwinNotice {
  site: string
  ssid: string
  bssid: string
  detail: string
}

export interface NewAdvertiserNotice {
  site: string
  name: string
  address: string
}

export interface HeardAdvertiser {
  address: string
  name: string | null
  addressType?: 'public' | 'random' | null
  serviceUuids?: string[]
}

export interface InterfaceNoise {
  noiseDbm: number
  band: RadioBand
  channel: number | null
}

export interface SiteWalk {
  startedAt: string
  walkedAt: string
  heard: HeardBeacon[]
  heardDevices: HeardAdvertiser[]
}

export interface SiteRecord {
  id: string
  name: string
  boundary: SiteBoundary
  claims: SiteClaim[]
  advertiserClaims?: AdvertiserClaim[]
  floor?: number
  walkEveryDays?: number
  lastWalk: SiteWalk | null
  radios: SiteRadio[]
  events: SiteEvent[]
  noiseBaselineDbm?: number | null
  walkNoiseDbm?: number | null
  walkNoiseHigh?: boolean
  jamStreak?: number
  jamBand?: RadioBand | null
  jamChannel?: number | null
  jamNoted?: boolean
  recordingSignConfirmedAt?: string | null
  countryCode?: string | null
  regionCode?: string | null
  address?: SiteAddress
  nearbyBusinesses?: NearbyBusinessList | null
  extraDecoys?: string[]
}

export interface SiteDraft {
  name: string
  boundary: SiteBoundary
  claims: SiteClaim[]
  advertiserClaims?: AdvertiserClaim[]
  floor?: number
  walkEveryDays?: number
  address?: SiteAddress
}

export interface SecurityChange {
  beacon: HeardBeacon
  baseline: SecurityLabel
}

export interface SiteDiff {
  heardAndExpected: HeardBeacon[]
  heardNotListed: HeardBeacon[]
  expectedMissing: SiteClaim[]
  securityChanges: SecurityChange[]
}

export interface SiteSighting {
  at: string
  lat: number | null
  lon: number | null
  heard: HeardBeacon[]
  heardDevices: HeardAdvertiser[]
  noise?: InterfaceNoise | null
  siteId?: string | null
}

export interface SiteFinding {
  site: string
  kind: 'not_listed' | 'missing' | 'security'
  label: string
  detail: string
}

export function ssidKey(ssid: string): string {
  return ssid.trim().toLowerCase()
}

export function securityRank(label: SecurityLabel): number {
  return SECURITY_RANK[label]
}

export function strongestSecurity(labels: SecurityLabel[]): SecurityLabel {
  return labels.reduce((best, label) => (securityRank(label) > securityRank(best) ? label : best), labels[0] ?? 'open')
}

const WEAK_SECURITY = new Set<SecurityLabel>(['open', 'owe', 'wep'])

export interface NetworkNameGroup<T> {
  ssid: string
  items: T[]
}

/** Group named radios by SSID. A radio with no name stays its own row. Weak security sorts first, then unnamed addresses, then WPA. */
export function groupByNetworkName<T extends { ssid: string; bssid?: string | null }>(
  items: readonly T[],
  securityOf: (item: T) => SecurityLabel,
): NetworkNameGroup<T>[] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const named = ssidKey(item.ssid)
    const address = (item.bssid ?? '').trim().toLowerCase()
    const key = named || `bssid:${address}`
    const list = groups.get(key)
    if (list) list.push(item)
    else groups.set(key, [item])
  }
  const rows: NetworkNameGroup<T>[] = []
  for (const list of groups.values()) {
    const named = list.find((item) => ssidKey(item.ssid))
    rows.push({ ssid: named?.ssid ?? '', items: list })
  }
  rows.sort((a, b) => compareNetworkGroups(a, b, securityOf))
  return rows
}

function compareNetworkGroups<T extends { ssid: string; bssid?: string | null }>(
  a: NetworkNameGroup<T>,
  b: NetworkNameGroup<T>,
  securityOf: (item: T) => SecurityLabel,
): number {
  const bucketDiff = networkBucket(a, securityOf) - networkBucket(b, securityOf)
  if (bucketDiff !== 0) return bucketDiff
  const rankDiff = weakestRank(a, securityOf) - weakestRank(b, securityOf)
  if (rankDiff !== 0) return rankDiff
  return networkLabel(a).localeCompare(networkLabel(b))
}

function networkBucket<T extends { ssid: string }>(
  group: NetworkNameGroup<T>,
  securityOf: (item: T) => SecurityLabel,
): number {
  if (group.items.some((item) => WEAK_SECURITY.has(securityOf(item)))) return 0
  if (!ssidKey(group.ssid)) return 1
  return 2
}

function weakestRank<T>(group: NetworkNameGroup<T>, securityOf: (item: T) => SecurityLabel): number {
  let rank = securityRank('enterprise')
  for (const item of group.items) rank = Math.min(rank, securityRank(securityOf(item)))
  return rank
}

function networkLabel<T extends { ssid: string; bssid?: string | null }>(group: NetworkNameGroup<T>): string {
  const named = ssidKey(group.ssid)
  if (named) return named
  return (group.items[0]?.bssid ?? '').trim().toLowerCase()
}

export function baselineFor(claims: SiteClaim[], ssid: string): SecurityLabel | null {
  const key = ssidKey(ssid)
  if (!key) return null
  const matches = claims.filter((claim) => ssidKey(claim.ssid) === key)
  if (matches.length === 0) return null
  return strongestSecurity(matches.map((claim) => claim.baseline))
}

export function boundaryCenter(boundary: SiteBoundary): { lat: number; lon: number } | null {
  if (boundary.kind === 'radius') {
    if (!Number.isFinite(boundary.lat) || !Number.isFinite(boundary.lon)) return null
    return { lat: boundary.lat, lon: boundary.lon }
  }
  if (boundary.points.length === 0) return null
  const lat = boundary.points.reduce((sum, point) => sum + point.lat, 0) / boundary.points.length
  const lon = boundary.points.reduce((sum, point) => sum + point.lon, 0) / boundary.points.length
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  return { lat, lon }
}

export function pointInSite(lat: number, lon: number, boundary: SiteBoundary): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false
  if (boundary.kind === 'radius') {
    return haversineMeters(lat, lon, boundary.lat, boundary.lon) <= boundary.radiusM
  }
  return boundary.points.some((point) => haversineMeters(lat, lon, point.lat, point.lon) <= boundary.corridorM)
}

export function sitesForSighting<T extends { id: string; boundary: SiteBoundary }>(
  sites: readonly T[],
  sighting: { lat: number | null; lon: number | null; siteId?: string | null },
): T[] {
  if (sighting.lat == null || sighting.lon == null) return []
  const declared = typeof sighting.siteId === 'string' ? sighting.siteId.trim() : ''
  if (declared) {
    const site = sites.find((item) => item.id === declared)
    if (!site || !pointInSite(sighting.lat, sighting.lon, site.boundary)) return []
    return [site]
  }
  if (sites.length !== 1) return []
  const only = sites[0]
  if (!only || !pointInSite(sighting.lat, sighting.lon, only.boundary)) return []
  return [only]
}

export function thinWalk(points: SitePoint[]): SitePoint[] {
  const kept: SitePoint[] = []
  for (const point of points) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue
    if (point.lat < -90 || point.lat > 90 || point.lon < -180 || point.lon > 180) continue
    const last = kept[kept.length - 1]
    if (last && haversineMeters(last.lat, last.lon, point.lat, point.lon) < WALK_POINT_GAP_M) continue
    kept.push({ lat: point.lat, lon: point.lon })
    if (kept.length >= MAX_WALK_POINTS) break
  }
  return kept
}

export function walkBoundary(points: SitePoint[]): SiteBoundary | null {
  const thinned = thinWalk(points)
  if (thinned.length === 0) return null
  return { kind: 'walk', points: thinned, corridorM: SAME_PLACE_M }
}

export function siteDiff(site: SiteRecord): SiteDiff {
  const heard = site.lastWalk?.heard ?? []
  const bssidClaims = site.claims.filter((claim) => claim.bssid)
  const claimed = new Set(bssidClaims.map((claim) => claim.bssid))
  const heardIds = new Set(heard.map((beacon) => beacon.bssid))
  const heardNames = new Set(heard.map((beacon) => ssidKey(beacon.ssid)).filter((key) => key.length > 0))
  const heardAndExpected = heard.filter((beacon) => claimed.has(beacon.bssid))
  const heardNotListed = heard.filter((beacon) => !claimed.has(beacon.bssid))
  const expectedMissing = [
    ...bssidClaims.filter((claim) => claim.bssid && !heardIds.has(claim.bssid)),
    ...site.claims.filter((claim) => {
      if (claim.bssid) return false
      const key = ssidKey(claim.ssid)
      if (!key) return false
      if (bssidClaims.some((item) => ssidKey(item.ssid) === key)) return false
      return !heardNames.has(key)
    }),
  ]
  const securityChanges = heard.flatMap((beacon) => {
    const claimed = site.claims.find((claim) => claim.bssid === beacon.bssid)
    const baseline = claimed?.baseline ?? baselineFor(site.claims, beacon.ssid)
    if (!baseline || securityRank(beacon.security) >= securityRank(baseline)) return []
    return [{ beacon, baseline }]
  })
  return { heardAndExpected, heardNotListed, expectedMissing, securityChanges }
}

export function securityChangeText(change: SecurityChange): string {
  const name = change.beacon.ssid.trim() || 'Hidden network'
  if (change.beacon.security === 'open') return `${name} heard as open, baseline ${change.baseline}`
  if (change.beacon.security === 'wep') return `${name} heard as WEP, baseline ${change.baseline}`
  return `${name} heard as ${change.beacon.security}, weaker than ${change.baseline}`
}

function shortRadio(bssid: string): string {
  return bssid.replace(/:/g, '').slice(-4).toUpperCase()
}

export function siteFindings(site: SiteRecord, diff: SiteDiff = siteDiff(site)): SiteFinding[] {
  const findings: SiteFinding[] = []
  for (const beacon of diff.heardNotListed) {
    const name = beacon.ssid.trim() || `Hidden ${shortRadio(beacon.bssid)}`
    findings.push({
      site: site.name,
      kind: 'not_listed',
      label: `${name} is not on the list`,
      detail: beacon.bssid,
    })
  }
  for (const claim of diff.expectedMissing) {
    const name = claim.ssid.trim() || (claim.bssid ? `Radio ${shortRadio(claim.bssid)}` : 'Claimed network')
    findings.push({
      site: site.name,
      kind: 'missing',
      label: `${name} was expected and missing`,
      detail: claim.bssid ?? claim.ssid,
    })
  }
  for (const change of diff.securityChanges) {
    findings.push({
      site: site.name,
      kind: 'security',
      label: securityChangeText(change),
      detail: change.beacon.bssid,
    })
  }
  return findings
}

export function boundaryLabel(boundary: SiteBoundary, system: UnitSystem = 'metric'): string {
  if (boundary.kind === 'radius') return `Radius ${formatSpan(boundary.radiusM, system)}`
  return `Walk of ${boundary.points.length} point${boundary.points.length === 1 ? '' : 's'}`
}

const BSSID = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i
const EVENT_ADDRESS = /^[0-9a-z][0-9a-z:._-]{0,79}$/i
const SERVICE_UUID = /^[0-9a-f]{4,8}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOISE_QUIET_DBM = -90
const NOISE_BASELINE_MARGIN_DB = 6
const LOUD_RSSI_DBM = -70
const SNR_COLLAPSE_DB = 4
const MAX_CAPABILITIES = 400
const MAX_OUIS = 16
const MAX_ADVERTISER_CLAIMS = 100
const MAX_SERVICE_UUIDS = 8
const ALERT_KINDS = new Set<SiteAlertKind>(['evil_twin', 'channel', 'open', 'wep', 'open_network', 'unstable', 'fingerprint'])
const EVENT_KINDS = new Set<SiteEventKind>(['arrived', 'departed', 'evil_twin', 'channel', 'open', 'wep', 'unclaimed', 'open_network', 'interference', 'unstable', 'fingerprint', 'copied_name', 'new_advertiser', 'jam', 'intrusion'])
const REVIEW_KINDS = new Set<SiteEventKind>(['channel', 'interference', 'fingerprint', 'copied_name', 'new_advertiser', 'jam', 'intrusion'])

export function estimateArea(samples: RadioSample[]): RadioArea | null {
  if (samples.length < 2) return null
  const weights = samples.map((sample) => Math.max(1, sample.rssi + 100))
  const sum = weights.reduce((total, weight) => total + weight, 0)
  if (sum <= 0) return null
  const lat = samples.reduce((total, sample, index) => total + sample.lat * weights[index], 0) / sum
  const lon = samples.reduce((total, sample, index) => total + sample.lon * weights[index], 0) / sum
  const spread = samples.reduce((furthest, sample) => Math.max(furthest, haversineMeters(lat, lon, sample.lat, sample.lon)), 0)
  return { lat, lon, radiusM: Math.max(15, Math.round(spread)) }
}

export function radioAreas(sites: SiteRecord[]): { label: string; area: RadioArea }[] {
  return sites.flatMap((site) => (site.radios ?? []).flatMap((radio) => {
    if (!radio.area) return []
    const name = radio.ssid.trim() || radio.bssid
    return [{ label: `${site.name}: ${name}`, area: radio.area }]
  }))
}

export type SsidWalk = {
  heard?: readonly { ssid?: string }[] | null
  heardDevices?: readonly HeardAdvertiser[] | null
}

export function familiarSsid(walks: readonly SsidWalk[], ssid: string): boolean {
  const key = ssidKey(ssid)
  if (!key || walks.length === 0) return false
  let seen = 0
  for (const walk of walks) {
    if ((walk.heard ?? []).some((beacon) => ssidKey(beacon.ssid ?? '') === key)) seen += 1
  }
  return seen / walks.length > 0.5
}

export function walksBeforeSighting<T extends { startedAt: string }>(site: SiteRecord, at: string, walks: readonly T[]): T[] {
  const previous = site.lastWalk
  const seen = Date.parse(at)
  const gap = !previous || !Number.isFinite(seen) || seen - Date.parse(previous.walkedAt) > SITE_WALK_GAP_MS
  if (gap || !previous) return [...walks]
  return walks.filter((walk) => walk.startedAt !== previous.startedAt)
}

export interface ArrivalNotice {
  kind: 'evil_twin' | 'new'
  ssid: string
  site: string
}

export function arrivalNotice(input: {
  ssids: readonly string[]
  bssids: readonly string[]
  sites: readonly SiteRecord[]
  walksBySite: ReadonlyMap<string, readonly SsidWalk[]>
  lat: number | null
  lon: number | null
}): ArrivalNotice | null {
  if (input.lat == null || input.lon == null) return null
  const names = input.ssids.map((ssid) => ssid.trim()).filter((ssid) => ssid.length > 0)
  if (names.length === 0) return null
  const inside = input.sites.filter((site) => pointInSite(input.lat as number, input.lon as number, site.boundary))
  if (inside.length === 0) return null
  const bssids = input.bssids.map((bssid) => bssid.trim().toLowerCase())
  for (const site of inside) {
    for (const ssid of names) {
      for (const bssid of bssids) {
        if (isEvilTwinRadio(site.claims, bssid, ssid)) return { kind: 'evil_twin', ssid, site: site.name }
      }
    }
  }
  for (const site of inside) {
    for (const ssid of names) {
      if (knownAtSite(site, bssids, ssid)) continue
      if (!familiarSsid(input.walksBySite.get(site.id) ?? [], ssid)) return { kind: 'new', ssid, site: site.name }
    }
  }
  return null
}

function knownAtSite(site: SiteRecord, bssids: readonly string[], ssid: string): boolean {
  if (bssids.length === 0) return false
  const radios = site.radios ?? []
  const key = ssidKey(ssid)
  return bssids.every((bssid) => radios.some((radio) => {
    if (radio.bssid === bssid) return true
    return key.length > 0 && ssidKey(radio.ssid) === key && sameRouter(radio.bssid, bssid)
  }))
}

export function observeSite(
  site: SiteRecord,
  sighting: SiteSighting,
  priorWalks: readonly SsidWalk[] = [],
): SiteRecord {
  if (sighting.lat == null || sighting.lon == null) return site
  if (!pointInSite(sighting.lat, sighting.lon, site.boundary)) return site
  const at = new Date(sighting.at)
  if (Number.isNaN(at.getTime())) return site
  const atIso = at.toISOString()
  const previous = site.lastWalk
  const gap = !previous || at.getTime() - Date.parse(previous.walkedAt) > SITE_WALK_GAP_MS
  let radios = site.radios ?? []
  let events = site.events ?? []
  let noiseBaseline = site.noiseBaselineDbm ?? null
  let walkNoiseDbm = gap ? null : site.walkNoiseDbm ?? null
  let walkNoiseHigh = gap ? false : site.walkNoiseHigh === true
  let jamStreak = gap ? 0 : site.jamStreak ?? 0
  let jamBand: RadioBand | null = gap ? null : site.jamBand ?? null
  let jamChannel: number | null = gap ? null : site.jamChannel ?? null
  let jamNoted = gap ? false : site.jamNoted === true
  if (gap && previous) {
    if (site.walkNoiseHigh !== true && site.walkNoiseDbm != null && site.walkNoiseDbm <= NOISE_QUIET_DBM) {
      noiseBaseline = site.walkNoiseDbm
    }
    const closed = closeWalk(radios, events, previous, atIso, site.claims)
    radios = closed.radios
    events = closed.events
  }
  const walkStarted = gap || !previous ? atIso : previous.startedAt
  for (const beacon of sighting.heard) {
    const applied = applyBeacon(radios, events, site.claims, beacon, atIso, sighting.lat, sighting.lon, priorWalks, walkStarted)
    radios = applied.radios
    events = applied.events
  }
  const noise = sighting.noise ?? null
  if (noise && noiseIsHigh(noise.noiseDbm, noiseBaseline)) {
    walkNoiseHigh = true
    const sameTune = jamBand === noise.band && jamChannel === noise.channel
    if (sameTune) jamStreak += 1
    else {
      jamStreak = 1
      jamBand = noise.band
      jamChannel = noise.channel
      jamNoted = false
    }
  } else if (noise) {
    jamStreak = 0
    jamBand = null
    jamChannel = null
    jamNoted = false
  } else {
    jamStreak = 0
    jamBand = null
    jamChannel = null
  }
  if (noise) walkNoiseDbm = walkNoiseDbm == null ? noise.noiseDbm : Math.max(walkNoiseDbm, noise.noiseDbm)
  if (noise && jamStreak >= 2 && !jamNoted) {
    const affected = jammedRadios(radios, site.claims, sighting.heard, noise)
    if (affected.length >= 2) {
      const earlier = gap ? [] : previous?.heardDevices ?? []
      const quietAdvertisers = noise.band === '2.4' ? quietNames(earlier, sighting.heardDevices) : []
      const lead = affected[0]
      events = pushEvent(events, {
        kind: 'jam',
        severity: 'review',
        at: atIso,
        bssid: lead.bssid,
        ssid: lead.ssid,
        channel: noise.channel,
        detail: jamDetail(noise, affected, quietAdvertisers),
        episode: atIso,
      })
      jamNoted = true
    }
  }
  events = noteCopiedNames(events, site.advertiserClaims ?? [], sighting.heardDevices, atIso, walkStarted)
  const currentDevices = gap ? [] : previous?.heardDevices ?? []
  events = noteNewAdvertisers(events, site.advertiserClaims ?? [], sighting.heardDevices, currentDevices, priorWalks, atIso, walkStarted)
  const heard = gap ? mergeBeacons([], sighting.heard) : mergeBeacons(previous.heard, sighting.heard)
  const heardDevices = gap ? mergeAdvertisers([], sighting.heardDevices) : mergeAdvertisers(previous.heardDevices, sighting.heardDevices)
  const lastWalk: SiteWalk = {
    startedAt: walkStarted,
    walkedAt: atIso,
    heard,
    heardDevices,
  }
  return {
    ...site,
    lastWalk,
    radios,
    events,
    noiseBaselineDbm: noiseBaseline,
    walkNoiseDbm,
    walkNoiseHigh,
    jamStreak,
    jamBand,
    jamChannel,
    jamNoted,
  }
}

export function reviewSiteEvents(site: SiteRecord, since: string | null): SiteEvent[] {
  const claimed = new Set(site.claims.flatMap((claim) => claim.bssid ? [claim.bssid] : []))
  const sinceMs = since ? Date.parse(since) : Number.NaN
  return (site.events ?? []).filter((event) => {
    if (Number.isFinite(sinceMs) && Date.parse(event.at) <= sinceMs) return false
    if (event.severity === 'critical') return true
    if (REVIEW_KINDS.has(event.kind)) return true
    if (event.kind === 'arrived') {
      const radio = (site.radios ?? []).find((item) => item.bssid === event.bssid)
      const first = !radio || radio.firstSeen === event.at
      if (first && claimed.has(event.bssid)) return false
      return true
    }
    if (event.kind === 'departed') return claimed.has(event.bssid)
    return false
  })
}

export function evilTwinNotices(before: SiteRecord, after: SiteRecord): EvilTwinNotice[] {
  const prior = new Set((before.events ?? []).map(eventIdentity))
  return (after.events ?? []).flatMap((event) => {
    if (event.kind !== 'evil_twin' || prior.has(eventIdentity(event))) return []
    return [{ site: after.name, ssid: event.ssid, bssid: event.bssid, detail: event.detail }]
  })
}

export function newAdvertiserNotices(before: SiteRecord, after: SiteRecord): NewAdvertiserNotice[] {
  const prior = new Set((before.events ?? []).map(eventIdentity))
  return (after.events ?? []).flatMap((event) => {
    if (event.kind !== 'new_advertiser' || prior.has(eventIdentity(event))) return []
    return [{ site: after.name, name: event.ssid, address: event.bssid }]
  })
}

function eventIdentity(event: SiteEvent): string {
  return `${event.kind}:${event.bssid}:${event.episode}`
}

export function freshSiteEvents(before: SiteRecord, after: SiteRecord): SiteEvent[] {
  const prior = new Set((before.events ?? []).map(eventIdentity))
  return (after.events ?? []).filter((event) => !prior.has(eventIdentity(event)))
}

let pushedEvents: SiteEvent[] | null = null

export function takePushedEvents<T>(run: () => T): { value: T; events: SiteEvent[] } {
  const events: SiteEvent[] = []
  const previous = pushedEvents
  pushedEvents = events
  try {
    return { value: run(), events }
  } finally {
    pushedEvents = previous
  }
}

function radioChannel(radio: SiteRadio): number | null {
  return asChannel(radio.channel) ?? asChannel(radio.baselineChannel)
}

function heardChannel(walk: SiteWalk, channel: number): boolean {
  return walk.heard.some((beacon) => asChannel(beacon.channel) === channel)
}

function heardOtherChannel(walk: SiteWalk, channel: number): boolean {
  return walk.heard.some((beacon) => {
    const heard = asChannel(beacon.channel)
    return heard != null && heard !== channel
  })
}

function sharesChannel(radios: readonly SiteRadio[], radio: SiteRadio, channel: number): boolean {
  return radios.some((other) => other.bssid !== radio.bssid && !other.departedAt && radioChannel(other) === channel)
}

function withoutUnstable(alerts: SiteAlert[]): SiteAlert[] {
  return alerts.filter((alert) => alert.kind !== 'unstable')
}

function resetWalk(radio: SiteRadio, patch: Partial<SiteRadio> = {}): SiteRadio {
  return {
    ...radio,
    ...patch,
    walkHits: 0,
    walkSeenAt: null,
    walkChannel: null,
    walkChannelChanges: 0,
    walkLoud: false,
    alerts: withoutUnstable(patch.alerts ?? radio.alerts),
  }
}

function closeWalk(
  radios: SiteRadio[],
  events: SiteEvent[],
  walk: SiteWalk,
  at: string,
  claims: SiteClaim[],
): { radios: SiteRadio[]; events: SiteEvent[] } {
  const heardIds = new Set(walk.heard.map((beacon) => beacon.bssid.trim().toLowerCase()))
  const claimed = new Set(claims.flatMap((claim) => claim.bssid ? [claim.bssid.trim().toLowerCase()] : []))
  const noted = new Set<number>()
  let nextEvents = events
  const nextRadios = radios.map((radio) => {
    if (radio.departedAt) return resetWalk(radio)
    if (heardIds.has(radio.bssid)) return resetWalk(radio, { misses: 0, channelQuiet: false })
    const channel = radioChannel(radio)
    const quietShared = channel != null
      && claimed.has(radio.bssid)
      && sharesChannel(radios, radio, channel)
      && !heardChannel(walk, channel)
      && heardOtherChannel(walk, channel)
    if (quietShared) {
      if (!radio.channelQuiet && !noted.has(channel)) {
        noted.add(channel)
        const name = radio.ssid.trim() || 'Claimed radio'
        nextEvents = pushEvent(nextEvents, {
          kind: 'interference',
          severity: 'review',
          at,
          bssid: radio.bssid,
          ssid: radio.ssid,
          channel,
          detail: `${name} was missing on channel ${channel} while other channels were heard`,
          episode: at,
        })
      }
      return resetWalk(radio, { channelQuiet: true })
    }
    const misses = radio.misses + 1
    const channelHeard = channel != null && heardChannel(walk, channel)
    if (misses < 2) return resetWalk(radio, { misses, channelQuiet: channelHeard ? false : radio.channelQuiet === true })
    nextEvents = pushEvent(nextEvents, {
      kind: 'departed',
      severity: 'review',
      at,
      bssid: radio.bssid,
      ssid: radio.ssid,
      channel: radio.channel,
      detail: `Last heard ${radio.lastSeen}`,
      episode: at,
    })
    return resetWalk(radio, { misses, departedAt: radio.lastSeen, alerts: [], channelQuiet: false })
  })
  return { radios: nextRadios, events: nextEvents }
}

function trackWalk(existing: SiteRadio | undefined, channel: number | null, at: string): Pick<SiteRadio, 'walkHits' | 'walkSeenAt' | 'walkChannel' | 'walkChannelChanges'> {
  if (!existing || existing.departedAt) {
    return { walkHits: 1, walkSeenAt: at, walkChannel: channel, walkChannelChanges: 0 }
  }
  const already = existing.walkSeenAt === at
  const walkHits = already ? existing.walkHits ?? 0 : (existing.walkHits ?? 0) + 1
  let walkChannel = existing.walkChannel ?? null
  let walkChannelChanges = existing.walkChannelChanges ?? 0
  if (!already && channel != null) {
    if (walkChannel != null && channel !== walkChannel) walkChannelChanges += 1
    walkChannel = channel
  }
  return { walkHits, walkSeenAt: at, walkChannel, walkChannelChanges }
}

function knownBeforeWalk(existing: SiteRadio | undefined, walkStarted: string): boolean {
  if (!existing) return false
  const first = Date.parse(existing.firstSeen)
  const start = Date.parse(walkStarted)
  return Number.isFinite(first) && Number.isFinite(start) && first < start
}

function walkIsStarting(existing: SiteRadio): boolean {
  return Boolean(existing.departedAt) || !existing.walkSeenAt
}

function heldHearing(existing: SiteRadio, starting: boolean): { ssid: string; channel: number | null; security: SecurityLabel } {
  if (!starting && existing.heldSecurity) {
    return {
      ssid: existing.heldSsid ?? existing.ssid,
      channel: existing.heldChannel ?? null,
      security: existing.heldSecurity,
    }
  }
  return { ssid: existing.ssid, channel: existing.channel, security: existing.security }
}

function hearingMatches(
  held: { ssid: string; channel: number | null; security: SecurityLabel },
  ssid: string,
  channel: number | null,
  security: SecurityLabel,
): boolean {
  const name = ssid || held.ssid
  if (ssidKey(name) !== ssidKey(held.ssid)) return false
  if (channel != null && channel !== held.channel) return false
  return security === held.security
}

function applyBeacon(
  radios: SiteRadio[],
  events: SiteEvent[],
  claims: SiteClaim[],
  beacon: HeardBeacon,
  at: string,
  lat: number | null,
  lon: number | null,
  priorWalks: readonly SsidWalk[],
  walkStarted: string,
): { radios: SiteRadio[]; events: SiteEvent[] } {
  const bssid = beacon.bssid.trim().toLowerCase()
  if (!BSSID.test(bssid)) return { radios, events }
  const channel = asChannel(beacon.channel)
  const ssid = beacon.ssid.trim()
  const claimed = claims.some((claim) => claim.bssid === bssid)
  const existing = radios.find((radio) => radio.bssid === bssid)
  const bandAlreadyHeard = siblingBand(radios, bssid, ssid)
  const firstAppearance = !existing && !bandAlreadyHeard
  const known = knownBeforeWalk(existing, walkStarted)
  const held = existing && known ? heldHearing(existing, walkIsStarting(existing)) : null
  const quietRepeat = held != null && hearingMatches(held, ssid, channel, beacon.security)
  const tracked = trackWalk(existing, channel, at)
  let radio: SiteRadio
  let nextEvents = events
  if (!existing) {
    radio = {
      bssid,
      ssid,
      channel,
      security: beacon.security,
      firstSeen: at,
      lastSeen: at,
      baselineChannel: channel,
      misses: 0,
      departedAt: null,
      alerts: [],
      channelQuiet: false,
      ...tracked,
    }
    if (firstAppearance) {
      nextEvents = pushEvent(nextEvents, {
        kind: 'arrived',
        severity: 'review',
        at,
        bssid,
        ssid,
        channel,
        detail: 'First heard at this site',
        episode: at,
      })
    }
  } else if (existing.departedAt) {
    radio = {
      ...existing,
      ssid: ssid || existing.ssid,
      channel: channel ?? existing.channel,
      security: beacon.security,
      lastSeen: at,
      misses: 0,
      departedAt: null,
      baselineChannel: existing.baselineChannel ?? channel,
      alerts: withoutUnstable(existing.alerts),
      channelQuiet: false,
      ...tracked,
    }
    if (claimed) {
      nextEvents = pushEvent(nextEvents, {
        kind: 'arrived',
        severity: 'review',
        at,
        bssid,
        ssid: radio.ssid,
        channel: radio.channel,
        detail: 'Heard again after leaving',
        episode: at,
      })
    }
  } else {
    radio = {
      ...existing,
      ssid: ssid || existing.ssid,
      channel: channel ?? existing.channel,
      security: beacon.security,
      lastSeen: at,
      misses: 0,
      baselineChannel: existing.baselineChannel ?? channel ?? existing.channel,
      channelQuiet: false,
      ...tracked,
    }
  }
  if (held) radio = { ...radio, heldSsid: held.ssid, heldChannel: held.channel, heldSecurity: held.security }
  radio = noteHearing(radio, beacon)
  const ssidClaimed = Boolean(ssid) && claims.some((claim) => ssidKey(claim.ssid) === ssidKey(ssid))
  if (
    !quietRepeat
    && (radio.walkHits ?? 0) >= 2
    && ssid
    && !ssidClaimed
    && !claimed
    && !familiarSsid(priorWalks, ssid)
    && !unclaimedAnnounced(nextEvents, bssid, ssid)
  ) {
    nextEvents = pushEvent(nextEvents, {
      kind: 'unclaimed',
      severity: 'critical',
      at,
      bssid,
      ssid,
      channel,
      detail: `${ssid} is a new SSID at this site and is not on the claim list`,
      episode: at,
    })
  }
  const suppressOpenNetwork = quietRepeat || openNetworkAnnounced(nextEvents, bssid, ssid) || Boolean(existing?.departedAt) || (!existing && bandAlreadyHeard)
  const synced = syncCritical(radio, nextEvents, claims, beacon, channel, at, priorWalks, suppressOpenNetwork, (radio.walkHits ?? 0) >= 2, quietRepeat)
  const sampled = rememberSample(synced.radio, claims, at, lat, lon, beacon.rssi)
  return { radios: writeRadio(radios, sampled), events: synced.events }
}

function rememberSample(
  radio: SiteRadio,
  claims: SiteClaim[],
  at: string,
  lat: number | null,
  lon: number | null,
  rssi: number | null | undefined,
): SiteRadio {
  const claimed = claims.some((claim) => claim.bssid === radio.bssid)
  if (claimed || lat == null || lon == null || rssi == null || !Number.isFinite(rssi)) return radio
  const samples = [...(radio.samples ?? []), { at, lat, lon, rssi }].slice(-12)
  return { ...radio, samples, area: estimateArea(samples) }
}

function openNetworkAnnounced(events: readonly SiteEvent[], bssid: string, ssid: string): boolean {
  return announced(events, 'open_network', bssid, ssid)
}

function unclaimedAnnounced(events: readonly SiteEvent[], bssid: string, ssid: string): boolean {
  return announced(events, 'unclaimed', bssid, ssid)
}

function announced(events: readonly SiteEvent[], kind: 'open_network' | 'unclaimed', bssid: string, ssid: string): boolean {
  const key = ssidKey(ssid)
  return events.some((event) => {
    if (event.kind !== kind) return false
    if (event.bssid === bssid) return true
    return key.length > 0 && ssidKey(event.ssid) === key && sameRouter(event.bssid, bssid)
  })
}

function siblingBand(radios: readonly SiteRadio[], bssid: string, ssid: string): boolean {
  const key = ssidKey(ssid)
  if (!key) return false
  return radios.some((radio) => radio.bssid !== bssid && ssidKey(radio.ssid) === key && sameRouter(radio.bssid, bssid))
}

function isEvilTwinRadio(claims: readonly SiteClaim[], bssid: string, ssid: string): boolean {
  const owned = claimedBssids(claims, ssid)
  if (!owned) return false
  const id = bssid.trim().toLowerCase()
  return !owned.some((claimed) => claimed === id || sameRouter(claimed, id))
}

export interface QuietMark {
  tag: string
  detail: string
}

/** Review marks for a Wi-Fi radio that has left the sweep. These reuse the claim checks. They do not add a new observation. */
export function quietWifiMarks(input: {
  ssids: readonly string[]
  bssids: readonly string[]
  security: SecurityLabel
  claims: readonly SiteClaim[]
}): QuietMark[] {
  const names = input.ssids.map((ssid) => ssid.trim()).filter((ssid) => ssid.length > 0)
  const ids = input.bssids.map((bssid) => bssid.trim().toLowerCase()).filter((bssid) => bssid.length > 0)
  const marks: QuietMark[] = []
  if (names.some((name) => ids.some((id) => isEvilTwinRadio(input.claims, id, name)))) {
    marks.push({
      tag: 'unclaimed name',
      detail: 'Same name as a claimed radio, on a radio that is not claimed.',
    })
  }
  if (input.security === 'open') marks.push({ tag: 'open', detail: 'Open network.' })
  else if (input.security === 'wep') marks.push({ tag: 'WEP', detail: 'WEP.' })
  else if (ids.some((id) => input.claims.some((claim) => {
    if (!claim.bssid) return false
    const claimed = claim.bssid.trim().toLowerCase()
    if (claimed !== id && !sameRouter(claimed, id)) return false
    return SECURITY_RANK[input.security] < SECURITY_RANK[claim.baseline]
  }))) {
    marks.push({ tag: 'weaker', detail: 'Weaker than the claimed baseline.' })
  }
  return marks
}

/** Review mark for a Bluetooth advertiser that has left the sweep. A matching owned address is not a copy. */
export function quietBluetoothMarks(input: {
  names: readonly string[]
  addresses: readonly string[]
  claims: readonly AdvertiserClaim[]
}): QuietMark[] {
  const names = new Set(input.names.map((name) => name.trim().toLowerCase()).filter((name) => name.length > 0))
  if (names.size === 0) return []
  const ids = new Set(input.addresses.map((address) => address.trim().toLowerCase()).filter((address) => address.length > 0))
  const copied = input.claims.some((claim) => {
    const name = claim.name.trim().toLowerCase()
    const address = claim.address?.trim().toLowerCase() ?? ''
    return names.has(name) && address.length > 0 && !ids.has(address)
  })
  if (!copied) return []
  return [{
    tag: 'copied name',
    detail: 'A claimed name from another advertiser. This is not proof of the device.',
  }]
}

function syncCritical(
  radio: SiteRadio,
  events: SiteEvent[],
  claims: SiteClaim[],
  beacon: HeardBeacon,
  channel: number | null,
  at: string,
  priorWalks: readonly SsidWalk[],
  suppressOpenNetwork: boolean,
  confirmed: boolean,
  quietRepeat: boolean,
): { radio: SiteRadio; events: SiteEvent[] } {
  let next = quietRepeat
    ? { radio, events }
    : syncAlert(radio, events, 'evil_twin', confirmed && isEvilTwinRadio(claims, radio.bssid, beacon.ssid), at, channel, `${radio.ssid || 'Network'} heard on a radio that is not claimed`)
  const claimed = claims.some((claim) => claim.bssid === radio.bssid)
  if (next.radio.baselineChannel == null && (channel ?? next.radio.channel) != null) {
    next = { ...next, radio: { ...next.radio, baselineChannel: channel ?? next.radio.channel } }
  }
  if (!quietRepeat) {
    const baselineChannel = next.radio.baselineChannel
    const shifted = baselineChannel != null && channel != null && channel !== baselineChannel
    const channelDetail = claimed
      ? `${radio.ssid || 'Claimed radio'} heard on channel ${channel}, baseline ${baselineChannel}`
      : `${radio.ssid || 'Unclaimed radio'} moved from channel ${baselineChannel} to channel ${channel}`
    next = syncAlert(next.radio, next.events, 'channel', shifted, at, channel, channelDetail, claimed ? 'critical' : 'review')
    const hopName = radio.ssid.trim() || 'Claimed radio'
    const hopAgain = claimed && (next.radio.walkChannelChanges ?? 0) >= 2
    next = syncAlert(next.radio, next.events, 'unstable', hopAgain, at, channel, `${hopName} heard on a new channel again this walk`)
    const baseline = claimBaseline(claims, beacon)
    const weaker = baseline != null && securityRank(beacon.security) < securityRank(baseline)
    next = syncAlert(next.radio, next.events, 'open', confirmed && weaker && beacon.security === 'open', at, channel, `${radio.ssid || 'Hidden network'} heard as open, baseline ${baseline}`)
    next = syncAlert(next.radio, next.events, 'wep', confirmed && weaker && beacon.security === 'wep', at, channel, `${radio.ssid || 'Hidden network'} heard as WEP, baseline ${baseline}`)
    const rawName = (radio.ssid || beacon.ssid).trim()
    const openName = rawName || 'Hidden network'
    const openAppeared = !suppressOpenNetwork && !claimed && baseline == null && (beacon.security === 'open' || beacon.security === 'owe') && !familiarSsid(priorWalks, rawName)
    next = syncAlert(next.radio, next.events, 'open_network', confirmed && openAppeared, at, channel, `${openName} appeared as an open network inside this site`)
  }
  return noteFingerprint(next.radio, next.events, claims, beacon, channel, at, confirmed)
}

function noteHearing(radio: SiteRadio, beacon: HeardBeacon): SiteRadio {
  const band = asBand(beacon.band) ?? radio.band ?? bandFromChannel(asChannel(beacon.channel) ?? radio.channel)
  const rssi = finiteRssi(beacon.rssi)
  const loud = radio.walkLoud === true || (rssi != null && rssi >= LOUD_RSSI_DBM)
  return {
    ...radio,
    ...(band ? { band } : {}),
    ...(rssi != null ? { lastRssi: rssi } : {}),
    walkLoud: loud,
  }
}

function noteFingerprint(
  radio: SiteRadio,
  events: SiteEvent[],
  claims: SiteClaim[],
  beacon: HeardBeacon,
  channel: number | null,
  at: string,
  confirmed: boolean,
): { radio: SiteRadio; events: SiteEvent[] } {
  const claim = claims.find((item) => item.bssid === radio.bssid)
  if (!claim) return { radio, events }
  const heard = heardFingerprint(beacon)
  const claimPrint = explicitClaimFingerprint(claim)
  const stored = claimPrint ?? radio.fingerprint ?? null
  const mismatch = confirmed && stored != null && fingerprintDiffers(stored, heard)
  const name = cleanLabel(radio.ssid.trim() || 'Claimed radio', 80)
  const synced = syncAlert(
    radio,
    events,
    'fingerprint',
    mismatch,
    at,
    channel,
    `${name} no longer matches the stored fingerprint. The observer did not join the radio and did not test the password.`,
    'review',
  )
  if (claimPrint) return synced
  return { radio: { ...synced.radio, fingerprint: mergeLearned(radio.fingerprint ?? null, heard) }, events: synced.events }
}

function heardFingerprint(beacon: HeardBeacon): BeaconFingerprint {
  return {
    security: beacon.security,
    capabilities: beacon.capabilities == null ? null : normalizeCapabilities(beacon.capabilities),
    vendorOuis: beacon.vendorOuis == null ? null : normalizeOuis(beacon.vendorOuis),
  }
}

function explicitClaimFingerprint(claim: SiteClaim): BeaconFingerprint | null {
  if (claim.capabilities == null && claim.vendorOuis == null) return null
  return {
    security: claim.baseline,
    capabilities: normalizeCapabilities(claim.capabilities ?? ''),
    vendorOuis: normalizeOuis(claim.vendorOuis ?? []),
  }
}

function mergeLearned(stored: BeaconFingerprint | null, heard: BeaconFingerprint): BeaconFingerprint {
  return {
    security: stored?.security ?? heard.security,
    capabilities: stored?.capabilities ?? heard.capabilities,
    vendorOuis: stored?.vendorOuis ?? heard.vendorOuis,
  }
}

function fingerprintDiffers(stored: BeaconFingerprint, heard: BeaconFingerprint): boolean {
  if (heard.security !== stored.security) return true
  if (heard.capabilities != null && stored.capabilities != null && heard.capabilities !== stored.capabilities) return true
  if (heard.vendorOuis != null && stored.vendorOuis != null && !sameOuis(stored.vendorOuis, heard.vendorOuis)) return true
  return false
}

function sameOuis(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const other = new Set(right)
  return left.every((item) => other.has(item))
}

function noiseIsHigh(noiseDbm: number, baseline: number | null): boolean {
  if (baseline == null || !Number.isFinite(baseline)) return noiseDbm > NOISE_QUIET_DBM
  return noiseDbm > baseline + NOISE_BASELINE_MARGIN_DB
}

function jammedRadios(radios: readonly SiteRadio[], claims: readonly SiteClaim[], heard: readonly HeardBeacon[], noise: InterfaceNoise): SiteRadio[] {
  const claimed = new Set(claims.flatMap((claim) => claim.bssid ? [claim.bssid] : []))
  const byId = new Map(heard.map((beacon) => [beacon.bssid.trim().toLowerCase(), beacon]))
  return radios.filter((radio) => {
    if (radio.departedAt || !claimed.has(radio.bssid) || radio.walkLoud !== true) return false
    const band = radio.band ?? bandFromChannel(radio.channel)
    if (band !== noise.band) return false
    const beacon = byId.get(radio.bssid)
    if (!beacon) return true
    const rssi = finiteRssi(beacon.rssi)
    return rssi != null && rssi <= noise.noiseDbm + SNR_COLLAPSE_DB
  })
}

function quietNames(earlier: readonly HeardAdvertiser[], current: readonly HeardAdvertiser[]): string[] {
  const now = new Set(current.map((device) => device.address.trim().toLowerCase()))
  const names: string[] = []
  const seen = new Set<string>()
  for (const device of earlier) {
    const address = device.address.trim().toLowerCase()
    if (!address || now.has(address) || seen.has(address)) continue
    seen.add(address)
    const name = cleanLabel(device.name ?? '', 40)
    if (!name) continue
    names.push(name)
    if (names.length >= 5) break
  }
  return names
}

function jamDetail(noise: InterfaceNoise, radios: readonly SiteRadio[], quietAdvertisers: readonly string[]): string {
  const names = radios.map((radio) => cleanLabel(radio.ssid.trim() || radio.bssid, 40)).slice(0, 4).join(', ')
  const where = noise.channel == null ? 'the tuned channel' : `channel ${noise.channel}`
  let text = `Noise ${Math.round(noise.noiseDbm)} dBm on ${where}. ${names} dropped. A microwave, a crowded channel, or powered-off radios can look the same.`
  if (quietAdvertisers.length > 0) {
    text += ` Advertisers quiet since earlier in this walk: ${quietAdvertisers.join(', ')}.`
  }
  return text.slice(0, 400)
}

function advertiserKey(device: HeardAdvertiser): string | null {
  const address = eventAddress(device.address)
  if (!address) return null
  const name = cleanLabel(device.name ?? '', 80)
  if (name) return `name:${ssidKey(name)}`
  if (device.addressType === 'public') return `addr:${address}`
  return null
}

function advertiserKnown(devices: readonly HeardAdvertiser[], key: string): boolean {
  return devices.some((device) => advertiserKey(device) === key)
}

function claimCoversAdvertiser(claims: readonly AdvertiserClaim[], device: HeardAdvertiser, key: string): boolean {
  const address = eventAddress(device.address) ?? ''
  return claims.some((claim) => {
    const claimName = ssidKey(cleanLabel(claim.name, 80))
    const claimAddress = claim.address ? eventAddress(claim.address) ?? '' : ''
    if (key.startsWith('name:')) return claimName.length > 0 && `name:${claimName}` === key
    return claimAddress.length > 0 && claimAddress === address
  })
}

function newAdvertiserAnnounced(events: readonly SiteEvent[], key: string): boolean {
  return events.some((event) => {
    if (event.kind !== 'new_advertiser') return false
    if (key.startsWith('name:')) return `name:${ssidKey(event.ssid)}` === key
    return event.ssid.trim().length === 0 && `addr:${event.bssid}` === key
  })
}

function noteNewAdvertisers(
  events: SiteEvent[],
  claims: readonly AdvertiserClaim[],
  incoming: readonly HeardAdvertiser[],
  currentWalk: readonly HeardAdvertiser[],
  priorWalks: readonly SsidWalk[],
  at: string,
  walkStarted: string,
): SiteEvent[] {
  if (priorWalks.length === 0) return events
  let next = events
  const seen = new Set<string>()
  for (const device of incoming) {
    const key = advertiserKey(device)
    const address = eventAddress(device.address)
    if (!key || !address || seen.has(key)) continue
    seen.add(key)
    if (claimCoversAdvertiser(claims, device, key)) continue
    if (priorWalks.some((walk) => advertiserKnown(walk.heardDevices ?? [], key))) continue
    if (newAdvertiserAnnounced(next, key)) continue
    if (!advertiserKnown(currentWalk, key)) continue
    const name = key.startsWith('name:') ? cleanLabel(device.name ?? '', 80) : ''
    next = pushEvent(next, {
      kind: 'new_advertiser',
      severity: 'review',
      at,
      bssid: address,
      ssid: name,
      channel: null,
      detail: name
        ? `${name} is a new Bluetooth advertiser at this site`.slice(0, 400)
        : 'A new unnamed Bluetooth advertiser was heard at this site',
      episode: walkStarted,
    })
  }
  return next
}

function noteCopiedNames(
  events: SiteEvent[],
  claims: readonly AdvertiserClaim[],
  incoming: readonly HeardAdvertiser[],
  at: string,
  walkStarted: string,
): SiteEvent[] {
  let next = events
  const counts = new Map<string, { count: number; random: boolean }>()
  for (const device of incoming) {
    const address = device.address.trim().toLowerCase()
    if (!address) continue
    const prior = counts.get(address) ?? { count: 0, random: true }
    counts.set(address, { count: prior.count + 1, random: prior.random && device.addressType !== 'public' })
  }
  for (const [address, seen] of counts) {
    if (seen.count < 2 || seen.random) continue
    const id = eventAddress(address)
    if (!id || copiedAlready(next, id, '', walkStarted)) continue
    next = pushEvent(next, {
      kind: 'copied_name',
      severity: 'review',
      at,
      bssid: id,
      ssid: '',
      channel: null,
      detail: `Public address ${id} was advertised more than once in this sweep. This is a copied address, not proof of a device.`,
      episode: at,
    })
  }
  for (const claim of claims) {
    const name = cleanLabel(claim.name, 80)
    const key = ssidKey(name)
    if (!key) continue
    const matches = incoming.filter((device) => ssidKey(device.name ?? '') === key)
    if (claim.random === false && claim.address) {
      const owned = claim.address.trim().toLowerCase()
      const other = matches.find((device) => device.address.trim().toLowerCase() !== owned)
      if (!other) continue
      const id = eventAddress(other.address) ?? eventAddress(owned)
      if (!id || copiedAlready(next, id, name, walkStarted)) continue
      next = pushEvent(next, {
        kind: 'copied_name',
        severity: 'review',
        at,
        bssid: id,
        ssid: name,
        channel: null,
        detail: `${name} was heard from another advertiser. This is a copied name, not proof of the device.`.slice(0, 400),
        episode: at,
      })
      continue
    }
    const addresses = new Set(matches.map((device) => device.address.trim().toLowerCase()).filter((address) => address.length > 0))
    if (addresses.size < 2) continue
    const id = eventAddress([...addresses][0] ?? '')
    if (!id || copiedAlready(next, id, name, walkStarted)) continue
    next = pushEvent(next, {
      kind: 'copied_name',
      severity: 'review',
      at,
      bssid: id,
      ssid: name,
      channel: null,
      detail: `${name} was heard from more than one advertiser in this sweep. This is a copied name, not proof of the device.`.slice(0, 400),
      episode: at,
    })
  }
  return next
}

function copiedAlready(events: readonly SiteEvent[], bssid: string, ssid: string, walkStarted: string): boolean {
  const start = Date.parse(walkStarted)
  return events.some((event) => {
    if (event.kind !== 'copied_name' || event.bssid !== bssid || event.ssid !== ssid) return false
    const at = Date.parse(event.at)
    return Number.isFinite(start) && Number.isFinite(at) && at >= start
  })
}

function claimedBssids(claims: readonly SiteClaim[], ssid: string): string[] | null {
  const key = ssidKey(ssid)
  if (!key) return null
  const matches = claims.flatMap((claim) => ssidKey(claim.ssid) === key && claim.bssid ? [claim.bssid] : [])
  return matches.length > 0 ? matches : null
}

function claimBaseline(claims: SiteClaim[], beacon: HeardBeacon): SecurityLabel | null {
  const claimed = claims.find((claim) => claim.bssid === beacon.bssid.trim().toLowerCase())
  if (claimed) return claimed.baseline
  return baselineFor(claims, beacon.ssid)
}

function syncAlert(
  radio: SiteRadio,
  events: SiteEvent[],
  kind: SiteAlertKind,
  active: boolean,
  at: string,
  channel: number | null,
  detail: string,
  severity: SiteSeverity = 'critical',
): { radio: SiteRadio; events: SiteEvent[] } {
  const open = radio.alerts.some((alert) => alert.kind === kind)
  if (active) {
    if (open) return { radio, events }
    return {
      radio: { ...radio, alerts: [...radio.alerts, { kind, episode: at }] },
      events: pushEvent(events, {
        kind,
        severity,
        at,
        bssid: radio.bssid,
        ssid: radio.ssid,
        channel,
        detail,
        episode: at,
      }),
    }
  }
  if (!open) return { radio, events }
  return { radio: { ...radio, alerts: radio.alerts.filter((alert) => alert.kind !== kind) }, events }
}

function writeRadio(radios: SiteRadio[], radio: SiteRadio): SiteRadio[] {
  const index = radios.findIndex((item) => item.bssid === radio.bssid)
  const next = radios.slice()
  if (index < 0) next.push(radio)
  else next[index] = radio
  return capRadios(next)
}

function capRadios(radios: SiteRadio[]): SiteRadio[] {
  if (radios.length <= MAX_HEARD) return radios
  const drop = new Set<string>()
  let extra = radios.length - MAX_HEARD
  const departed = radios.filter((radio) => radio.departedAt).sort((a, b) => Date.parse(a.lastSeen) - Date.parse(b.lastSeen))
  for (const radio of departed) {
    if (extra <= 0) break
    drop.add(radio.bssid)
    extra -= 1
  }
  if (extra > 0) {
    const rest = radios.filter((radio) => !drop.has(radio.bssid)).sort((a, b) => Date.parse(a.lastSeen) - Date.parse(b.lastSeen))
    for (const radio of rest) {
      if (extra <= 0) break
      drop.add(radio.bssid)
      extra -= 1
    }
  }
  return radios.filter((radio) => !drop.has(radio.bssid))
}

function pushEvent(events: SiteEvent[], event: SiteEvent): SiteEvent[] {
  pushedEvents?.push(event)
  const next = [...events, event]
  return next.length > MAX_SITE_EVENTS ? next.slice(next.length - MAX_SITE_EVENTS) : next
}

function mergeBeacons(current: HeardBeacon[], incoming: HeardBeacon[]): HeardBeacon[] {
  const byBssid = new Map(current.map((beacon) => [beacon.bssid.trim().toLowerCase(), beacon]))
  for (const beacon of incoming) {
    const bssid = beacon.bssid.trim().toLowerCase()
    if (!BSSID.test(bssid)) continue
    const previous = byBssid.get(bssid)
    if (!previous) {
      byBssid.set(bssid, normalizeBeacon(beacon))
      continue
    }
    byBssid.set(bssid, {
      bssid: beacon.bssid,
      ssid: beacon.ssid.trim() || previous.ssid,
      security: securityRank(beacon.security) < securityRank(previous.security) ? beacon.security : previous.security,
      channel: asChannel(beacon.channel) ?? previous.channel ?? null,
      rssi: finiteRssi(beacon.rssi) ?? previous.rssi ?? null,
      capabilities: beacon.capabilities == null ? previous.capabilities ?? null : normalizeCapabilities(beacon.capabilities),
      vendorOuis: beacon.vendorOuis == null ? previous.vendorOuis ?? null : normalizeOuis(beacon.vendorOuis),
      band: asBand(beacon.band) ?? previous.band ?? null,
    })
  }
  return [...byBssid.values()]
}

function normalizeBeacon(beacon: HeardBeacon): HeardBeacon {
  return {
    bssid: beacon.bssid.trim().toLowerCase(),
    ssid: beacon.ssid.trim(),
    security: beacon.security,
    channel: asChannel(beacon.channel),
    rssi: finiteRssi(beacon.rssi),
    capabilities: beacon.capabilities == null ? null : normalizeCapabilities(beacon.capabilities),
    vendorOuis: beacon.vendorOuis == null ? null : normalizeOuis(beacon.vendorOuis),
    band: asBand(beacon.band),
  }
}

function mergeAdvertisers(current: HeardAdvertiser[], incoming: HeardAdvertiser[]): HeardAdvertiser[] {
  const byAddress = new Map(current.map((device) => [device.address, device]))
  for (const device of incoming) {
    if (!device.address) continue
    const previous = byAddress.get(device.address)
    const serviceUuids = device.serviceUuids ?? previous?.serviceUuids
    byAddress.set(device.address, {
      address: device.address,
      name: device.name?.trim() || previous?.name || null,
      addressType: device.addressType ?? previous?.addressType ?? null,
      ...(serviceUuids && serviceUuids.length > 0 ? { serviceUuids } : {}),
    })
  }
  return [...byAddress.values()]
}

function finite(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

function asChannel(value: unknown): number | null {
  const parsed = finite(value)
  if (parsed == null || !Number.isInteger(parsed) || parsed < 1 || parsed > 233) return null
  return parsed
}

function finiteRssi(value: unknown): number | null {
  const parsed = finite(value)
  if (parsed == null || parsed < -120 || parsed > 0) return null
  return parsed
}

function asBand(value: unknown): RadioBand | null {
  if (value === '2.4' || value === '2.4GHz') return '2.4'
  if (value === '5' || value === '5GHz') return '5'
  return null
}

function bandFromChannel(channel: number | null): RadioBand | null {
  if (channel == null) return null
  if (channel >= 1 && channel <= 14) return '2.4'
  if (channel >= 32) return '5'
  return null
}

export function interfaceNoise(value: { interfaceNoise?: unknown; interfaceBand?: unknown; interfaceChannel?: unknown } | null | undefined): InterfaceNoise | null {
  if (!value) return null
  const noiseDbm = finite(value.interfaceNoise)
  const band = asBand(value.interfaceBand)
  if (noiseDbm == null || noiseDbm < -120 || noiseDbm > -5 || !band) return null
  return { noiseDbm, band, channel: asChannel(value.interfaceChannel) }
}

function cleanLabel(value: string, max: number): string {
  return value.slice(0, max).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max)
}

function normalizeCapabilities(value: string): string {
  return cleanLabel(value, MAX_CAPABILITIES).replace(/\s+/g, ' ')
}

function strictOuis(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_OUIS) return null
  const ouis = normalizeOuis(value)
  if (ouis.length !== value.length) return null
  return ouis
}

function normalizeOuis(values: readonly unknown[]): string[] {
  const ouis: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    if (typeof value !== 'string' || value.length > 32) continue
    const hex = value.trim().toLowerCase().replace(/[^0-9a-f]/g, '')
    if (hex.length !== 6) continue
    const oui = `${hex.slice(0, 2)}:${hex.slice(2, 4)}:${hex.slice(4, 6)}`
    if (seen.has(oui)) continue
    seen.add(oui)
    ouis.push(oui)
    if (ouis.length >= MAX_OUIS) break
  }
  return ouis
}

function eventAddress(value: string): string | null {
  if (value.length > 80) return null
  const text = value.trim().toLowerCase()
  if (!text || !EVENT_ADDRESS.test(text)) return null
  return text
}

function heardServiceUuids(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const uuids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 40 || !SERVICE_UUID.test(item.trim())) continue
    uuids.push(item.trim().toLowerCase())
    if (uuids.length >= MAX_SERVICE_UUIDS) break
  }
  return uuids
}

function asServiceUuids(value: unknown): string[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_SERVICE_UUIDS) return null
  const uuids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 40 || !SERVICE_UUID.test(item.trim())) return null
    uuids.push(item.trim().toLowerCase())
  }
  return uuids
}

function asPoint(value: unknown): SitePoint | null {
  if (!value || typeof value !== 'object') return null
  const point = value as { lat?: unknown; lon?: unknown }
  const lat = finite(point.lat)
  const lon = finite(point.lon)
  if (lat == null || lon == null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  return { lat, lon }
}

export function asBoundary(value: unknown): SiteBoundary | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { kind?: unknown; lat?: unknown; lon?: unknown; radiusM?: unknown; points?: unknown; corridorM?: unknown }
  if (record.kind === 'radius') {
    const lat = finite(record.lat)
    const lon = finite(record.lon)
    const radiusM = finite(record.radiusM)
    if (lat == null || lon == null || radiusM == null) return null
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
    if (radiusM < MIN_SITE_RADIUS_M || radiusM > MAX_SITE_RADIUS_M) return null
    return { kind: 'radius', lat, lon, radiusM }
  }
  if (record.kind === 'walk') {
    if (!Array.isArray(record.points) || record.points.length === 0 || record.points.length > MAX_WALK_POINTS) return null
    const points: SitePoint[] = []
    for (const item of record.points) {
      const point = asPoint(item)
      if (!point) return null
      points.push(point)
    }
    const corridorM = record.corridorM == null ? SAME_PLACE_M : finite(record.corridorM)
    if (corridorM == null || corridorM < MIN_CORRIDOR_M || corridorM > MAX_CORRIDOR_M) return null
    return { kind: 'walk', points, corridorM }
  }
  return null
}

export function asClaims(value: unknown): SiteClaim[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_CLAIMS) return null
  const claims: SiteClaim[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const claim = asClaim(item)
    if (!claim) return null
    const key = claim.bssid ?? `ssid:${ssidKey(claim.ssid)}`
    if (seen.has(key)) continue
    seen.add(key)
    claims.push(claim)
  }
  return claims
}

function asClaim(value: unknown): SiteClaim | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { ssid?: unknown; bssid?: unknown; baseline?: unknown; closureClass?: unknown; capabilities?: unknown; vendorOuis?: unknown }
  if (typeof record.ssid !== 'string' || record.ssid.trim().length > 200) return null
  if (typeof record.baseline !== 'string' || !SECURITY.has(record.baseline as SecurityLabel)) return null
  const ssid = cleanLabel(record.ssid, 200)
  let bssid: string | null = null
  if (record.bssid != null) {
    if (typeof record.bssid !== 'string' || !BSSID.test(record.bssid.trim())) return null
    bssid = record.bssid.trim().toLowerCase()
  }
  if (!ssid && !bssid) return null
  const closureClass = record.closureClass == null || record.closureClass === ''
    ? null
    : record.closureClass === 'vendor_update' || record.closureClass === 'isolate' || record.closureClass === 'mac_setting'
      ? record.closureClass
      : undefined
  if (closureClass === undefined) return null
  if (record.capabilities != null && (typeof record.capabilities !== 'string' || record.capabilities.length > MAX_CAPABILITIES)) return null
  const vendorOuis = record.vendorOuis == null ? null : strictOuis(record.vendorOuis)
  if (record.vendorOuis != null && !vendorOuis) return null
  const capabilities = typeof record.capabilities === 'string' ? normalizeCapabilities(record.capabilities) : null
  return {
    ssid,
    bssid,
    baseline: record.baseline as SecurityLabel,
    ...(closureClass ? { closureClass } : {}),
    ...(capabilities != null ? { capabilities } : {}),
    ...(vendorOuis ? { vendorOuis } : {}),
  }
}

function asHeard(value: unknown): HeardBeacon[] | null {
  if (!Array.isArray(value) || value.length > MAX_HEARD) return null
  const heard: HeardBeacon[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') return null
    const beacon = item as { bssid?: unknown; ssid?: unknown; security?: unknown; channel?: unknown; rssi?: unknown; capabilities?: unknown; vendorOuis?: unknown; band?: unknown }
    if (typeof beacon.bssid !== 'string' || !BSSID.test(beacon.bssid.trim())) return null
    if (typeof beacon.ssid !== 'string' || beacon.ssid.length > 200) return null
    if (typeof beacon.security !== 'string' || !SECURITY.has(beacon.security as SecurityLabel)) return null
    const capabilities = typeof beacon.capabilities === 'string' ? normalizeCapabilities(beacon.capabilities) : null
    const vendorOuis = Array.isArray(beacon.vendorOuis) ? normalizeOuis(beacon.vendorOuis) : null
    heard.push({
      bssid: beacon.bssid.trim().toLowerCase(),
      ssid: beacon.ssid.trim(),
      security: beacon.security as SecurityLabel,
      channel: asChannel(beacon.channel),
      rssi: finiteRssi(beacon.rssi),
      capabilities,
      vendorOuis,
      band: asBand(beacon.band),
    })
  }
  return heard
}

function asAdvertisers(value: unknown): HeardAdvertiser[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_HEARD) return null
  const devices: HeardAdvertiser[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') return null
    const device = item as { address?: unknown; name?: unknown; addressType?: unknown; serviceUuids?: unknown }
    if (typeof device.address !== 'string') return null
    const address = eventAddress(device.address)
    if (!address) continue
    if (device.name != null && typeof device.name !== 'string') return null
    const serviceUuids = heardServiceUuids(device.serviceUuids)
    const addressType = device.addressType === 'public' || device.addressType === 'random' ? device.addressType : null
    const name = typeof device.name === 'string' ? cleanLabel(device.name, 120) : ''
    devices.push({
      address,
      name: name || null,
      addressType,
      ...(serviceUuids.length > 0 ? { serviceUuids } : {}),
    })
  }
  return devices
}

export function walkEveryDays(value: unknown): number | null {
  if (value == null || value === '') return null
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isInteger(parsed) || parsed < MIN_WALK_EVERY_DAYS || parsed > MAX_WALK_EVERY_DAYS) return null
  return parsed
}

export function walkIntervalDays(site: Pick<SiteRecord, 'walkEveryDays'>): number {
  return site.walkEveryDays ?? DEFAULT_WALK_EVERY_DAYS
}

export function walkDue(site: Pick<SiteRecord, 'walkEveryDays' | 'lastWalk'>, now = Date.now()): { dueAt: string; overdue: boolean } {
  const days = walkIntervalDays(site)
  if (!site.lastWalk) return { dueAt: new Date(now).toISOString(), overdue: true }
  const due = Date.parse(site.lastWalk.walkedAt) + days * 86_400_000
  return { dueAt: new Date(due).toISOString(), overdue: Number.isFinite(due) && now > due }
}

export function joinedSiteName(ssid: string): string {
  const name = ssid.trim() || 'Hidden network'
  return name.slice(0, MAX_SITE_NAME)
}

export function joinedSiteRadiusM(ap: SitePoint, device: SitePoint): number {
  const span = haversineMeters(ap.lat, ap.lon, device.lat, device.lon)
  const radius = Math.max(DEFAULT_SITE_RADIUS_M, Math.ceil(span + 25))
  return Math.min(MAX_SITE_RADIUS_M, Math.max(MIN_SITE_RADIUS_M, radius))
}

export function siteRadiusFromBuilding(center: SitePoint, ring: SitePoint[], extra: SitePoint[] = []): number {
  let span = 0
  for (const point of [center, ...ring, ...extra]) {
    span = Math.max(span, haversineMeters(center.lat, center.lon, point.lat, point.lon))
  }
  return Math.min(MAX_SITE_RADIUS_M, Math.max(MIN_SITE_RADIUS_M, Math.ceil(span + 15)))
}

export function parseSiteFloor(value: unknown): number | null {
  if (value == null || value === '') return null
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isInteger(parsed) || parsed < MIN_SITE_FLOOR || parsed > MAX_SITE_FLOOR) return null
  return parsed
}

export function joinedSiteDraft(input: {
  ssid: string
  bssid: string
  ap: SitePoint
  device: SitePoint
  baseline: SecurityLabel
  floor?: number | null
}): SiteDraft | null {
  return asSiteDraft({
    name: joinedSiteName(input.ssid),
    boundary: {
      kind: 'radius',
      lat: input.ap.lat,
      lon: input.ap.lon,
      radiusM: joinedSiteRadiusM(input.ap, input.device),
    },
    claims: [{ ssid: input.ssid.trim().slice(0, 200), bssid: input.bssid.trim().toLowerCase(), baseline: input.baseline }],
    ...(input.floor != null ? { floor: input.floor } : {}),
  }, input.floor != null ? { requireFloor: true } : undefined)
}

export function siteClaimingBssid(sites: readonly SiteRecord[], bssid: string): SiteRecord | null {
  const id = bssid.trim().toLowerCase()
  return sites.find((site) => site.claims.some((claim) => claim.bssid === id)) ?? null
}

export function bssidMayTakePlace(
  bssid: string,
  claims: readonly { bssid: string | null }[],
  anchorBssid: string | null | undefined,
): boolean {
  const id = bssid.trim().toLowerCase()
  if (!BSSID.test(id)) return false
  if (anchorBssid && anchorBssid.trim().toLowerCase() === id) return true
  return claims.some((claim) => claim.bssid?.trim().toLowerCase() === id)
}

export function asSiteDraft(value: unknown, options?: { requireFloor?: boolean; requireAddress?: boolean }): SiteDraft | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { name?: unknown; boundary?: unknown; claims?: unknown; advertiserClaims?: unknown; walkEveryDays?: unknown; floor?: unknown; address?: unknown }
  if (typeof record.name !== 'string') return null
  const name = record.name.trim()
  if (!name || name.length > MAX_SITE_NAME) return null
  const boundary = asBoundary(record.boundary)
  const claims = asClaims(record.claims)
  if (!boundary || !claims) return null
  const floor = draftFloor(record.floor, options?.requireFloor === true)
  if (floor === null) return null
  const address = draftAddress(record.address, options?.requireAddress === true)
  if (address === null) return null
  const draft: SiteDraft = floor === undefined ? { name, boundary, claims } : { name, boundary, claims, floor }
  if (address) draft.address = address
  if (Object.prototype.hasOwnProperty.call(record, 'advertiserClaims')) {
    const advertiserClaims = asAdvertiserClaims(record.advertiserClaims)
    if (!advertiserClaims) return null
    draft.advertiserClaims = advertiserClaims
  }
  if (record.walkEveryDays == null || record.walkEveryDays === '') return draft
  const every = walkEveryDays(record.walkEveryDays)
  if (every == null) return null
  return { ...draft, walkEveryDays: every }
}

const PLACE_KINDS = new Set<SitePlaceKind>(['house', 'business', 'apartment'])
const SITE_LINE = /^[\p{L}\p{N}][\p{L}\p{N} .,'#/&()-]*$/u
const SITE_UNIT = /^[\p{L}\p{N}][\p{L}\p{N} .#-]*$/u

export function asSiteAddress(value: unknown): SiteAddress | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { kind?: unknown; street?: unknown; city?: unknown; region?: unknown; postal?: unknown; unit?: unknown }
  if (typeof record.kind !== 'string' || !PLACE_KINDS.has(record.kind as SitePlaceKind)) return null
  const kind = record.kind as SitePlaceKind
  const street = optionalSiteStreet(record.street)
  const city = cleanSiteLine(record.city, MAX_SITE_CITY, SITE_LINE)
  const region = stateCode(typeof record.region === 'string' ? record.region : null)
  const postal = zipCode(typeof record.postal === 'string' ? record.postal : null)
  if (street === null || !city || !region || !postal) return null
  if (kind !== 'apartment') {
    if (record.unit != null && record.unit !== '') return null
    return street ? { kind, street, city, region, postal } : { kind, city, region, postal }
  }
  const unit = optionalSiteUnit(record.unit)
  if (unit === null) return null
  const address: SiteAddress = street ? { kind, street, city, region, postal } : { kind, city, region, postal }
  if (unit) address.unit = unit
  return address
}

export function siteAddressLabel(address: SiteAddress): string {
  const place = address.kind === 'house' ? 'House' : address.kind === 'business' ? 'Business' : 'Apartment'
  const line = [address.street, address.unit].filter((part): part is string => Boolean(part)).join(', ')
  const where = `${address.city}, ${address.region} ${address.postal}`
  return line ? `${place}. ${line}, ${where}` : `${place}. ${where}`
}

export interface LookedUpSitePlace {
  countryCode?: string | null
  state?: string | null
  postalCode?: string | null
  areaPostalCode?: string | null
}

export function sitePostalFound(
  lookedUp: LookedUpSitePlace | null | undefined,
): { region: string | null; postal: string | null } {
  const region = stateCode(typeof lookedUp?.state === 'string' ? lookedUp.state : null)
  const area = zipCode(typeof lookedUp?.areaPostalCode === 'string' ? lookedUp.areaPostalCode : null)
  const postal = zipCode(typeof lookedUp?.postalCode === 'string' ? lookedUp.postalCode : null)
  return { region, postal: area ?? postal }
}

export function sitePostalProblem(
  address: Pick<SiteAddress, 'region' | 'postal'>,
  lookedUp: LookedUpSitePlace | null | undefined,
): SitePostalProblem | null {
  if (!lookedUp) return 'unavailable'
  const country = typeof lookedUp.countryCode === 'string' ? lookedUp.countryCode : null
  const state = typeof lookedUp.state === 'string' ? lookedUp.state : null
  const postal = typeof lookedUp.postalCode === 'string' ? lookedUp.postalCode : null
  const area = typeof lookedUp.areaPostalCode === 'string' ? lookedUp.areaPostalCode : null
  if (!country && !state && !postal && !area) return 'unavailable'
  if (!isUnitedStates(country)) return 'country'
  const region = stateCode(state)
  if (!region) return 'unavailable'
  if (region !== address.region) return 'state'
  const zip = zipCode(postal)
  const areaZip = zipCode(area)
  if (!zip && !areaZip) return 'unavailable'
  if (zip === address.postal || areaZip === address.postal) return null
  return 'zip'
}

export function sitePostalProblemMessage(
  problem: SitePostalProblem,
  found?: { postal?: string | null; region?: string | null },
): string {
  const postal = zipCode(found?.postal ?? null)
  const region = stateCode(found?.region ?? null)
  if (problem === 'zip' && postal) return `This pin is in ${postal}. Move the pin or use ${postal}.`
  if (problem === 'zip') return 'That ZIP is not the ZIP at this pin. Move the pin or correct the ZIP.'
  if (problem === 'state' && region) return `This pin is in ${region}. Move the pin or use ${region}.`
  if (problem === 'state') return 'That state is not the state at this pin.'
  if (problem === 'country') return 'That pin is not in the United States.'
  return 'The ZIP could not be checked against this pin. Try again.'
}

function optionalSiteStreet(value: unknown): string | undefined | null {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string') return null
  if (!value.replace(/\s+/g, ' ').trim()) return undefined
  return cleanSiteLine(value, MAX_SITE_STREET, SITE_LINE)
}

function optionalSiteUnit(value: unknown): string | undefined | null {
  if (value == null || value === '') return undefined
  if (typeof value !== 'string') return null
  if (!value.replace(/\s+/g, ' ').trim()) return undefined
  return cleanSiteLine(value, MAX_SITE_UNIT, SITE_UNIT)
}

function cleanSiteLine(value: unknown, max: number, pattern: RegExp): string | null {
  if (typeof value !== 'string') return null
  if (/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/.test(value)) return null
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text || text.length > max || /^[=+@]/.test(text) || !pattern.test(text)) return null
  return text
}

function draftAddress(value: unknown, required: boolean): SiteAddress | undefined | null {
  if (value == null || value === '') return required ? null : undefined
  return asSiteAddress(value)
}

function asAdvertiserClaims(value: unknown): AdvertiserClaim[] | null {
  if (value == null) return []
  if (!Array.isArray(value) || value.length > MAX_ADVERTISER_CLAIMS) return null
  const claims: AdvertiserClaim[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const claim = asAdvertiserClaim(item)
    if (!claim) return null
    const key = `${ssidKey(claim.name)}:${claim.address ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    claims.push(claim)
  }
  return claims
}

function asAdvertiserClaim(value: unknown): AdvertiserClaim | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { name?: unknown; address?: unknown; random?: unknown; serviceUuids?: unknown }
  if (typeof record.name !== 'string' || record.name.length > 120) return null
  const name = cleanLabel(record.name, 120)
  if (!name) return null
  let address: string | null = null
  if (record.address != null) {
    if (typeof record.address !== 'string') return null
    address = eventAddress(record.address)
    if (!address) return null
  }
  if (record.random != null && typeof record.random !== 'boolean') return null
  const serviceUuids = asServiceUuids(record.serviceUuids)
  if (!serviceUuids) return null
  return { name, address, random: typeof record.random === 'boolean' ? record.random : null, serviceUuids }
}

function draftFloor(value: unknown, required: boolean): number | undefined | null {
  if (value == null || value === '') return required ? null : undefined
  return parseSiteFloor(value)
}

function asRadios(value: unknown): SiteRadio[] {
  if (value == null) return []
  if (!Array.isArray(value)) return []
  const radios: SiteRadio[] = []
  for (const item of value) {
    const radio = asRadio(item)
    if (radio) radios.push(radio)
    if (radios.length >= MAX_HEARD) break
  }
  return radios
}

function asRadio(value: unknown): SiteRadio | null {
  if (!value || typeof value !== 'object') return null
  const radio = value as Partial<SiteRadio>
  if (typeof radio.bssid !== 'string' || !BSSID.test(radio.bssid.trim())) return null
  if (typeof radio.ssid !== 'string' || radio.ssid.length > 200) return null
  if (typeof radio.security !== 'string' || !SECURITY.has(radio.security as SecurityLabel)) return null
  if (typeof radio.firstSeen !== 'string' || Number.isNaN(Date.parse(radio.firstSeen))) return null
  if (typeof radio.lastSeen !== 'string' || Number.isNaN(Date.parse(radio.lastSeen))) return null
  return {
    bssid: radio.bssid.trim().toLowerCase(),
    ssid: radio.ssid.trim(),
    channel: asChannel(radio.channel),
    security: radio.security as SecurityLabel,
    firstSeen: radio.firstSeen,
    lastSeen: radio.lastSeen,
    baselineChannel: asChannel(radio.baselineChannel),
    misses: typeof radio.misses === 'number' && radio.misses > 0 ? Math.floor(radio.misses) : 0,
    departedAt: typeof radio.departedAt === 'string' && !Number.isNaN(Date.parse(radio.departedAt)) ? radio.departedAt : null,
    alerts: asAlerts(radio.alerts),
    samples: asSamples(radio.samples),
    area: asArea(radio.area),
    walkHits: typeof radio.walkHits === 'number' && radio.walkHits > 0 ? Math.min(100000, Math.floor(radio.walkHits)) : 0,
    walkSeenAt: typeof radio.walkSeenAt === 'string' && radio.walkSeenAt.length > 0 && radio.walkSeenAt.length <= 40 ? radio.walkSeenAt : null,
    walkChannel: asChannel(radio.walkChannel),
    walkChannelChanges: typeof radio.walkChannelChanges === 'number' && radio.walkChannelChanges > 0 ? Math.min(100000, Math.floor(radio.walkChannelChanges)) : 0,
    channelQuiet: radio.channelQuiet === true,
    band: asBand(radio.band),
    lastRssi: finiteRssi(radio.lastRssi),
    walkLoud: radio.walkLoud === true,
    fingerprint: asFingerprint(radio.fingerprint),
    ...heldFromStored(radio),
  }
}

function heldFromStored(radio: Partial<SiteRadio>): { heldSsid: string; heldChannel: number | null; heldSecurity: SecurityLabel } | null {
  if (typeof radio.heldSsid !== 'string' || radio.heldSsid.length > 200) return null
  if (typeof radio.heldSecurity !== 'string' || !SECURITY.has(radio.heldSecurity as SecurityLabel)) return null
  if (radio.heldChannel != null && asChannel(radio.heldChannel) == null) return null
  return {
    heldSsid: radio.heldSsid.trim(),
    heldChannel: asChannel(radio.heldChannel),
    heldSecurity: radio.heldSecurity as SecurityLabel,
  }
}

function asFingerprint(value: unknown): BeaconFingerprint | null {
  if (!value || typeof value !== 'object') return null
  const print = value as Partial<BeaconFingerprint>
  if (typeof print.security !== 'string' || !SECURITY.has(print.security as SecurityLabel)) return null
  const capabilities = print.capabilities == null ? null : typeof print.capabilities === 'string' ? normalizeCapabilities(print.capabilities) : null
  if (print.capabilities != null && capabilities == null) return null
  const vendorOuis = print.vendorOuis == null ? null : strictOuis(print.vendorOuis)
  if (print.vendorOuis != null && !vendorOuis) return null
  return { security: print.security as SecurityLabel, capabilities, vendorOuis }
}

function asSamples(value: unknown): RadioSample[] {
  if (!Array.isArray(value)) return []
  const samples: RadioSample[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const sample = item as Partial<RadioSample>
    if (typeof sample.at !== 'string' || Number.isNaN(Date.parse(sample.at))) continue
    if (typeof sample.lat !== 'number' || typeof sample.lon !== 'number' || typeof sample.rssi !== 'number') continue
    if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lon) || !Number.isFinite(sample.rssi)) continue
    samples.push({ at: sample.at, lat: sample.lat, lon: sample.lon, rssi: sample.rssi })
    if (samples.length >= 12) break
  }
  return samples
}

function asArea(value: unknown): RadioArea | null {
  if (!value || typeof value !== 'object') return null
  const area = value as Partial<RadioArea>
  if (typeof area.lat !== 'number' || typeof area.lon !== 'number' || typeof area.radiusM !== 'number') return null
  if (!Number.isFinite(area.lat) || !Number.isFinite(area.lon) || !Number.isFinite(area.radiusM)) return null
  return { lat: area.lat, lon: area.lon, radiusM: area.radiusM }
}

function asAlerts(value: unknown): SiteAlert[] {
  if (!Array.isArray(value)) return []
  const alerts: SiteAlert[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const alert = item as { kind?: unknown; episode?: unknown }
    if (typeof alert.kind !== 'string' || !ALERT_KINDS.has(alert.kind as SiteAlertKind)) continue
    if (typeof alert.episode !== 'string' || !alert.episode || alert.episode.length > 80) continue
    alerts.push({ kind: alert.kind as SiteAlertKind, episode: alert.episode })
  }
  return alerts
}

function asEvents(value: unknown): SiteEvent[] {
  if (value == null || !Array.isArray(value)) return []
  const events: SiteEvent[] = []
  for (const item of value) {
    const event = asEvent(item)
    if (event) events.push(event)
  }
  return events.length > MAX_SITE_EVENTS ? events.slice(events.length - MAX_SITE_EVENTS) : events
}

function asEvent(value: unknown): SiteEvent | null {
  if (!value || typeof value !== 'object') return null
  const event = value as Partial<SiteEvent>
  if (typeof event.kind !== 'string' || !EVENT_KINDS.has(event.kind as SiteEventKind)) return null
  if (event.severity !== 'critical' && event.severity !== 'review') return null
  if (typeof event.at !== 'string' || Number.isNaN(Date.parse(event.at))) return null
  const address = typeof event.bssid === 'string' ? eventAddress(event.bssid) : null
  if (!address) return null
  if (event.kind === 'intrusion') {
    if (!BSSID.test(address) && !isPrivateIpv4(address)) return null
  } else if (event.kind !== 'copied_name' && event.kind !== 'new_advertiser' && !BSSID.test(address)) return null
  if (typeof event.ssid !== 'string' || event.ssid.length > 200) return null
  if (typeof event.detail !== 'string' || event.detail.length > 400) return null
  if (typeof event.episode !== 'string' || !event.episode || event.episode.length > 80) return null
  return {
    kind: event.kind as SiteEventKind,
    severity: event.severity,
    at: event.at,
    bssid: address,
    ssid: event.ssid.trim(),
    channel: asChannel(event.channel),
    detail: event.detail,
    episode: event.episode,
  }
}

export function asStoredSite(id: string, value: unknown): SiteRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { name?: unknown; boundary?: unknown; claims?: unknown; advertiserClaims?: unknown; walkEveryDays?: unknown; floor?: unknown; address?: unknown; lastWalk?: unknown; radios?: unknown; events?: unknown }
  const draftInput: { name?: unknown; boundary?: unknown; claims?: unknown; advertiserClaims?: unknown; walkEveryDays?: unknown; floor?: unknown; address?: unknown } = {
    name: record.name,
    boundary: record.boundary,
    claims: record.claims,
    walkEveryDays: record.walkEveryDays,
    floor: record.floor,
  }
  if (Object.prototype.hasOwnProperty.call(value, 'advertiserClaims')) draftInput.advertiserClaims = record.advertiserClaims
  if (Object.prototype.hasOwnProperty.call(value, 'address')) draftInput.address = record.address
  const draft = asSiteDraft(draftInput)
  if (!draft) return null
  const radios = asRadios(record.radios)
  const events = asEvents(record.events)
  const noise = storedNoise(value)
  const gate = storedCameraGate(value)
  const nearby = storedBusinesses(value)
  const extraDecoys = normalizeExtraDecoys((value as { extraDecoys?: unknown }).extraDecoys)
  const extras = extraDecoys.length ? { extraDecoys } : {}
  if (record.lastWalk == null) {
    return { id, ...draft, ...noise, ...gate, ...nearby, ...extras, lastWalk: null, radios, events }
  }
  if (!record.lastWalk || typeof record.lastWalk !== 'object') return null
  const walk = record.lastWalk as { startedAt?: unknown; walkedAt?: unknown; heard?: unknown; heardDevices?: unknown }
  if (typeof walk.startedAt !== 'string' || typeof walk.walkedAt !== 'string') return null
  if (Number.isNaN(Date.parse(walk.startedAt)) || Number.isNaN(Date.parse(walk.walkedAt))) return null
  const heard = asHeard(walk.heard)
  const heardDevices = asAdvertisers(walk.heardDevices)
  if (!heard || !heardDevices) return null
  return {
    id,
    ...draft,
    ...noise,
    ...gate,
    ...nearby,
    radios,
    events,
    ...extras,
    lastWalk: { startedAt: walk.startedAt, walkedAt: walk.walkedAt, heard, heardDevices },
  }
}

function storedBusinesses(value: object): { nearbyBusinesses?: NearbyBusinessList } {
  if (!Object.prototype.hasOwnProperty.call(value, 'nearbyBusinesses')) return {}
  const list = asNearbyBusinessList((value as { nearbyBusinesses?: unknown }).nearbyBusinesses)
  return list ? { nearbyBusinesses: list } : {}
}

function storedCameraGate(value: object): Pick<SiteRecord, 'recordingSignConfirmedAt' | 'countryCode' | 'regionCode'> {
  const record = value as Partial<SiteRecord>
  const sign = typeof record.recordingSignConfirmedAt === 'string' && !Number.isNaN(Date.parse(record.recordingSignConfirmedAt))
    ? record.recordingSignConfirmedAt
    : null
  const country = typeof record.countryCode === 'string' && /^[A-Za-z]{2}$/.test(record.countryCode)
    ? record.countryCode.toUpperCase()
    : null
  const region = typeof record.regionCode === 'string' && /^[A-Za-z]{2}$/.test(record.regionCode)
    ? record.regionCode.toUpperCase()
    : null
  return { recordingSignConfirmedAt: sign, countryCode: country, regionCode: region }
}

function storedNoise(value: object): Pick<SiteRecord, 'noiseBaselineDbm' | 'walkNoiseDbm' | 'walkNoiseHigh' | 'jamStreak' | 'jamBand' | 'jamChannel' | 'jamNoted'> {
  const record = value as Partial<SiteRecord>
  const baseline = boundedNoise(record.noiseBaselineDbm)
  const walkNoise = boundedNoise(record.walkNoiseDbm)
  const streak = typeof record.jamStreak === 'number' && Number.isFinite(record.jamStreak) && record.jamStreak > 0
    ? Math.min(1000, Math.floor(record.jamStreak))
    : 0
  return {
    noiseBaselineDbm: baseline,
    walkNoiseDbm: walkNoise,
    walkNoiseHigh: record.walkNoiseHigh === true,
    jamStreak: streak,
    jamBand: asBand(record.jamBand),
    jamChannel: asChannel(record.jamChannel),
    jamNoted: record.jamNoted === true,
  }
}

function boundedNoise(value: unknown): number | null {
  const noise = finite(value)
  if (noise == null || noise < -120 || noise > -5) return null
  return noise
}
