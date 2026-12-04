export const V_SLOW_MPS = 0.82
export const V_MAX_MPS = 44.704
export const SCAN_FLOOR_SECONDS = 3
export const SCAN_MIN_SECONDS = 0.1
export const DEFAULT_RADIUS_M = 91.4
export const MIN_RADIUS_M = 50
export const MAX_RADIUS_M = 500

export function clampRadius(meters: number | null): number {
  if (meters == null || !Number.isFinite(meters) || meters < 10) return DEFAULT_RADIUS_M
  return Math.min(MAX_RADIUS_M, Math.max(MIN_RADIUS_M, meters))
}

export function clampSpeed(speedMps: number | null): number {
  if (speedMps == null || !Number.isFinite(speedMps)) return V_MAX_MPS
  return Math.min(V_MAX_MPS, Math.max(V_SLOW_MPS, speedMps))
}

/** GPS, Wi-Fi, and Bluetooth are one sample, every three seconds, at any speed. */
export function scanPeriodFor(speedMps: number | null): number {
  void speedMps
  return SCAN_FLOOR_SECONDS
}

export function keepSweep(input: {
  networks: readonly { bssid?: string | null }[]
  devices: readonly { address?: string | null }[]
  lat: number | null
  lon: number | null
}): boolean {
  if (input.networks.some((network) => Boolean(network.bssid?.trim()))) return true
  if (input.devices.some((device) => Boolean(device.address?.trim()))) return true
  return input.lat != null && input.lon != null && Number.isFinite(input.lat) && Number.isFinite(input.lon)
}

export function timingFor(radiusM: number, speedMps: number | null): {
  speed: number
  dwellSeconds: number
  scanPeriodSeconds: number
} {
  const speed = clampSpeed(speedMps)
  const dwellSeconds = (2 * radiusM) / speed
  return {
    speed,
    dwellSeconds,
    scanPeriodSeconds: scanPeriodFor(speedMps),
  }
}
