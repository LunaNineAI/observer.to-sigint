import type { ChangeLog } from '../../shared/changes.js'
import { digestFor } from './alerts.js'
import { isHidden } from './archive.js'
import type { Store } from './store.js'

export const CHANGE_PAGE = 500

export async function changesFor(store: Store, userId: string): Promise<ChangeLog> {
  const [digest, findings, readings, hidden] = await Promise.all([
    digestFor(store, userId, null),
    store.findingEvents(userId, CHANGE_PAGE + 1),
    store.readingSummaries(userId, CHANGE_PAGE + 1),
    store.tombstones(userId),
  ])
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
