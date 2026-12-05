import type { MotionFilter } from '../shared/mobility'
import { SIGNAL_KINDS, type SignalKind } from '../shared/sources'
import type { SecurityLabel } from '../shared/types'

const RANGE_KEY = 'observer.view.range'
const MAP_KEY = 'observer.view.map'
const LOG_KEY = 'observer.view.log'
const SITES_KEY = 'observer.view.sites'
const SITE_OVERLAY_KEY = 'observer.siteOverlay'
const MAX_PREF_LIST = 32

const SECURITY: SecurityLabel[] = ['open', 'owe', 'wep', 'wpa', 'wpa2', 'wpa3', 'enterprise']
const SECURITY_SET = new Set<string>(SECURITY)
const MOTION: MotionFilter[] = ['static', 'moving']
const MOTION_SET = new Set<string>(MOTION)
const SIGNAL_SET = new Set<string>(SIGNAL_KINDS)

export type SiteFindingsFilter = 'critical' | 'review' | 'all'

const SITE_FILTERS = new Set<SiteFindingsFilter>(['critical', 'review', 'all'])

export interface RangeCameraPref {
  radius: number
  phi: number
  theta: number
  pan: [number, number, number]
}

export interface RangeViewPref {
  hidden: SecurityLabel[]
  kinds: SignalKind[]
  motion: MotionFilter[]
  showQuiet: boolean
  showReach: boolean
  showSites: boolean
  camera: RangeCameraPref | null
}

export interface MapCameraPref {
  lat: number
  lon: number
  zoom: number
}

export interface MapViewPref {
  kinds: SignalKind[]
  hidden: SecurityLabel[]
  motion: MotionFilter[]
  showQuiet: boolean
  showReach: boolean
  showSites: boolean
  camera: MapCameraPref | null
}

export interface LogViewPref {
  kinds: SignalKind[]
  rotatingOnly: boolean
  highRiskOnly: boolean
  knownExploitedOnly: boolean
}

export interface SitesViewPref {
  filter: SiteFindingsFilter
}

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    if (!raw || raw.length > 16000) return null
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The choice still applies for this visit when storage is blocked.
  }
}

function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function pickKnown<T extends string>(value: unknown, allowed: Set<string>, fallback: readonly T[]): T[] {
  if (!Array.isArray(value) || value.length > MAX_PREF_LIST || value.some((item) => typeof item !== 'string' || item.length > 32)) {
    return [...fallback]
  }
  const picked: T[] = []
  for (const item of value) {
    if (!allowed.has(item) || picked.includes(item as T)) continue
    picked.push(item as T)
  }
  if (value.length > 0 && picked.length === 0) return [...fallback]
  return picked
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function vec3(value: unknown): [number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 3) return null
  const x = finite(value[0])
  const y = finite(value[1])
  const z = finite(value[2])
  if (x == null || y == null || z == null) return null
  if (Math.abs(x) > 1e5 || Math.abs(y) > 1e5 || Math.abs(z) > 1e5) return null
  return [x, y, z]
}

function readCamera(value: unknown): RangeCameraPref | null {
  const camera = record(value)
  if (!camera) return null
  const radius = finite(camera.radius)
  const phi = finite(camera.phi)
  const theta = finite(camera.theta)
  const pan = vec3(camera.pan)
  if (radius == null || phi == null || theta == null || !pan) return null
  if (radius < 0.05 || radius > 1e5) return null
  if (phi < -0.01 || phi > Math.PI + 0.01) return null
  return { radius, phi: Math.min(Math.PI, Math.max(0, phi)), theta, pan }
}

function readMapCamera(value: Record<string, unknown>): MapCameraPref | null {
  if (value.follow !== false) return null
  const lat = finite(value.lat)
  const lon = finite(value.lon)
  const zoom = finite(value.zoom)
  if (lat == null || lon == null || zoom == null) return null
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null
  if (zoom < 0 || zoom > 22) return null
  return { lat, lon, zoom }
}

export function defaultRangePref(): RangeViewPref {
  return {
    hidden: [],
    kinds: [...SIGNAL_KINDS],
    motion: [...MOTION],
    showQuiet: false,
    showReach: false,
    showSites: true,
    camera: null,
  }
}

export function rangePrefFrom(stored: unknown): RangeViewPref {
  const value = record(stored)
  if (!value) return defaultRangePref()
  return {
    hidden: pickKnown<SecurityLabel>(value.hidden, SECURITY_SET, []),
    kinds: pickKnown(value.kinds, SIGNAL_SET, SIGNAL_KINDS),
    motion: pickKnown(value.motion, MOTION_SET, MOTION),
    showQuiet: flag(value.showQuiet, false),
    showReach: flag(value.showReach, false),
    showSites: flag(value.showSites, true),
    camera: readCamera(value.camera),
  }
}

