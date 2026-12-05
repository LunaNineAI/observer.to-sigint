import { groupAccessPoints, groupAdvertisers } from './accessPoints.js'
import type { LoggedFinding } from './changes.js'
import { dispositionLabel, dispositionOpen, type Disposition } from './disposition.js'
import { catalogForensicsMarkdown, catalogSigintRecords } from './forensics.js'
import { ownedChangeText, type OwnedChange } from './ownedDiff.js'
import type { OccupantAlert } from './occupancy.js'
import type { CompactScan } from './replay.js'
import { reviewMarkdown, reviewSigintRecords } from './reviewExport.js'
import type { WeeklyReview } from './review.js'
import { macId, SIGINT_SCHEMA, sigintFence, sigintRecord, type SigintRecord } from './sigintMap.js'
import { openBeacons, siteReportMarkdown, siteReportRecords, type SiteReport } from './siteReport.js'
import { reviewSiteEvents, siteFindings, type SiteRecord } from './sites.js'
import type { UnitSystem } from './units.js'
import type { CellRecord, DeviceEnrichment, DeviceRecord, NetworkRecord, OpenRow, Room } from './types.js'

export interface FindingsArchiveInput {
  email: string
  generatedAt: string
  networks: NetworkRecord[]
  devices?: DeviceRecord[]
  cells?: CellRecord[]
  rooms?: Room[]
  sites?: SiteRecord[]
  dispositions?: Disposition[]
  openNetworks?: OpenRow[]
  ownedChanges?: OwnedChange[]
  occupantAlerts?: OccupantAlert[]
  reviews?: { id: string; builtAt: string; digest: WeeklyReview }[]
  findingLog?: LoggedFinding[]
  readings?: CompactScan[]
  hidden?: (id: string) => boolean
  units?: UnitSystem
}

interface ArchiveFile {
  path: string
  kind: string
  records: number
  text: string
}

