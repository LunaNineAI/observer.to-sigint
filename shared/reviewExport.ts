import type { WeeklyReview } from './review.js'
import { macId, sigintFence, sigintRecord, type SigintRecord } from './sigintMap.js'

export function reviewSigintRecords(digest: WeeklyReview): SigintRecord[] {
  return [
    ...(digest.newRadios ?? []).map((row) => sigintRecord({
      kind: row.kind,
      id: row.id,
      label: row.label,
      bssid: row.kind === 'ap' ? macId(row.id) : undefined,
      lat: row.lat,
      lon: row.lon,
      firstSeen: row.firstSeen,
    })),
    ...digest.openNetworks.map((row) => sigintRecord({
      kind: 'open',
      label: row.name,
      security: row.security,
      lastSeen: row.lastSeen,
    })),
    ...digest.highRisk.map((row) => sigintRecord({
      kind: 'high_risk',
      id: row.id ?? undefined,
      label: row.reason,
      risk: 'high',
    })),
    ...(digest.siteFindings ?? []).map((row) => sigintRecord({
      kind: row.kind,
      id: row.detail,
      label: row.label,
      bssid: macId(row.detail),
      site: row.site,
    })),
    ...(digest.siteEvents ?? []).map((row) => sigintRecord({
      kind: row.kind,
      id: row.bssid,
      label: row.label,
      bssid: macId(row.bssid),
      site: row.site,
      severity: row.severity,
      firstSeen: row.at,
    })),
    ...(digest.ownedChanges ?? []).map((row) => sigintRecord({
      kind: 'owned',
      label: row.text,
    })),
    ...(digest.occupantAlerts ?? []).map((row) => sigintRecord({
      kind: 'occupant',
      label: row.detail,
      site: row.site,
      firstSeen: row.at,
    })),
    ...(digest.overdueWalks ?? []).map((row) => sigintRecord({
      kind: 'walk',
      label: `due ${row.dueAt}`,
      site: row.site,
      lastSeen: row.walkedAt ?? undefined,
    })),
  ]
}

export function reviewMarkdown(input: {
  email: string
  builtAt: string
  reviewId: string
  digest: WeeklyReview
}): string {
  const digest = input.digest
  const radios = (digest.newRadios ?? []).map((row) => `- ${row.label} (${row.kind}) ${row.id}`)
  const remainder = digest.newRadioRemainder ?? 0
  if (remainder > 0) radios.push(`- ${remainder} more`)
  return [
    '# Observer.to review',
    '',
    sigintFence({ kind: 'review', generatedAt: input.builtAt, records: reviewSigintRecords(digest) }),
    '',
    `Account: ${input.email}`,
    `Built: ${input.builtAt}`,
    `Review: ${input.reviewId}`,
    '',
    'This file is a download for the signed-in account. It is not a shared link.',
    '',
    '## New radios',
    radios.length ? radios.join('\n') : '- None',
    '',
    '## Open networks',
    lines(digest.openNetworks.map((row) => `${row.name} (${row.security})`)),
    '',
    '## High risk from public research',
    lines(digest.highRisk.map((row) => `${row.name}: ${row.reason}`)),
    '',
    '## Site findings',
    lines((digest.siteFindings ?? []).map((row) => `${row.site}: ${row.label}`)),
    '',
    '## Site events',
    lines((digest.siteEvents ?? []).map((row) => `${row.site}: ${row.label}`)),
    '',
    '## Owned-network changes',
    lines((digest.ownedChanges ?? []).map((row) => row.text)),
    '',
    '## Occupant alerts',
    lines((digest.occupantAlerts ?? []).map((row) => `${row.site}: ${row.detail}`)),
    '',
    '## Walks due',
    lines((digest.overdueWalks ?? []).map((row) => `${row.site} due ${row.dueAt}`)),
    '',
  ].join('\n')
}

export function reviewCsv(digest: WeeklyReview): string {
  const rows = ['kind,id,label,first_seen,lat,lon']
  for (const radio of digest.newRadios ?? []) {
    rows.push([
      radio.kind,
      radio.id,
      csv(radio.label),
      radio.firstSeen,
      radio.lat ?? '',
      radio.lon ?? '',
    ].join(','))
  }
  return `${rows.join('\n')}\n`
}

function lines(rows: string[]): string {
  return rows.length ? rows.map((row) => `- ${row}`).join('\n') : '- None'
}

function csv(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}
