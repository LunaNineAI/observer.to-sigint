import type { PlacedAnchor } from './anchor.js'
import type { LocalCatalog } from './catalog.js'

function roundDegree(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return ''
  return String(Math.round(value * 1e5))
}

function minuteBucket(iso: string | null | undefined): string {
  if (!iso) return ''
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  return String(Math.floor(time / 60_000))
}

/** Stable picture of what the map and volume draw. A quiet lastSeen tick does not change it. */
export function catalogPictureKey(
  catalog: LocalCatalog,
  radiusM: number,
  anchor: PlacedAnchor | null,
  circleIds: readonly string[],
): string {
  const heardWifi = new Set(catalog.heardBssids.map((id) => id.toLowerCase()))
  const latest = (catalog.history ?? []).at(-1)
  const heardBle = new Set((latest?.devices ?? []).map((device) => device.address.toLowerCase()))
  const lines = [
    `phone:${roundDegree(catalog.phone.lat)}:${roundDegree(catalog.phone.lon)}`,
    `postal:${(catalog.postalCodes ?? []).join(',')}`,
    `radius:${Number.isFinite(radiusM) ? Math.round(radiusM) : ''}`,
    anchor ? `anchor:${anchor.bssid.toLowerCase()}:${roundDegree(anchor.lat)}:${roundDegree(anchor.lon)}` : 'anchor:',
    `circle:${circleIds.map((id) => id.toLowerCase()).sort().join(',')}`,
  ]
  const radios: string[] = []
  for (const network of catalog.networks) {
    const id = network.bssid.toLowerCase()
    const heard = heardWifi.has(id)
    radios.push([
      'w',
      id,
      network.ssid,
      network.lastRssi,
      roundDegree(network.bestLat),
      roundDegree(network.bestLon),
      roundDegree(network.lastLat),
      roundDegree(network.lastLon),
      network.mobility ?? '',
      heard ? 'live' : minuteBucket(network.lastSeen),
      (network.postalCodes ?? []).join(','),
    ].join(':'))
  }
  for (const device of catalog.devices ?? []) {
    const id = device.address.toLowerCase()
    const heard = heardBle.has(id)
    radios.push([
      'b',
      id,
      device.name ?? '',
      device.lastRssi,
      roundDegree(device.bestLat),
      roundDegree(device.bestLon),
      roundDegree(device.lastLat),
      roundDegree(device.lastLon),
      device.mobility ?? '',
      heard ? 'live' : minuteBucket(device.lastSeen),
      (device.postalCodes ?? []).join(','),
    ].join(':'))
  }
  for (const cell of catalog.cells ?? []) {
    radios.push([
      'c',
      cell.key,
      cell.lastRssi,
      roundDegree(cell.siteLat),
      roundDegree(cell.siteLon),
      roundDegree(cell.bestLat),
      roundDegree(cell.bestLon),
    ].join(':'))
  }
  for (const room of catalog.rooms ?? []) {
    radios.push(['r', room.id, roundDegree(room.lat), roundDegree(room.lon)].join(':'))
  }
  radios.sort()
  return [...lines, ...radios].join('\n')
}

export function holdPicture<T extends { waiting: number; count: number; syncedNow: number }>(
  previous: { view: T; key: string } | null,
  next: T,
  key: string,
): T {
  if (!previous || previous.key !== key) return next
  if (previous.view.waiting === next.waiting && previous.view.count === next.count && previous.view.syncedNow === next.syncedNow) {
    return previous.view
  }
  return { ...previous.view, waiting: next.waiting, count: next.count, syncedNow: next.syncedNow }
}