export async function findingsArchive(input: FindingsArchiveInput): Promise<Uint8Array> {
  const hidden = input.hidden ?? (() => false)
  const networks = input.networks.filter((network) => keep(network.bssid, hidden))
  const devices = (input.devices ?? []).filter((device) => keep(device.address, hidden))
  const cells = input.cells ?? []
  const rooms = input.rooms ?? []
  const system = input.units ?? 'metric'
  const sites = (input.sites ?? []).map((site) => visibleSite(site, hidden))
  const dispositions = input.dispositions ?? []
  const ownedChanges = input.ownedChanges ?? []
  const open = (input.openNetworks ?? []).filter((row) => row.bssids.length === 0 || row.bssids.some((bssid) => keep(bssid, hidden)))
  const findings = sites.flatMap((site) => siteFindings(site).filter((finding) => keep(finding.detail, hidden)))
  const events = sites.flatMap((site) => reviewSiteEvents(site, null).map((event) => ({ site: site.name, event })))
  const logged = (input.findingLog ?? []).filter((finding) => keep(finding.bssid, hidden))
  const risk = highRisk(networks, devices)
  const opened = openRecords(open)
  const owned = ownedRecords(ownedChanges)
  const occupants = occupantRecords(input.occupantAlerts ?? [])
  const marked = dispositionRecords(dispositions)
  const used = new Set<string>()
  const files: ArchiveFile[] = [
    mapped('findings.md', 'Findings', 'site_findings', input.generatedAt, findings.map((finding) => sigintRecord({
      kind: finding.kind,
      id: finding.detail,
      label: finding.label,
      bssid: macId(finding.detail),
      site: finding.site,
    })), findings.map((finding) => `${finding.site}: ${finding.label}`), used),
    mapped('finding-log.md', 'Finding log', 'finding_log', input.generatedAt, logged.map((finding) => sigintRecord({
      kind: finding.kind,
      id: finding.bssid,
      label: finding.detail,
      ssid: finding.ssid,
      bssid: macId(finding.bssid),
      channel: finding.channel ?? undefined,
      site: finding.site,
      severity: finding.severity,
      firstSeen: finding.at,
    })), logged.map((finding) => `${finding.at} ${finding.site}: ${finding.detail} (${finding.bssid})`), used),
    mapped('events.md', 'Events', 'site_events', input.generatedAt, events.map(({ site, event }) => sigintRecord({
      kind: event.kind,
      id: event.bssid,
      label: event.detail,
      ssid: event.ssid,
      bssid: macId(event.bssid),
      channel: event.channel ?? undefined,
      site,
      severity: event.severity,
      firstSeen: event.at,
    })), events.map(({ site, event }) => `${site}: ${event.detail} (${event.bssid}), ${event.severity}`), used),
    {
      path: claim('radios.md', used),
      kind: 'catalog',
      records: catalogSigintRecords(networks, { devices, cells, rooms }).length,
      text: await catalogForensicsMarkdown(networks, { devices, cells, rooms }, input.generatedAt, system),
    },
    mapped('open-networks.md', 'Open networks', 'open_networks', input.generatedAt, opened.records, opened.lines, used),
    mapped('high-risk.md', 'High risk from public research', 'high_risk', input.generatedAt, risk.records, risk.lines, used),
    mapped('owned-network.md', 'Owned-network changes', 'owned_network', input.generatedAt, owned.records, owned.lines, used),
    mapped('occupants.md', 'Occupant alerts', 'occupants', input.generatedAt, occupants.records, occupants.lines, used),
    mapped('dispositions.md', 'Dispositions', 'dispositions', input.generatedAt, marked.records, marked.lines, used),
    ...readingFiles(input.readings ?? [], hidden, used),
  ]
  for (const site of sites) {
    const report = reportFor(site, networks, devices, dispositions, ownedChanges, input.generatedAt)
    files.push({
      path: claim(siteFileName(site), used),
      kind: 'site_report',
      records: siteReportRecords(report).length,
      text: siteReportMarkdown(report, system),
    })
  }
  for (const review of input.reviews ?? []) {
    const path = reviewFileName(review.id)
    if (!path) continue
    files.push({
      path: claim(path, used),
      kind: 'review',
      records: reviewSigintRecords(review.digest).length,
      text: reviewMarkdown({
        email: input.email,
        builtAt: review.builtAt,
        reviewId: review.id,
        digest: review.digest,
      }),
    })
  }
  const listed = [
    { path: 'README.md', kind: 'archive', records: 0 },
    { path: 'index.json', kind: 'index', records: 0 },
    ...files.map((file) => ({ path: file.path, kind: file.kind, records: file.records })),
  ]
  const index = `${JSON.stringify({ schema: SIGINT_SCHEMA, generatedAt: input.generatedAt, files: listed }, null, 2)}\n`
  const encoded = new TextEncoder()
  return zipStore([
    { name: 'README.md', data: encoded.encode(readme(input.email, input.generatedAt)) },
    { name: 'index.json', data: encoded.encode(index) },
    ...files.map((file) => ({ name: file.path, data: encoded.encode(file.text) })),
  ], input.generatedAt)
}

export function zipStore(files: { name: string; data: Uint8Array }[], generatedAt: string): Uint8Array {
  const stamp = dosStamp(generatedAt)
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  const names = new Set<string>()
  for (const file of files) {
    if (!file.name || file.name.startsWith('/') || file.name.includes('\\') || file.name.split('/').includes('..')) {
      throw new Error('archive path is invalid')
    }
    if (names.has(file.name)) throw new Error('archive path is duplicated')
    names.add(file.name)
    const name = new TextEncoder().encode(file.name)
    const crc = crc32(file.data)
    const local = localHeader(name, crc, file.data.length, stamp)
    locals.push(local, file.data)
    centrals.push(centralHeader(name, crc, file.data.length, offset, stamp))
    offset += local.length + file.data.length
  }
  const directory = concat(centrals)
  return concat([...locals, directory, endOfDirectory(files.length, directory.length, offset)])
}

function mapped(
  path: string,
  title: string,
  kind: string,
  generatedAt: string,
  records: SigintRecord[],
  lines: string[],
  used: Set<string>,
): ArchiveFile {
  const body = lines.length ? lines.map((line) => `- ${line}`).join('\n') : '- None'
  return {
    path: claim(path, used),
    kind,
    records: records.length,
    text: [`# ${title}`, '', sigintFence({ kind, generatedAt, records }), '', body, ''].join('\n'),
  }
}

function readingFiles(
  scans: CompactScan[],
  hidden: (id: string) => boolean,
  used: Set<string>,
): ArchiveFile[] {
  const days = new Map<string, string[]>()
  for (const scan of scans) {
    const lines = hearingLines(scan, hidden)
    if (lines.length === 0) continue
    const day = dayKey(scan.observedAt)
    const bucket = days.get(day) ?? []
    bucket.push(...lines)
    days.set(day, bucket)
  }
  const header = 'observed_at,lat,lon,altitude_m,kind,id,name,rssi,channel,security'
  return [...days.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([day, lines]) => ({
    path: claim(`readings/${day}.csv`, used),
    kind: 'readings',
    records: lines.length,
    text: `${header}\n${lines.join('\n')}\n`,
  }))
}

