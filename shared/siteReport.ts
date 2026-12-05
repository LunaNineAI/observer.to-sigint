import type { Disposition, DispositionStatus } from './disposition.js'
import { dispositionLabel } from './disposition.js'
import { boundaryLabel, siteDiff, type HeardBeacon, type SiteEvent, type SiteRecord } from './sites.js'
import type { UnitSystem } from './units.js'
import { ownedChangeText, type OwnedChange } from './ownedDiff.js'
import { macId, sigintFence, sigintRecord, type SigintRecord } from './sigintMap.js'

export interface ReportRisk {
  name: string
  reason: string
  status: DispositionStatus | null
  note: string
}

export interface SiteReport {
  generatedAt: string
  site: SiteRecord
  openNetworks: { label: string; security: string }[]
  highRisk: ReportRisk[]
  dispositions: { name: string; status: DispositionStatus; note: string }[]
  ownedChanges: OwnedChange[]
}

export function openBeacons(heard: HeardBeacon[]): { label: string; security: string }[] {
  const rows = new Map<string, { label: string; security: string }>()
  for (const beacon of heard) {
    if (beacon.security !== 'open' && beacon.security !== 'owe') continue
    const label = beacon.ssid.trim() || 'Hidden network'
    const key = label.toLowerCase()
    if (!rows.has(key)) rows.set(key, { label, security: beacon.security })
  }
  return [...rows.values()]
}

function eventLine(site: SiteRecord, event: SiteEvent): string {
  const radio = (site.radios ?? []).find((item) => item.bssid === event.bssid)
  const first = radio?.firstSeen ?? event.at
  const last = radio?.lastSeen ?? event.at
  return `${event.detail} (${event.bssid}), first seen ${first}, last seen ${last}`
}

function line(text: string): string {
  return `- ${text}`
}

function block(title: string, rows: string[]): string[] {
  return [title, '', ...(rows.length ? rows.map(line) : [line('None')]), '']
}

export function siteReportRecords(report: SiteReport): SigintRecord[] {
  const diff = siteDiff(report.site)
  const site = report.site.name
  const records: SigintRecord[] = []
  for (const event of report.site.events ?? []) {
    const radio = (report.site.radios ?? []).find((item) => item.bssid === event.bssid)
    records.push(sigintRecord({
      kind: event.kind,
      id: event.bssid,
      label: event.detail,
      ssid: event.ssid,
      bssid: macId(event.bssid),
      channel: event.channel ?? undefined,
      site,
      severity: event.severity,
      firstSeen: radio?.firstSeen ?? event.at,
      lastSeen: radio?.lastSeen ?? event.at,
    }))
  }
  for (const beacon of [...diff.heardAndExpected, ...diff.heardNotListed]) {
    records.push(heardRecord(site, beacon, diff.heardNotListed.includes(beacon) ? 'not_listed' : 'heard'))
  }
  for (const claim of diff.expectedMissing) {
    records.push(sigintRecord({
      kind: 'missing',
      id: claim.bssid ?? claim.ssid,
      label: claim.ssid.trim() || 'Hidden network',
      ssid: claim.ssid,
      bssid: macId(claim.bssid),
      security: claim.baseline,
      site,
    }))
  }
  for (const change of diff.securityChanges) {
    records.push(sigintRecord({
      kind: 'security',
      id: change.beacon.bssid,
      label: `${change.beacon.ssid.trim() || 'Hidden network'} heard as ${change.beacon.security}, baseline ${change.baseline}`,
      ssid: change.beacon.ssid,
      bssid: macId(change.beacon.bssid),
      security: change.beacon.security,
      channel: change.beacon.channel ?? undefined,
      rssi: change.beacon.rssi ?? undefined,
      site,
    }))
  }
  for (const row of report.openNetworks) {
    records.push(sigintRecord({ kind: 'open', label: row.label, security: row.security, site }))
  }
  for (const row of report.highRisk) {
    records.push(sigintRecord({
      kind: 'high_risk',
      id: row.name,
      label: row.reason,
      site,
      risk: 'high',
    }))
  }
  for (const row of report.dispositions) {
    records.push(sigintRecord({
      kind: 'disposition',
      id: row.name,
      label: [dispositionLabel(row.status), row.note].filter(Boolean).join('. '),
      site,
    }))
  }
  for (const change of report.ownedChanges) {
    records.push(sigintRecord({
      kind: change.kind,
      id: change.ip,
      label: ownedChangeText(change),
      site,
    }))
  }
  return records
}

