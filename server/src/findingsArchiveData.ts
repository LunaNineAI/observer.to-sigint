import { findingsArchive } from '../../shared/findingsArchive.js'
import { isHidden } from './archive.js'
import type { Store } from './store.js'

export async function findingsArchiveFor(store: Store, userId: string, email: string): Promise<Uint8Array> {
  const [networks, devices, cells, range, sites, dispositions, openNetworks, ownedChanges, occupantAlerts, listed, hidden, findingLog, readings] = await Promise.all([
    store.catalog(userId),
    store.devices(userId),
    store.cells(userId),
    store.range(userId),
    store.sites(userId),
    store.dispositions(userId),
    store.open(userId),
    store.lanChanges(userId),
    store.occupantAlerts(userId, null, null),
    store.reviews(userId),
    store.tombstones(userId),
    store.findingEvents(userId, null),
    store.compactScans(userId),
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
    sites,
    dispositions,
    openNetworks,
    ownedChanges,
    occupantAlerts,
    reviews,
    findingLog,
    readings,
    hidden: (id) => isHidden(hidden, 'ap', id) || isHidden(hidden, 'adv', id),
  })
}