function hearingLines(scan: CompactScan, hidden: (id: string) => boolean): string[] {
  const rows: string[] = []
  const at = scan.observedAt
  const place = [scan.lat, scan.lon, scan.altitudeM ?? null]
  for (const network of scan.wifi) {
    if (!keep(network.bssid, hidden)) continue
    rows.push(csvRow([at, ...place, 'wifi', network.bssid, network.ssid, network.rssi, network.channel, network.security]))
  }
  for (const device of scan.bluetooth) {
    if (!keep(device.address, hidden)) continue
    rows.push(csvRow([at, ...place, 'bluetooth', device.address, device.name ?? '', device.rssi, '', '']))
  }
  for (const cell of scan.cells ?? []) {
    rows.push(csvRow([at, ...place, 'cell', cell.key, cell.radio, cell.rssi, '', '']))
  }
  return rows
}

function dayKey(iso: string): string {
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return 'undated'
  return new Date(parsed).toISOString().slice(0, 10)
}

function csvRow(values: (string | number | null)[]): string {
  return values.map((value) => {
    const text = value == null ? '' : String(value)
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }).join(',')
}

function claim(path: string, used: Set<string>): string {
  if (!used.has(path)) {
    used.add(path)
    return path
  }
  const dot = path.lastIndexOf('.')
  const stem = path.slice(0, dot)
  const ext = path.slice(dot)
  let n = 2
  let next = `${stem}-${n}${ext}`
  while (used.has(next)) {
    n += 1
    next = `${stem}-${n}${ext}`
  }
  used.add(next)
  return next
}

function readme(email: string, generatedAt: string): string {
  return [
    '# Observer.to findings archive',
    '',
    sigintFence({ kind: 'archive', generatedAt, records: [] }),
    '',
    `Account: ${plain(email)}`,
    `Generated: ${plain(generatedAt)}`,
    '',
    'This archive is a download for the signed-in account. It is not a shared link. Observer.to does not send it to the FBI, CISA, or any other agency. The account holder chooses the reviewer.',
    '',
    'CISA KEV is a public-research flag already stored on a radio. It is not a submission to CISA.',
    '',
    'The records are public Wi-Fi beacons, public Bluetooth advertisements, tower identifiers the phone reports in normal operation, the finding log, dispositions, owned-network changes, occupant alerts, and each retained sweep hearing. There is no payload, no IMSI or TMSI, no raw channel sample, and no exploit or proof-of-concept content. readings/ is one CSV per day for the retention window. The catalog also keeps the strongest hearing.',
    '',
    'Start with index.json. Each markdown file has one json block whose schema is observer.to/sigint/1.',
    '',
  ].join('\n')
}

function reportFor(
  site: SiteRecord,
  networks: NetworkRecord[],
  devices: DeviceRecord[],
  dispositions: Disposition[],
  ownedChanges: OwnedChange[],
  generatedAt: string,
): SiteReport {
  const heard = new Set((site.lastWalk?.heard ?? []).map((beacon) => beacon.bssid))
  const heardDevices = new Set((site.lastWalk?.heardDevices ?? []).map((device) => device.address))
  const accessPoints = groupAccessPoints(networks.filter((network) => heard.has(network.bssid)))
  const advertisers = groupAdvertisers(devices.filter((device) => heardDevices.has(device.address)))
  const saved = new Map(dispositions.map((item) => [`${item.kind}:${item.id}`, item]))
  const names = new Map<string, string>()
  const highRiskRows: SiteReport['highRisk'] = []
  for (const ap of accessPoints) {
    names.set(`ap:${ap.id}`, ap.label)
    const enrichment = ap.networks.find((network) => network.enrichment?.risk.level === 'high')?.enrichment
    const record = saved.get(`ap:${ap.id}`)
    if (!enrichment || (record && !dispositionOpen(record.status))) continue
    highRiskRows.push({
      name: ap.label,
      reason: publicReason(enrichment),
      status: record?.status ?? null,
      note: record?.note ?? '',
    })
  }
  for (const group of advertisers) {
    names.set(`adv:${group.id}`, group.label)
    const enrichment = group.devices.find((device) => device.enrichment?.risk.level === 'high')?.enrichment
    const record = saved.get(`adv:${group.id}`)
    if (!enrichment || (record && !dispositionOpen(record.status))) continue
    highRiskRows.push({
      name: group.label,
      reason: publicReason(enrichment),
      status: record?.status ?? null,
      note: record?.note ?? '',
    })
  }
  return {
    generatedAt,
    site,
    openNetworks: openBeacons(site.lastWalk?.heard ?? []),
    highRisk: highRiskRows,
    dispositions: dispositions.flatMap((item) => {
      const name = names.get(`${item.kind}:${item.id}`)
      if (!name) return []
      return [{ name, status: item.status, note: item.note }]
    }),
    ownedChanges,
  }
}

