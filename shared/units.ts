export type UnitSystem = 'metric' | 'imperial'

/** International foot. */
export const FT_PER_M = 1 / 0.3048
/** Statute mile. */
const M_PER_MI = 1609.344
/** Miles per hour for one meter per second. */
const MPH_PER_MPS = 3600 / M_PER_MI

export function parseUnitSystem(value: unknown): UnitSystem | null {
  if (value === 'metric' || value === 'imperial') return value
  return null
}

export function unitSystemFromBody(body: unknown): UnitSystem | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  return parseUnitSystem((body as { system?: unknown }).system)
}

/** Walk, drive, and fly distances. Metric switches to kilometres at 1000 m. Imperial switches to miles at 1000 ft. */
export function formatDistance(meters: number, system: UnitSystem = 'metric'): string {
  const value = Number.isFinite(meters) ? Math.abs(meters) : 0
  if (system === 'imperial') return imperialDistance(value)
  if (value < 1000) return `${Math.round(value)} m`
  return `${(value / 1000).toFixed(1)} km`
}

/** Whole metres, matching labels that already say `N m`. Imperial uses the foot and mile split. */
export function formatSpan(meters: number, system: UnitSystem = 'metric'): string {
  const value = Number.isFinite(meters) ? meters : 0
  if (system === 'imperial') return imperialDistance(Math.abs(value))
  return `${Math.round(value)} m`
}

/** One decimal place, matching elevation, reach, and room size. */
export function formatFixedLength(meters: number, system: UnitSystem = 'metric'): string {
  const value = Number.isFinite(meters) ? meters : 0
  if (system === 'imperial') return `${(value * FT_PER_M).toFixed(1)} ft`
  return `${value.toFixed(1)} m`
}

/** Tenths without a trailing zero, matching a range estimate. */
export function formatTenthLength(meters: number, system: UnitSystem = 'metric'): string {
  const value = Number.isFinite(meters) ? meters : 0
  if (system === 'imperial') return `${Math.round(value * FT_PER_M * 10) / 10} ft`
  return `${Math.round(value * 10) / 10} m`
}

/** Keeps the stored number's own digits in metric. Imperial uses the foot and mile split. */
export function formatRawLength(meters: number, system: UnitSystem = 'metric'): string {
  if (!Number.isFinite(meters)) return system === 'imperial' ? '0 ft' : '0 m'
  if (system === 'metric') return `${meters} m`
  return imperialDistance(Math.abs(meters))
}

/** Whole metres via `toFixed(0)`, matching a signal distance. */
export function formatCounted(meters: number, system: UnitSystem = 'metric'): string {
  const value = Number.isFinite(meters) ? meters : 0
  if (system === 'imperial') return imperialDistance(Math.abs(value))
  return `${value.toFixed(0)} m`
}

export function formatSpeed(mps: number | null | undefined, system: UnitSystem = 'metric', digits?: number): string {
  const unit = system === 'imperial' ? 'mph' : 'm/s'
  if (mps == null || !Number.isFinite(mps)) return `unknown ${unit}`
  if (system === 'imperial') return `${(mps * MPH_PER_MPS).toFixed(digits ?? 1)} ${unit}`
  if (digits == null) return `${mps} ${unit}`
  return `${mps.toFixed(digits)} ${unit}`
}

export function displayRadius(meters: number, system: UnitSystem): number {
  if (!Number.isFinite(meters)) return 0
  if (system === 'imperial') return Math.round(meters * FT_PER_M)
  return Math.round(meters)
}

export function radiusInputBounds(system: UnitSystem, minM: number, maxM: number): { min: number; max: number } {
  if (system === 'metric') return { min: minM, max: maxM }
  return {
    min: Math.ceil(minM * FT_PER_M),
    max: Math.floor(maxM * FT_PER_M),
  }
}

export function radiusFromInput(value: number, system: UnitSystem, minM: number, maxM: number): number {
  const meters = system === 'imperial' ? value / FT_PER_M : value
  if (!Number.isFinite(meters)) return minM
  return Math.min(maxM, Math.max(minM, meters))
}

function imperialDistance(meters: number): string {
  const feet = meters * FT_PER_M
  if (feet < 1000) return `${Math.round(feet)} ft`
  return `${(meters / M_PER_MI).toFixed(1)} mi`
}
