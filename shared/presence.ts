import { groupAccessPoints, groupAdvertisers, type DeviceLike, type WifiLike } from './accessPoints.js'

type CatalogAccessPoint = { id: string; networks: readonly { bssid: string }[] }

export function catalogAccessPointId(
  ap: { id: string; networks: readonly { bssid: string }[] },
  catalog: readonly CatalogAccessPoint[],
): string {
  const byBssid = new Map<string, string>()
  for (const known of catalog) {
    for (const network of known.networks) byBssid.set(network.bssid.toLowerCase(), known.id)
  }
  for (const network of ap.networks) {
    const id = byBssid.get(network.bssid.toLowerCase())
    if (id) return id
  }
  return ap.id
}

export interface PresenceHit {
  kind: 'ap' | 'adv'
  id: string
  label: string
}

export function presenceKey(hit: Pick<PresenceHit, 'kind' | 'id'>): string {
  return `${hit.kind}:${hit.id}`
}

export function newlyHeard(known: ReadonlySet<string>, heard: readonly PresenceHit[]): PresenceHit[] {
  const seen = new Set<string>()
  const fresh: PresenceHit[] = []
  for (const hit of heard) {
    const key = presenceKey(hit)
    if (known.has(key) || seen.has(key)) continue
    seen.add(key)
    fresh.push(hit)
  }
  return fresh
}

export function heardPresence(
  networks: WifiLike[],
  devices: DeviceLike[],
  catalog: readonly CatalogAccessPoint[] = [],
): PresenceHit[] {
  return [
    ...groupAccessPoints(networks).map((ap) => ({
      kind: 'ap' as const,
      id: catalogAccessPointId(ap, catalog),
      label: ap.label,
    })),
    ...groupAdvertisers(devices).map((group) => ({ kind: 'adv' as const, id: group.id, label: group.label })),
  ]
}
