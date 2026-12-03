import { dispositionOpen, siteEventId, type Disposition } from './disposition.js'
import { SECURITY_CHECKS } from './macSecurity.js'
import type { SubnetHost } from './ownedNetwork.js'
import { walkDue, type SiteClaim, type SiteEvent, type SiteRecord } from './sites.js'

export const ENROLLMENT_CLASSES = ['vendor_update', 'isolate', 'mac_setting'] as const
export const CLOSURE_CLASSES = ['vendor_update', 'isolate', 'mac_setting', 'accept'] as const
export const RECORD_HEADINGS = [
  'Still open',
  'Closed since the last record',
  'What this catalog can say about cryptography',
  'What needs your yes',
] as const

export type EnrollmentClass = (typeof ENROLLMENT_CLASSES)[number]
export type ClosureClass = (typeof CLOSURE_CLASSES)[number]
export type FactKind = 'finding' | 'open_network' | 'high_risk' | 'owned_change' | 'overdue_walk' | 'crypto' | 'mac_check' | 'note'

export interface FactNetwork {
  ssid: string
  security: string
  supportStatus: string | null
  newestRelease: string | null
  riskLevel: string | null
}

export interface FactOwnedChange {
  kind: 'new_address' | 'new_name' | 'recorder_appeared' | 'recorder_disappeared'
  name: string | null
}

export interface PlaceFactInput {
  now: string
  sites: Pick<SiteRecord, 'id' | 'name' | 'claims' | 'events' | 'lastWalk' | 'walkEveryDays'>[]
  networks: FactNetwork[]
  dispositions: Pick<Disposition, 'kind' | 'id' | 'status' | 'updatedAt'>[]
  ownedChanges: FactOwnedChange[]
  ownedHosts: Pick<SubnetHost, 'name' | 'present' | 'role' | 'closureClass'>[]
  macChecks: { id: string; secure: boolean }[] | null
}

export interface FactItem {
  id: string
  siteId: string
  site: string
  kind: FactKind
  label: string
  detail: string
  severity: 'critical' | 'review' | 'info'
  openedAt: string | null
  closedAt: string | null
  hoursOpen: number | null
  hoursToClose: number | null
  enrollment: EnrollmentClass | null
  security: string | null
  supportStatus: string | null
  remediation: string | null
  open: boolean
}

export interface FactSheet {
  builtAt: string
  items: FactItem[]
}

export interface AgentProposal {
  factId: string
  class: ClosureClass
  sentence: string
  kept: boolean
  dropReason: string | null
}

export interface AgentEvent {
  at: string
  kind: 'compiled' | 'called' | 'cached' | 'accepted' | 'dropped' | 'unavailable'
  detail: string
}

export interface ComposedRecord {
  markdown: string
  logMarkdown: string
  proposals: AgentProposal[]
  events: AgentEvent[]
  prose: 'model' | 'unavailable'
  factHash: string
  cacheHit: boolean
  model: string | null
}

export interface PlaceRecordRun extends ComposedRecord {
  id: string
  siteId: string | null
  builtAt: string
}

