import type { ChangeLog } from '../../shared/changes.js'
import { openRows } from '../../shared/security.js'
import { digestFromCatalog } from './alerts.js'
import { isHidden } from './archive.js'
import type { Store } from './store.js'

export const CHANGE_PAGE = 500

export async function changesFor(store: Store, userId: string, siteId: string): Promise<ChangeLog> {
  const site = (await store.sites(userId)).find((item) => item.id === siteId)
  if (!site) {
    return {
      findings: [],
      findingsTruncated: false,
      readings: [],
      readingsTruncated: false,
      openNetworks: [],
      highRisk: [],
      overdueWalks: [],
      occupantAlerts: [],
      ownedChanges: [],
    }
  }
  const [networks, devices, cells, findings, readings, hidden, dispositions, ownedChanges, occupantAlerts, walks] = await Promise.all([
    store.siteNetworks(userId, siteId),
    store.siteDevices(userId, siteId),
    store.siteCells(userId, siteId),
    store.findingEvents(userId, CHANGE_PAGE + 1, siteId),
    store.readingSummaries(userId, CHANGE_PAGE + 1, siteId),
    store.tombstones(userId),
    store.dispositions(userId),
    store.lanChanges(userId, siteId),
    store.occupantAlerts(userId, siteId, null),
    store.walks(userId, siteId),
  ])
  const digest = digestFromCatalog({
    networks,
    devices,
    cells,
    openRows: openRows(networks),
    since: null,
    sites: [site],
    dispositions,
    ownedChanges,
    walksBySite: new Map([[siteId, walks.flatMap((walk) => walk ? [walk] : [])]]),
    occupantAlerts,
  })
  const visible = findings.filter((row) => !isHidden(hidden, 'ap', row.bssid))
  return {
    findings: visible.slice(0, CHANGE_PAGE),
    findingsTruncated: findings.length > CHANGE_PAGE,
    readings: readings.slice(0, CHANGE_PAGE),
    readingsTruncated: readings.length > CHANGE_PAGE,
    openNetworks: digest.openNetworks,
    highRisk: digest.highRisk,
    overdueWalks: digest.overdueWalks ?? [],
    occupantAlerts: digest.occupantAlerts ?? [],
    ownedChanges: digest.ownedChanges ?? [],
  }
}
