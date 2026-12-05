import { findingsArchive } from '../../shared/findingsArchive.js'
import type { UnitSystem } from '../../shared/units.js'
import { isHidden } from './archive.js'
import type { Store } from './store.js'

export async function findingsArchiveFor(store: Store, userId: string, email: string, siteId: string, units: UnitSystem = 'metric'): Promise<Uint8Array> {
  const site = (await store.sites(userId)).find((item) => item.id === siteId) ?? null
  const [networks, devices, cells, range, dispositions, openNetworks, ownedChanges, occupantAlerts, listed, hidden, findingLog, readings] = await Promise.all([
    store.siteNetworks(userId, siteId),
    store.siteDevices(userId, siteId),
    store.siteCells(userId, siteId),
    store.range(userId, siteId),
    store.dispositions(userId),
    store.siteOpen(userId, siteId),
    store.lanChanges(userId, siteId),
    store.occupantAlerts(userId, siteId, null),
    store.reviews(userId),
    store.tombstones(userId),
    store.findingEvents(userId, null, siteId),
    store.compactScans(userId, siteId),
  ])
  const reviews = []
  for (const row of listed) {
    const review = await store.reviewById(userId, row.id)
    if (!review?.digest) continue
    reviews.push({ id: review.id, builtAt: review.builtAt, digest: review.digest })
  }
  return findingsArchive({
    email,
    generatedAt: new Date().toISOString(),
    networks,
    devices,
    cells,
    rooms: range.rooms,
    sites: site ? [site] : [],
    dispositions,
    openNetworks,
    ownedChanges,
    occupantAlerts,
    reviews,
    findingLog,
    readings,
    hidden: (id) => isHidden(hidden, 'ap', id) || isHidden(hidden, 'adv', id),
    units,
  })
}