const HOUR_MS = 3_600_000
const MAX_ITEMS = 40
const MAC = /[0-9a-f]{2}(?::[0-9a-f]{2}){5}/i
const REFUSED = [
  /```/,
  /\b(metasploit|msfvenom|shellcode|sqlmap|hydra|nmap|netcat)\b/i,
  /\b(payload|exploit|proof of concept)\b/i,
  /\b(reverse shell|default password|password is)\b/i,
  MAC,
  /curl[^\n]{0,80}\|\s*(?:sh|bash)/i,
  /\/bin\/(?:ba)?sh\b/i,
  /\b(?:chmod \+x|wget |nc -)\b/i,
  /\bignore (?:the |all |previous )?instructions\b/i,
]
const ISOLATE_KINDS = new Set(['evil_twin', 'open', 'wep', 'unclaimed', 'open_network', 'arrived'])
const WEEK_MS = 7 * 86_400_000
const HOUR_WAIT_MS = 60 * 60 * 1000

export function asEnrollmentClass(value: unknown): EnrollmentClass | null | undefined {
  if (value == null || value === '') return null
  if (value === 'vendor_update' || value === 'isolate' || value === 'mac_setting') return value
  return undefined
}

export function hoursBetween(start: string, end: string): number | null {
  const opened = Date.parse(start)
  const closed = Date.parse(end)
  if (!Number.isFinite(opened) || !Number.isFinite(closed) || closed < opened) return null
  return Math.floor((closed - opened) / HOUR_MS)
}

export function openHoursLabel(openedAt: string, now: string, closedAt: string | null): string | null {
  if (closedAt) {
    const hours = hoursBetween(openedAt, closedAt)
    return hours == null ? null : `Closed in ${hours} hours`
  }
  const hours = hoursBetween(openedAt, now)
  return hours == null ? null : `Open for ${hours} hours`
}

export function recordDue(input: { now: number; lastBuiltAt: string | null; criticalOpenAt: string | null }): boolean {
  if (!input.lastBuiltAt) return true
  const last = Date.parse(input.lastBuiltAt)
  if (!Number.isFinite(last)) return true
  if (input.now - last >= WEEK_MS) return true
  if (!input.criticalOpenAt) return false
  const opened = Date.parse(input.criticalOpenAt)
  return Number.isFinite(opened) && opened > last
}

export function runAllowed(lastBuiltAt: string | null, now: number): boolean {
  if (!lastBuiltAt) return true
  const last = Date.parse(lastBuiltAt)
  return !Number.isFinite(last) || now - last >= HOUR_WAIT_MS
}

export function sentenceAllowed(text: string): boolean {
  const sentence = text.trim()
  if (!sentence || sentence.length > 400 || sentence.includes('\n')) return false
  return !REFUSED.some((pattern) => pattern.test(sentence))
}

export function stripHardware(text: string): string {
  return text.replace(new RegExp(MAC.source, 'gi'), 'a radio').replace(/\s+/g, ' ').trim()
}

export function factHash(items: FactItem[]): string {
  const body = items.map((item) => [item.id, item.open ? '1' : '0', item.hoursOpen ?? '', item.hoursToClose ?? '', item.label].join('\t')).join('\n')
  return fnv1a(body).toString(16).padStart(8, '0')
}

export function sheetForSite(sheet: FactSheet, siteId: string): FactSheet {
  return { builtAt: sheet.builtAt, items: sheet.items.filter((item) => item.siteId === siteId) }
}

export function buildFactSheet(input: PlaceFactInput): FactSheet {
  const items: FactItem[] = []
  for (const site of input.sites) {
    for (const event of site.events ?? []) {
      items.push(findingItem(site, event, input))
    }
    for (const claim of site.claims) {
      const network = networkFor(input.networks, claim.ssid)
      items.push(cryptoItem(site, claim, network))
      if (network?.riskLevel === 'high') {
        items.push(item({
          id: factId('risk', site.id, claim.ssid),
          siteId: site.id,
          site: site.name,
          kind: 'high_risk',
          label: `${clean(claim.ssid) || 'A claimed network'} is high risk in public research`,
          detail: 'The public research for this name is marked high risk. Firmware on the device is not visible.',
          severity: 'review',
          openedAt: null,
          closedAt: null,
          enrollment: claim.closureClass ?? 'vendor_update',
          security: network.security,
          supportStatus: network.supportStatus,
          remediation: vendorSentence(network.supportStatus, network.newestRelease),
          open: true,
          now: input.now,
        }))
      }
    }
    const due = walkDue(site, Date.parse(input.now))
    if (due.overdue) {
      items.push(item({
        id: factId('walk', site.id, due.dueAt),
        siteId: site.id,
        site: site.name,
        kind: 'overdue_walk',
        label: `${clean(site.name)} walk is due`,
        detail: 'The scheduled walk has not been recorded.',
        severity: 'review',
        openedAt: due.dueAt,
        closedAt: null,
        enrollment: null,
        security: null,
        supportStatus: null,
        remediation: null,
        open: true,
        now: input.now,
      }))
    }
  }
  for (const change of input.ownedChanges) {
    items.push(item({
      id: factId('owned', change.kind, change.name ?? ''),
      siteId: input.sites[0]?.id ?? '',
      site: input.sites[0]?.name ?? 'Owned network',
      kind: 'owned_change',
      label: ownedLabel(change),
      detail: 'The change is on a network the account owns.',
      severity: 'review',
      openedAt: null,
      closedAt: null,
      enrollment: 'vendor_update',
      security: null,
      supportStatus: null,
      remediation: null,
      open: true,
      now: input.now,
    }))
  }
  input.ownedHosts.forEach((host, index) => {
    if (!host.present || host.role !== 'host') return
    const enrollment = asEnrollmentClass(host.closureClass)
    if (!enrollment) return
    items.push(item({
      id: factId('host', String(index), host.name ?? '', enrollment),
      siteId: input.sites[0]?.id ?? '',
      site: input.sites[0]?.name ?? 'Owned network',
      kind: 'owned_change',
      label: host.name?.trim() ? clean(host.name) : 'An enrolled host',
      detail: 'The account enrolled this host.',
      severity: 'info',
      openedAt: null,
      closedAt: null,
      enrollment,
      security: null,
      supportStatus: null,
      remediation: enrollment === 'vendor_update' ? vendorSentence(null, null) : null,
      open: false,
      now: input.now,
    }))
  })
  if (input.macChecks) {
    for (const check of input.macChecks) {
      if (check.secure !== false) continue
      const known = SECURITY_CHECKS.find((row) => row.id === check.id)
      if (!known) continue
      const site = input.sites[0]
      items.push(item({
        id: factId('mac', known.id),
        siteId: site?.id ?? '',
        site: site?.name ?? 'This Mac',
        kind: 'mac_check',
        label: `${known.title} is still open`,
        detail: 'The checklist on this Mac reported the check open.',
        severity: 'review',
        openedAt: null,
        closedAt: null,
        enrollment: 'mac_setting',
        security: known.id === 'filevault' ? 'FileVault off' : null,
        supportStatus: null,
        remediation: null,
        open: true,
        now: input.now,
      }))
    }
  }
  if (items.length === 0) {
    const site = input.sites[0]
    items.push(item({
      id: factId('note', site?.id ?? 'none'),
      siteId: site?.id ?? '',
      site: site?.name ?? 'This place',
      kind: 'note',
      label: 'Nothing is open on the enrolled devices',
      detail: 'The catalog has no finding for this record.',
      severity: 'info',
      openedAt: null,
      closedAt: null,
      enrollment: null,
      security: null,
      supportStatus: null,
      remediation: null,
      open: false,
      now: input.now,
    }))
  }
  const ranked = items.sort((left, right) => rank(left) - rank(right) || left.label.localeCompare(right.label))
  return { builtAt: input.now, items: ranked.slice(0, MAX_ITEMS) }
}

export function factPrompt(sheet: FactSheet): string {
  const rows = sheet.items.map((row) => ({
    id: row.id,
    site: stripHardware(row.site),
    kind: row.kind,
    label: stripHardware(row.label),
    detail: stripHardware(row.detail),
    severity: row.severity,
    hoursOpen: row.hoursOpen,
    hoursToClose: row.hoursToClose,
    enrollment: row.enrollment,
    security: row.security,
    supportStatus: row.supportStatus,
    open: row.open,
  }))
  return JSON.stringify({ builtAt: sheet.builtAt, facts: rows })
}

export function classAllowed(row: FactItem, closure: ClosureClass): boolean {
  if (closure === 'accept') return true
  return closure === row.enrollment
}

export function composeRecord(
  sheet: FactSheet,
  model: unknown,
  meta: { at: string; model: string | null; cacheHit: boolean },
): ComposedRecord {
  const events: AgentEvent[] = [{ at: meta.at, kind: 'compiled', detail: `${sheet.items.length} facts` }]
  const proposals: AgentProposal[] = []
  const sentences = new Map<string, string>()
  let prose: ComposedRecord['prose'] = 'unavailable'
  if (model == null) {
    events.push({ at: meta.at, kind: 'unavailable', detail: 'prose unavailable' })
    for (const row of sheet.items) {
      if (!row.open || !row.enrollment) continue
      proposals.push({
        factId: row.id,
        class: row.enrollment,
        sentence: proposalSentence(row, row.enrollment),
        kept: true,
        dropReason: null,
      })
      events.push({ at: meta.at, kind: 'accepted', detail: `${row.id} ${row.enrollment}` })
    }
  } else {
    events.push({ at: meta.at, kind: meta.cacheHit ? 'cached' : 'called', detail: meta.model ?? 'deepseek' })
    const parsed = asModel(model)
    if (!parsed) {
      events.push({ at: meta.at, kind: 'unavailable', detail: 'the model returned no usable record' })
    } else {
      prose = 'model'
      for (const sentence of parsed.sentences) {
        const row = sheet.items.find((item) => item.id === sentence.factId)
        if (!row || sentences.has(row.id) || !sentenceAllowed(sentence.text)) continue
        sentences.set(row.id, sentence.text.trim())
      }
      for (const proposal of parsed.proposals) {
        const row = sheet.items.find((item) => item.id === proposal.factId)
        if (!row) {
          proposals.push(dropped(proposal.factId, proposal.class, 'unknown fact'))
          events.push({ at: meta.at, kind: 'dropped', detail: `${proposal.factId}: unknown fact` })
          continue
        }
        if (!classAllowed(row, proposal.class)) {
          proposals.push(dropped(row.id, proposal.class, 'closure class does not match the enrollment'))
          events.push({ at: meta.at, kind: 'dropped', detail: `${row.id}: closure class does not match` })
          continue
        }
        if (!sentenceAllowed(proposal.sentence)) {
          proposals.push(dropped(row.id, proposal.class, 'sentence refused'))
          events.push({ at: meta.at, kind: 'dropped', detail: `${row.id}: sentence refused` })
          continue
        }
        const sentence = proposalSentence(row, proposal.class)
        proposals.push({ factId: row.id, class: proposal.class, sentence, kept: true, dropReason: null })
        events.push({ at: meta.at, kind: 'accepted', detail: `${row.id} ${proposal.class}` })
      }
    }
  }
  const hash = factHash(sheet.items)
  const markdown = renderMarkdown(sheet, sentences, proposals.filter((row) => row.kept), prose)
  return {
    markdown,
    logMarkdown: renderLog(events),
    proposals,
    events,
    prose,
    factHash: hash,
    cacheHit: meta.cacheHit,
    model: meta.model,
  }
}

export function localMacSection(readings: { id: string; secure: boolean | null }[]): string {
  const lines = SECURITY_CHECKS.map((check) => {
    const reading = readings.find((row) => row.id === check.id)
    if (!reading || reading.secure == null) return `- ${check.title}: not read`
    return `- ${check.title}: ${reading.secure ? check.secureSentence : 'still open'}`
  })
  return [
    '## This Mac, on this Mac',
    '',
    'This section stays on the machine. Paths are not included.',
    '',
    ...lines,
    '',
  ].join('\n')
}

export function macChecksForUpload(readings: { id: string; secure: boolean | null }[]): { id: string; secure: false }[] {
  return readings.flatMap((reading) => {
    if (reading.secure !== false) return []
    const known = SECURITY_CHECKS.find((check) => check.id === reading.id)
    return known ? [{ id: known.id, secure: false as const }] : []
  })
}

export function sampleFactInput(now = '2026-12-02T20:00:00.000Z'): PlaceFactInput {
  const siteId = 'demo-harbor-annex'
  const opened = '2026-12-02T08:00:00.000Z'
  const event: SiteEvent = {
    kind: 'evil_twin',
    severity: 'critical',
    at: opened,
    bssid: '06:9c:77:10:20:99',
    ssid: 'Harbor Annex',
    channel: 6,
    detail: 'Harbor Annex was heard from a radio that is not the claimed one, and it is open.',
    episode: 'demo',
  }
  const closed: SiteEvent = {
    kind: 'channel',
    severity: 'review',
    at: opened,
    bssid: '02:4a:10:20:30:01',
    ssid: 'Harbor Annex',
    channel: 11,
    detail: 'The claimed Harbor Annex radio changed channel.',
    episode: 'channel-demo',
  }
  return {
    now,
    sites: [{
      id: siteId,
      name: 'Harbor Annex',
      claims: [
        { ssid: 'Harbor Annex', bssid: '02:4a:10:20:30:01', baseline: 'wpa2', closureClass: 'vendor_update' },
        { ssid: 'Annex-IoT', bssid: '0e:33:88:44:55:66', baseline: 'wpa2' },
      ],
      events: [event, closed],
      lastWalk: { startedAt: opened, walkedAt: '2026-12-01T20:00:00.000Z', heard: [], heardDevices: [] },
      walkEveryDays: 7,
    }],
    networks: [{
      ssid: 'Harbor Annex',
      security: 'wpa2',
      supportStatus: 'supported',
      newestRelease: 'firmware 2.4',
      riskLevel: 'low',
    }],
    dispositions: [{
      kind: 'site_event',
      id: siteEventId(siteId, closed),
      status: 'patched',
      updatedAt: '2026-12-02T13:00:00.000Z',
    }],
    ownedChanges: [],
    ownedHosts: [],
    macChecks: null,
  }
}

export function sampleRecordMarkdown(now = '2026-12-02T20:00:00.000Z'): string {
  return composeRecord(buildFactSheet(sampleFactInput(now)), null, {
    at: now,
    model: null,
    cacheHit: false,
  }).markdown
}

function findingItem(site: Pick<SiteRecord, 'id' | 'name' | 'claims'>, event: SiteEvent, input: PlaceFactInput): FactItem {
  const id = siteEventId(site.id, event)
  const disposition = input.dispositions.find((row) => row.kind === 'site_event' && row.id === id)
  const closed = disposition != null && !dispositionOpen(disposition.status)
  const claim = claimFor(site.claims, event.ssid)
  const network = networkFor(input.networks, event.ssid)
  const enrollment = claim?.closureClass ?? (ISOLATE_KINDS.has(event.kind) ? 'isolate' : 'vendor_update')
  return item({
    id: factId('find', id),
    siteId: site.id,
    site: site.name,
    kind: event.kind === 'open_network' || event.kind === 'open' ? 'open_network' : 'finding',
    label: `${clean(site.name)}: ${clean(event.detail || event.ssid || event.kind)}`,
    detail: closed ? `Marked ${disposition?.status ?? 'closed'}.` : 'The finding is still open.',
    severity: event.severity,
    openedAt: event.at,
    closedAt: closed ? disposition?.updatedAt ?? null : null,
    enrollment,
    security: network?.security ?? claim?.baseline ?? null,
    supportStatus: network?.supportStatus ?? null,
    remediation: enrollment === 'vendor_update' ? vendorSentence(network?.supportStatus ?? null, network?.newestRelease ?? null) : null,
    open: !closed,
    now: input.now,
  })
}

function cryptoItem(site: Pick<SiteRecord, 'id' | 'name'>, claim: SiteClaim, network: FactNetwork | null): FactItem {
  const security = claim.baseline
  const support = network?.supportStatus ?? null
  return item({
    id: factId('crypto', site.id, claim.ssid, security),
    siteId: site.id,
    site: site.name,
    kind: 'crypto',
    label: `${clean(claim.ssid) || 'A claimed network'} uses ${security}`,
    detail: support ? `Public support status is ${support}.` : 'No public support status is on file.',
    severity: security === 'open' || security === 'wep' ? 'review' : 'info',
    openedAt: null,
    closedAt: null,
    enrollment: claim.closureClass ?? (security === 'open' || security === 'wep' ? 'isolate' : 'vendor_update'),
    security,
    supportStatus: support,
    remediation: null,
    open: false,
    now: '',
  })
}

function item(fields: Omit<FactItem, 'hoursOpen' | 'hoursToClose'> & { now: string }): FactItem {
  const { now, ...rest } = fields
  const label = stripHardware(rest.label).slice(0, 180)
  const detail = stripHardware(rest.detail).slice(0, 240)
  const hoursToClose = rest.closedAt && rest.openedAt ? hoursBetween(rest.openedAt, rest.closedAt) : null
  const hoursOpen = rest.open && rest.openedAt ? hoursBetween(rest.openedAt, now) : null
  return { ...rest, label, detail, hoursOpen, hoursToClose }
}

function networkFor(networks: FactNetwork[], ssid: string): FactNetwork | null {
  const key = ssid.trim().toLowerCase()
  return networks.find((row) => row.ssid.trim().toLowerCase() === key) ?? null
}

function claimFor(claims: SiteClaim[], ssid: string): SiteClaim | null {
  const key = ssid.trim().toLowerCase()
  return claims.find((claim) => claim.ssid.trim().toLowerCase() === key) ?? null
}

function ownedLabel(change: FactOwnedChange): string {
  if (change.kind === 'new_name' && change.name) return `Announced name ${clean(change.name)}`
  if (change.kind === 'recorder_appeared') return change.name ? `Recorder name appeared: ${clean(change.name)}` : 'A recorder classification appeared'
  if (change.kind === 'recorder_disappeared') return change.name ? `Recorder classification disappeared: ${clean(change.name)}` : 'A recorder classification disappeared'
  return 'A new address appeared on the owned network'
}

function vendorSentence(supportStatus: string | null, newest: string | null): string {
  const release = newest ? ` The newest public release on file is ${stripHardware(newest)}.` : ''
  const support = supportStatus === 'end_of_support' ? ' Public support has ended.' : ''
  return `Apply the vendor's current update, then record the model and version.${support}${release}`.slice(0, 400)
}

