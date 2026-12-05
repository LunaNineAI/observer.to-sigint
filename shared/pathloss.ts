export const PATH_EXPONENT = 2.2
export const DEFAULT_TX_DBM = -59
export const MAX_RANGE_M = 30

// U6+ class ceiling AP. The argument of distanceFromRssi is the reading at 1 m,
// not the datasheet's conducted power. +23 dBm must not be passed in as txPower.
export const AP_REF_24_DBM = -15
export const AP_REF_5_DBM = -20
export const AP_EXPONENT = 2.8
export const AP_MAX_RANGE_M = 800

export function distanceFromRssi(rssi: number, txPower: number | null): number {
  const tx = txPower ?? DEFAULT_TX_DBM
  const raw = 10 ** ((tx - rssi) / (10 * PATH_EXPONENT))
  if (!Number.isFinite(raw)) return MAX_RANGE_M
  return Math.min(MAX_RANGE_M, Math.max(0.3, raw))
}

export function accessPointReferenceDbm(band: string | null | undefined): number {
  const text = (band ?? '').trim().toLowerCase()
  if (text === '2.4' || text === '2.4ghz' || text.startsWith('2.4')) return AP_REF_24_DBM
  return AP_REF_5_DBM
}

export function accessPointRangeM(rssi: number, band: string | null | undefined): number {
  if (!Number.isFinite(rssi)) return AP_MAX_RANGE_M
  const raw = 10 ** ((accessPointReferenceDbm(band) - rssi) / (10 * AP_EXPONENT))
  if (!Number.isFinite(raw)) return AP_MAX_RANGE_M
  return Math.min(AP_MAX_RANGE_M, Math.max(0.3, raw))
}

export function coarseCellRangeM(rssi: number): number {
  const raw = 10 ** ((-40 - rssi) / 35)
  if (!Number.isFinite(raw)) return 2000
  return Math.min(2000, Math.max(50, raw))
}