function heardRecord(site: string, beacon: HeardBeacon, kind: 'heard' | 'not_listed'): SigintRecord {
  return sigintRecord({
    kind,
    id: beacon.bssid,
    label: beacon.ssid.trim() || (kind === 'not_listed' ? 'Hidden network' : beacon.bssid),
    ssid: beacon.ssid,
    bssid: macId(beacon.bssid),
    security: beacon.security,
    channel: beacon.channel ?? undefined,
    rssi: beacon.rssi ?? undefined,
    site,
  })
}

export function siteReportMarkdown(report: SiteReport, system: UnitSystem = 'metric'): string {
  const diff = siteDiff(report.site)
  const walked = report.site.lastWalk?.walkedAt ?? 'not walked yet'
  const claimed = report.site.claims.filter((claim) => claim.bssid).length
  return [
    `# ${report.site.name}`,
    '',
    sigintFence({ kind: 'site_report', generatedAt: report.generatedAt, records: siteReportRecords(report) }),
    '',
    'Observer.to site report. This pack is an export of one site on the signed-in account. It does not grant access to another account.',
    '',
    '## Walk coverage',
    '',
    `- Boundary: ${boundaryLabel(report.site.boundary, system)}`,
    `- Last walked: ${walked}`,
    `- Claimed radios: ${claimed}`,
    `- Heard and expected: ${diff.heardAndExpected.length}`,
    '',
    ...block('## Events', (report.site.events ?? []).map((event) => eventLine(report.site, event))),
    ...block('## Heard and expected', diff.heardAndExpected.map((beacon) => {
      const name = beacon.ssid.trim() || beacon.bssid
      return `${name} (${beacon.security}) ${beacon.bssid}`
    })),
    ...block('## Heard and not on the list', diff.heardNotListed.map((beacon) => {
      const name = beacon.ssid.trim() || 'Hidden network'
      return `${name} (${beacon.security}) ${beacon.bssid}`
    })),
    ...block('## Expected and missing', diff.expectedMissing.map((claim) => {
      const name = claim.ssid.trim() || 'Hidden network'
      return claim.bssid ? `${name} ${claim.bssid}` : name
    })),
    ...block('## Security changes', diff.securityChanges.map((change) => {
      const name = change.beacon.ssid.trim() || 'Hidden network'
      return `${name} heard as ${change.beacon.security}, baseline ${change.baseline} (${change.beacon.bssid})`
    })),
    ...block('## Open networks on this walk', report.openNetworks.map((row) => `${row.label} (${row.security})`)),
    ...block('## High-risk research', report.highRisk.map((row) => {
      const status = row.status ? `, ${dispositionLabel(row.status)}` : ''
      const note = row.note ? `. ${row.note}` : ''
      return `${row.name}: ${row.reason}${status}${note}`
    })),
    ...block('## Dispositions', report.dispositions.map((row) => {
      const note = row.note ? `. ${row.note}` : ''
      return `${row.name}: ${dispositionLabel(row.status)}${note}`
    })),
    ...block('## Owned-network changes', report.ownedChanges.map(ownedChangeText)),
    'This report uses public beacons and the owned-network inventory already saved on this account. It does not open video, try passwords, or record traffic.',
    '',
    `Generated ${report.generatedAt}`,
    '',
  ].join('\n')
}

export function dispositionsFor(reportDispositions: Disposition[], names: Map<string, string>): SiteReport['dispositions'] {
  return reportDispositions.map((item) => ({
    name: names.get(`${item.kind}:${item.id}`) ?? item.id,
    status: item.status,
    note: item.note,
  }))
}