function highRisk(networks: NetworkRecord[], devices: DeviceRecord[]): { records: SigintRecord[]; lines: string[] } {
  const records: SigintRecord[] = []
  const lines: string[] = []
  for (const network of networks) {
    const enrichment = network.enrichment
    if (!listedRisk(enrichment)) continue
    const kev = enrichment.vulnerabilities.some((item) => item.cisaKev)
    const label = network.hidden || !network.ssid ? 'Hidden' : network.ssid
    records.push(sigintRecord({
      kind: 'wifi',
      id: network.bssid,
      label,
      ssid: network.ssid,
      bssid: macId(network.bssid),
      security: network.security,
      channel: network.channel,
      rssi: network.bestRssi,
      lat: network.bestLat,
      lon: network.bestLon,
      firstSeen: network.firstSeen,
      lastSeen: network.lastSeen,
      cisaKev: kev,
      risk: enrichment.risk.level,
    }))
    lines.push(`${label} (${network.bssid}): ${publicReason(enrichment)}. CISA KEV ${kev ? 'yes' : 'no'}. Risk ${enrichment.risk.level}.`)
  }
  for (const device of devices) {
    const enrichment = device.enrichment
    if (!listedRisk(enrichment)) continue
    const kev = enrichment.vulnerabilities.some((item) => item.cisaKev)
    const label = device.name?.trim() || 'Unnamed advertiser'
    records.push(sigintRecord({
      kind: 'bluetooth',
      id: device.address,
      label,
      rssi: device.bestRssi,
      lat: device.bestLat,
      lon: device.bestLon,
      firstSeen: device.firstSeen,
      lastSeen: device.lastSeen,
      cisaKev: kev,
      risk: enrichment.risk.level,
    }))
    lines.push(`${label} (${device.address}): ${publicReason(enrichment)}. CISA KEV ${kev ? 'yes' : 'no'}. Risk ${enrichment.risk.level}.`)
  }
  return { records, lines }
}

function listedRisk(enrichment: DeviceEnrichment | null | undefined): enrichment is DeviceEnrichment {
  if (!enrichment) return false
  return enrichment.risk.level === 'high' || enrichment.vulnerabilities.some((item) => item.cisaKev)
}

function publicReason(enrichment: DeviceEnrichment): string {
  const raw = enrichment.risk.reasons.find((item) => item.trim()) ?? 'Flagged from public research'
  const text = raw.replace(/https?:\/\/\S+/gi, ' ').replace(/\s+/g, ' ').trim()
  return text || 'Flagged from public research'
}

function openRecords(rows: OpenRow[]): { records: SigintRecord[]; lines: string[] } {
  return {
    records: rows.map((row) => sigintRecord({
      kind: 'open',
      id: row.bssids[0],
      label: row.label,
      ssid: row.ssid,
      bssid: macId(row.bssids[0]),
      security: row.security,
      channel: row.channels[0],
      rssi: row.bestRssi,
      lat: row.lat ?? undefined,
      lon: row.lon ?? undefined,
      lastSeen: row.lastSeen,
    })),
    lines: rows.map((row) => `${row.label} (${row.security}) ${row.bssids[0] ?? ''}`.trim()),
  }
}

function ownedRecords(changes: OwnedChange[]): { records: SigintRecord[]; lines: string[] } {
  return {
    records: changes.map((change) => sigintRecord({
      kind: change.kind,
      id: change.ip,
      label: ownedChangeText(change),
    })),
    lines: changes.map((change) => ownedChangeText(change)),
  }
}