export function readRangePref(): RangeViewPref {
  return rangePrefFrom(readJson(RANGE_KEY))
}

function writeRange(pref: RangeViewPref): void {
  writeJson(RANGE_KEY, pref)
}

export function writeRangeFilters(filters: Omit<RangeViewPref, 'camera'>): void {
  writeRange({ ...filters, camera: readRangePref().camera })
}

export function writeRangeCamera(camera: RangeCameraPref | null): void {
  const current = readRangePref()
  writeRange({ ...current, camera })
}

function readSiteOverlay(): boolean {
  try {
    return localStorage.getItem(SITE_OVERLAY_KEY) !== '0'
  } catch {
    return true
  }
}

export function defaultMapPref(): MapViewPref {
  return {
    kinds: [...SIGNAL_KINDS],
    hidden: [],
    motion: [...MOTION],
    showQuiet: false,
    showReach: true,
    showSites: true,
    camera: null,
  }
}

export function mapPrefFrom(stored: unknown, siteOverlay: boolean): MapViewPref {
  const value = record(stored)
  if (!value) return defaultMapPref()
  return {
    kinds: pickKnown(value.kinds, SIGNAL_SET, SIGNAL_KINDS),
    hidden: pickKnown<SecurityLabel>(value.hidden, SECURITY_SET, []),
    motion: pickKnown(value.motion, MOTION_SET, MOTION),
    showQuiet: flag(value.showQuiet, false),
    showReach: flag(value.showReach, true),
    showSites: typeof value.showSites === 'boolean' ? value.showSites : siteOverlay,
    camera: readMapCamera(value),
  }
}

export function readMapPref(): MapViewPref {
  return mapPrefFrom(readJson(MAP_KEY), readSiteOverlay())
}

function writeMap(pref: MapViewPref): void {
  writeJson(MAP_KEY, {
    follow: pref.camera == null,
    lat: pref.camera?.lat,
    lon: pref.camera?.lon,
    zoom: pref.camera?.zoom,
    kinds: pref.kinds,
    hidden: pref.hidden,
    motion: pref.motion,
    showQuiet: pref.showQuiet,
    showReach: pref.showReach,
    showSites: pref.showSites,
  })
}

export function writeMapFilters(filters: Omit<MapViewPref, 'camera'>): void {
  writeMap({ ...filters, camera: readMapPref().camera })
}

export function writeMapCamera(camera: MapCameraPref | null): void {
  const current = readMapPref()
  writeMap({ ...current, camera })
}

export function defaultLogPref(): LogViewPref {
  return {
    kinds: [...SIGNAL_KINDS],
    rotatingOnly: false,
    highRiskOnly: false,
    knownExploitedOnly: false,
  }
}

export function readLogPref(): LogViewPref {
  const stored = record(readJson(LOG_KEY))
  if (!stored) return defaultLogPref()
  return {
    kinds: pickKnown(stored.kinds, SIGNAL_SET, SIGNAL_KINDS),
    rotatingOnly: flag(stored.rotatingOnly, false),
    highRiskOnly: flag(stored.highRiskOnly, false),
    knownExploitedOnly: flag(stored.knownExploitedOnly, false),
  }
}

export function writeLogPref(pref: LogViewPref): void {
  writeJson(LOG_KEY, pref)
}

const HEADLESS_KEY = 'observer.headless'

/** Only the stored value `1` turns headless on. Any other stored text stays off. */
export function headlessFrom(stored: string | null): boolean {
  return stored === '1'
}

export function readHeadless(): boolean {
  try {
    return headlessFrom(localStorage.getItem(HEADLESS_KEY))
  } catch {
    return false
  }
}

export function writeHeadless(on: boolean): void {
  try {
    if (on) localStorage.setItem(HEADLESS_KEY, '1')
    else localStorage.removeItem(HEADLESS_KEY)
  } catch {
    // The choice still applies for this visit when storage is blocked.
  }
}

export function readSitesPref(): SitesViewPref {
  const stored = record(readJson(SITES_KEY))
  const filter = stored?.filter
  if (filter === 'critical' || filter === 'review' || filter === 'all') return { filter }
  return { filter: 'critical' }
}

export function writeSitesFilter(filter: SiteFindingsFilter): void {
  if (!SITE_FILTERS.has(filter)) return
  writeJson(SITES_KEY, { filter })
}