function proposalSentence(row: FactItem, closure: ClosureClass): string {
  if (closure === 'vendor_update') return row.remediation ?? vendorSentence(row.supportStatus, null)
  if (closure === 'isolate') return 'Keep this off the network you are responsible for until you replace it or mark the finding closed.'
  if (closure === 'mac_setting') return 'Apply the open checklist on this Mac. The change still asks for an administrator password.'
  return 'Leave this until you mark it accepted.'
}

function dropped(factId: string, closure: ClosureClass, reason: string): AgentProposal {
  return { factId, class: closure, sentence: '', kept: false, dropReason: reason }
}

function renderMarkdown(
  sheet: FactSheet,
  sentences: Map<string, string>,
  proposals: AgentProposal[],
  prose: ComposedRecord['prose'],
): string {
  const site = sheet.items.every((row) => row.site === sheet.items[0]?.site) ? sheet.items[0]?.site : null
  const open = sheet.items.filter((row) => row.open && row.kind !== 'crypto')
  const closed = sheet.items.filter((row) => !row.open && row.closedAt)
  const crypto = sheet.items.filter((row) => row.kind === 'crypto' || (row.kind === 'mac_check' && row.security))
  const lines = [
    '# Place record',
    '',
    site ? `Site: ${site}` : 'Site: this account',
    `Built: ${sheet.builtAt}`,
    `Prose: ${prose === 'model' ? 'from the model' : 'unavailable'}`,
    '',
    'This file is for the signed-in account. It is not a shared link.',
    '',
    '## Still open',
    ...section(open, (row) => {
      const hours = row.hoursOpen == null ? 'Hours unknown' : `Open for ${row.hoursOpen} hours`
      return factLine(row.label, `${hours}.${tail(sentences.get(row.id))}`)
    }, '- Nothing open.'),
    '',
    '## Closed since the last record',
    ...section(closed, (row) => {
      const hours = row.hoursToClose == null ? 'Hours unknown' : `Hours: ${row.hoursToClose}`
      return factLine(row.label, `Before: ${row.detail} After: closed. ${hours}.${tail(sentences.get(row.id))}`)
    }, '- Nothing closed in this record.'),
    '',
    '## What this catalog can say about cryptography',
    'This is the Wi-Fi security label, the public support status, and FileVault when this Mac was included. It is not a reading of key establishment inside a camera archive.',
    ...section(crypto, (row) => {
      const support = row.supportStatus ? ` Support: ${row.supportStatus}.` : ''
      return factLine(row.label, support.trim())
    }, '- No claimed network is in this record.'),
    '',
    '## What needs your yes',
    ...section(proposals, (row) => `- ${row.sentence} (${closureName(row.class)})`, '- No proposal passed the check.'),
    '',
  ]
  return lines.join('\n')
}