function occupantRecords(alerts: OccupantAlert[]): { records: SigintRecord[]; lines: string[] } {
  return {
    records: alerts.map((alert) => sigintRecord({
      kind: alert.class,
      id: alert.aircraftId || alert.eventId,
      label: alert.detail,
      site: alert.siteName,
      channel: alert.channel ?? undefined,
      lat: alert.lat ?? undefined,
      lon: alert.lon ?? undefined,
      firstSeen: alert.observedAt,
    })),
    lines: alerts.map((alert) => `${alert.siteName}: ${alert.detail}`),
  }
}

function dispositionRecords(dispositions: Disposition[]): { records: SigintRecord[]; lines: string[] } {
  return {
    records: dispositions.map((item) => sigintRecord({
      kind: item.kind,
      id: item.id,
      label: [dispositionLabel(item.status), item.note].filter(Boolean).join('. '),
      bssid: item.kind === 'ap' ? macId(item.id) : undefined,
    })),
    lines: dispositions.map((item) => `${item.kind} ${item.id}: ${dispositionLabel(item.status)}${item.note ? `. ${item.note}` : ''}`),
  }
}

function visibleSite(site: SiteRecord, hidden: (id: string) => boolean): SiteRecord {
  const drop = (id: string) => !keep(id, hidden)
  return {
    ...site,
    claims: site.claims.filter((claim) => !claim.bssid || !drop(claim.bssid)),
    lastWalk: site.lastWalk ? {
      ...site.lastWalk,
      heard: site.lastWalk.heard.filter((beacon) => !drop(beacon.bssid)),
      heardDevices: site.lastWalk.heardDevices.filter((device) => !drop(device.address)),
    } : null,
    radios: (site.radios ?? []).filter((radio) => !drop(radio.bssid)),
    events: (site.events ?? []).filter((event) => !drop(event.bssid)),
  }
}

function keep(id: string, hidden: (id: string) => boolean): boolean {
  const mac = macId(id)
  if (!mac) return true
  return !hidden(mac)
}

function siteFileName(site: SiteRecord): string {
  const base = site.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'site'
  const suffix = site.id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'site'
  return `sites/${base}-${suffix}.md`
}

function reviewFileName(id: string): string {
  const safe = id.toLowerCase().replace(/[^a-z0-9-]/g, '')
  return safe ? `reviews/${safe}.md` : ''
}

function plain(value: string): string {
  return value.replace(/[`\r\n]+/g, ' ').trim()
}

const CRC_TABLE = new Uint32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  CRC_TABLE[n] = c >>> 0
}

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function dosStamp(iso: string): { time: number; date: number } {
  const parsed = new Date(iso)
  const date = Number.isNaN(parsed.getTime()) ? new Date(Date.UTC(1980, 0, 1)) : parsed
  const year = Math.min(2107, Math.max(1980, date.getUTCFullYear()))
  return {
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
  }
}

function localHeader(name: Uint8Array, crc: number, size: number, stamp: { time: number; date: number }): Uint8Array {
  const header = new Uint8Array(30 + name.length)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x04034b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 0x0800, true)
  view.setUint16(8, 0, true)
  view.setUint16(10, stamp.time, true)
  view.setUint16(12, stamp.date, true)
  view.setUint32(14, crc, true)
  view.setUint32(18, size, true)
  view.setUint32(22, size, true)
  view.setUint16(26, name.length, true)
  header.set(name, 30)
  return header
}

function centralHeader(name: Uint8Array, crc: number, size: number, offset: number, stamp: { time: number; date: number }): Uint8Array {
  const header = new Uint8Array(46 + name.length)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x02014b50, true)
  view.setUint16(4, 20, true)
  view.setUint16(6, 20, true)
  view.setUint16(8, 0x0800, true)
  view.setUint16(12, stamp.time, true)
  view.setUint16(14, stamp.date, true)
  view.setUint32(16, crc, true)
  view.setUint32(20, size, true)
  view.setUint32(24, size, true)
  view.setUint16(28, name.length, true)
  view.setUint32(42, offset, true)
  header.set(name, 46)
  return header
}

function endOfDirectory(count: number, size: number, offset: number): Uint8Array {
  const header = new Uint8Array(22)
  const view = new DataView(header.buffer)
  view.setUint32(0, 0x06054b50, true)
  view.setUint16(8, count, true)
  view.setUint16(10, count, true)
  view.setUint32(12, size, true)
  view.setUint32(16, offset, true)
  return header
}

function concat(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
