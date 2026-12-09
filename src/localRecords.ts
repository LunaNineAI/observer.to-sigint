import type { Disposition, DispositionKind, DispositionStatus } from '../shared/disposition'
import type { SiteDraft, SiteRecord } from '../shared/sites'
import type { UnitSystem } from '../shared/units'

const SITES = 'observer.local.sites'
const DISPOSITIONS = 'observer.local.dispositions'
const UNITS = 'observer.units'
const RETENTION = 'observer.local.retention'

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown
  } catch {
    return null
  }
}

function writeJson(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value))
}

function isSite(value: unknown): value is SiteRecord {
  if (!value || typeof value !== 'object') return false
  const site = value as { id?: unknown; name?: unknown; boundary?: unknown }
  return typeof site.id === 'string' && typeof site.name === 'string' && Boolean(site.boundary)
}

export function localSites(): SiteRecord[] {
  const parsed = readJson(SITES)
  return Array.isArray(parsed) ? parsed.filter(isSite) : []
}

export function writeLocalSite(draft: SiteDraft, id?: string): SiteRecord {
  const sites = localSites()
  const existing = id ? sites.find((site) => site.id === id) : undefined
  const record: SiteRecord = {
    lastWalk: null,
    radios: [],
    events: [],
    ...existing,
    id: existing?.id ?? id ?? crypto.randomUUID(),
    name: draft.name,
    boundary: draft.boundary,
    claims: draft.claims,
    advertiserClaims: draft.advertiserClaims ?? existing?.advertiserClaims,
    floor: draft.floor,
    walkEveryDays: draft.walkEveryDays,
    address: draft.address,
  }
  writeJson(SITES, [record, ...sites.filter((site) => site.id !== record.id)])
  return record
}

export function removeLocalSite(id: string): void {
  writeJson(SITES, localSites().filter((site) => site.id !== id))
}

function isDisposition(value: unknown): value is Disposition {
  if (!value || typeof value !== 'object') return false
  const row = value as { kind?: unknown; id?: unknown; status?: unknown; note?: unknown }
  return typeof row.kind === 'string' && typeof row.id === 'string' && typeof row.status === 'string' && typeof row.note === 'string'
}

export function localDispositions(): Disposition[] {
  const parsed = readJson(DISPOSITIONS)
  return Array.isArray(parsed) ? parsed.filter(isDisposition) : []
}

export function writeLocalDisposition(body: {
  kind: DispositionKind
  id: string
  status: DispositionStatus
  note: string
  model?: string
  firmware?: string
  assignee?: string
  dueAt?: string | null
}): Disposition {
  const saved: Disposition = { ...body, updatedAt: new Date().toISOString() }
  const next = [saved, ...localDispositions().filter((row) => row.kind !== body.kind || row.id !== body.id)]
  writeJson(DISPOSITIONS, next)
  return saved
}

export function clearLocalDisposition(kind: DispositionKind, id: string): void {
  writeJson(DISPOSITIONS, localDispositions().filter((row) => row.kind !== kind || row.id !== id))
}

export function localUnits(): UnitSystem {
  return localStorage.getItem(UNITS) === 'imperial' ? 'imperial' : 'metric'
}

export function writeLocalUnits(system: UnitSystem): UnitSystem {
  const units = system === 'imperial' ? 'imperial' : 'metric'
  localStorage.setItem(UNITS, units)
  return units
}

export function localRetention(): number {
  const parsed = readJson(RETENTION)
  return parsed === 7 || parsed === 30 || parsed === 90 ? parsed : 90
}

export function writeLocalRetention(days: number): number {
  const observationDays = days === 7 || days === 30 || days === 90 ? days : 90
  writeJson(RETENTION, observationDays)
  return observationDays
}