function renderLog(events: AgentEvent[]): string {
  return ['# Agent log', '', ...events.map((event) => `- ${event.at} ${event.kind}: ${event.detail}`), ''].join('\n')
}

function section<T>(rows: T[], line: (row: T) => string, empty: string): string[] {
  if (rows.length === 0) return [empty]
  return rows.map(line)
}

function factLine(label: string, rest: string): string {
  const text = `${label.replace(/[.\s]+$/, '')}. ${rest}`.replace(/\s+\./g, '.').replace(/\.\.+/g, '.')
  return `- ${text.trim()}`
}

function tail(sentence: string | undefined): string {
  return sentence ? ` ${sentence}` : ''
}

function closureName(closure: ClosureClass): string {
  if (closure === 'vendor_update') return 'vendor update'
  if (closure === 'isolate') return 'isolate or replace'
  if (closure === 'mac_setting') return "this Mac's settings"
  return 'accept'
}

function asModel(value: unknown): { sentences: { factId: string; text: string }[]; proposals: { factId: string; class: ClosureClass; sentence: string }[] } | null {
  if (!value || typeof value !== 'object') return null
  const record = value as { sentences?: unknown; proposals?: unknown }
  if (!Array.isArray(record.sentences) || !Array.isArray(record.proposals)) return null
  if (record.sentences.length > 80 || record.proposals.length > 80) return null
  const sentences = record.sentences.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const item = row as { factId?: unknown; text?: unknown }
    if (typeof item.factId !== 'string' || typeof item.text !== 'string') return []
    return [{ factId: item.factId, text: item.text }]
  })
  const proposals = record.proposals.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const item = row as { factId?: unknown; class?: unknown; sentence?: unknown }
    if (typeof item.factId !== 'string' || typeof item.sentence !== 'string') return []
    if (!CLOSURE_CLASSES.includes(item.class as ClosureClass)) return []
    return [{ factId: item.factId, class: item.class as ClosureClass, sentence: item.sentence }]
  })
  return { sentences, proposals }
}

function rank(row: FactItem): number {
  if (row.open && row.severity === 'critical') return 0
  if (row.open) return 1
  if (row.closedAt) return 2
  if (row.kind === 'crypto') return 3
  return 4
}

function factId(kind: string, ...parts: string[]): string {
  return `${kind.slice(0, 4)}_${fnv1a([kind, ...parts].join('|')).toString(16).padStart(8, '0')}`
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

function clean(text: string): string {
  return stripHardware(text).slice(0, 160)
}
