import { labelIds, onlyHeard } from '../shared/accessPoints'
import { parseAllowlist } from '../shared/allowlist'
import { enrichmentSearchText } from '../shared/enrichment'
import { SECURITY_CHECKS, type SecurityReading } from '../shared/macSecurity'
import { ownedChangeText, type OwnedChange } from '../shared/ownedDiff'
import { roleLabel, type DeviceDetails, type SubnetCatalog, type SubnetHost } from '../shared/ownedNetwork'
import { postalLabel } from '../shared/postal'
import { processStanding, type LiveProcess, type ProcessEntry, type ProcessSnapshot, type SignatureStatus } from '../shared/processCatalog'
import { classifyRecorder } from '../shared/recorders'
import { findRotatingAddresses } from '../shared/rotation'
import type { WeeklyReview } from '../shared/review'
import { boundaryLabel, type SiteRecord } from '../shared/sites'
import {
  changeEventSearchId,
  changeFindingSearchId,
  changeOpenSearchId,
  changeOwnedSearchId,
  changeRadioSearchId,
  changeRiskSearchId,
  changeWalkSearchId,
  claimSearchId,
  connectionSearchId,
  eventSearchId,
  findingSearchId,
  hostCheckSearchId,
  hostSearchId,
  liveProcessSearchId,
  openRowId,
  ownedChangeSearchId,
  OWNED_DEVICE_SEARCH_ID,
  processSearchId,
  securitySearchId,
  siteSearchId,
  socketSearchId,
  type SearchHit,
} from '../shared/search'
import { flagLabel, socketKey, type ClassifiedSocket } from '../shared/secureLinks'
import { stackSignals } from '../shared/sources'
import type { ConnectionCatalog, ConnectionEntry } from '../shared/connectionCatalog'
import type { HostScanReport } from '../shared/hostScan'
import type { DeviceEnrichment } from '../shared/types'
import { api } from './api'
import { demoOwnedChange, demoReview, demoSite, demoSubnet } from './demoData'
import { isDemoMode } from './demo'
import { macProcesses, onMacApp, Wardrive } from './native/drive'
import { resolveOwnedPrefs } from './ownedPrefs'
import { lastHostScan, lastSecurityReadings } from './searchMemory'
import { loadSecureChoice } from './secureLinksPrefs'
import { sessionToken } from './session'
import type {
  AccessPoint,
  AdvertiserGroup,
  CellRecord,
  DeviceRecord,
  Fix,
  MotionTrack,
  NetworkRecord,
  OpenRow,
  Room,
  ScenePing,
} from './types'

const SIGNATURE_LABEL: Record<SignatureStatus, string> = {
  apple: 'Apple',
  developer: 'Developer ID',
  adhoc: 'Ad hoc',
  unsigned: 'Unsigned',
  invalid: 'Invalid',
  unreadable: 'Unreadable',
  platform: 'Platform',
  pending: 'Checking',
}

const STANDING_LABEL = {
  checking: 'Checking',
  allowed: 'Allowed',
  baseline: 'Baseline',
  outlier: 'Outlier',
} as const

export interface CatalogSearchInput {
  heard: NetworkRecord[]
  heardDevices: DeviceRecord[]
  accessPoints: AccessPoint[]
  advertisers: AdvertiserGroup[]
  networks: NetworkRecord[]
  devices: DeviceRecord[]
  cells: CellRecord[]
  rooms: Room[]
  movers: MotionTrack[]
  phone: Fix | null
  openRows: OpenRow[]
  history: ScenePing[]
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
}

export function catalogSearchHits(input: CatalogSearchInput): SearchHit[] {
  return [
    ...rangeHits(input),
    ...mapHits(input),
    ...openHits(input),
    ...logHits(input),
  ]
}

export async function loadAccountHits(): Promise<SearchHit[]> {
  try {
    if (isDemoMode()) {
      return [
        ...siteHits([demoSite()]),
        ...reviewHits(demoReview().digest),
        ...ownedHits(demoSubnet(), [demoOwnedChange()]),
      ]
    }
    if (!sessionToken()) {
      const prefs = await resolveOwnedPrefs().catch(() => null)
      return ownedHits(prefs?.catalog ?? null, [], prefs?.device ?? null)
    }
    const [sites, review, changes, prefs] = await Promise.all([
      api.sites().catch(() => [] as SiteRecord[]),
      api.review().catch(() => null),
      api.lanChanges().catch(() => [] as OwnedChange[]),
      resolveOwnedPrefs().catch(() => null),
    ])
    return [
      ...siteHits(sites),
      ...(review?.digest ? reviewHits(review.digest) : []),
      ...ownedHits(prefs?.catalog ?? null, changes, prefs?.device ?? null),
    ]
  } catch {
    return []
  }
}

export async function loadMacHits(): Promise<SearchHit[]> {
  if (!onMacApp()) return []
  try {
    const processes = macProcesses()
    const [snapshot, catalog, allowed, readings] = await Promise.all([
      processes ? processes.get().catch(() => null) : Promise.resolve(null),
      Wardrive.getConnectionCatalog().catch(() => null),
      loadSecureChoice().catch(() => false),
      readSecurity().catch(() => lastSecurityReadings()),
    ])
    const sockets = allowed
      ? await Wardrive.listConnections({ consent: true }).catch(() => null)
      : null
    return [
      ...securityHits(readings),
      ...hostScanHits(lastHostScan()),
      ...processHits(snapshot),
      ...connectionHits(catalog, sockets?.sockets ?? []),
    ]
  } catch {
    return []
  }
}

function rangeHits(input: CatalogSearchInput): SearchHit[] {
  const heardAps = onlyHeard(input.accessPoints, input.heard.map((network) => network.bssid))
  const heardGroups = onlyHeard(input.advertisers, input.heardDevices.map((device) => device.address))
  return [
    ...heardAps.map((ap) => radioHit('range', ap, input.nameForGroup)),
    ...heardGroups.map((group) => advertiserHit('range', group, input.nameForGroup, true)),
  ]
}

function mapHits(input: CatalogSearchInput): SearchHit[] {
  const hits = [
    ...input.accessPoints.map((ap) => radioHit('map', ap, input.nameForGroup)),
    ...input.advertisers.map((group) => advertiserHit('map', group, input.nameForGroup, false)),
    ...input.cells.map((cell) => cellHit(cell, input.nameFor)),
    ...input.rooms.map((room) => roomHit(room, input.nameFor)),
  ]
  if (input.phone) {
    const title = input.nameFor('phone', 'This device')
    hits.push(makeHit({
      tab: 'map',
      id: 'phone',
      title,
      detail: input.phone.lat != null && input.phone.lon != null
        ? `${input.phone.lat.toFixed(5)}, ${input.phone.lon.toFixed(5)}`
        : 'This device',
      text: textOf([title, 'This device', 'phone', 'GPS']),
      lat: input.phone.lat,
      lon: input.phone.lon,
    }))
  }
  return hits
}

function openHits(input: CatalogSearchInput): SearchHit[] {
  return input.openRows.map((row) => {
    const id = openRowId(row)
    const title = input.nameFor(id, row.label)
    const security = row.security === 'owe' ? 'Enhanced Open' : 'Open'
    const detail = [security, row.address, row.channels.length > 0 ? `channels ${row.channels.join(', ')}` : ''].filter(Boolean).join(' · ')
    return makeHit({
      tab: 'open',
      id,
      title,
      detail,
      text: textOf([
        title,
        row.label,
        row.ssid,
        row.address,
        postalLabel(row.postalCodes),
        ...row.bssids,
        ...row.channels.map(String),
        ...row.crossStreets,
        security,
        row.security,
      ]),
      lat: row.lat,
      lon: row.lon,
    })
  })
}

function logHits(input: CatalogSearchInput): SearchHit[] {
  const sources = stackSignals({
    networks: input.networks,
    devices: input.devices,
    cells: input.cells,
    movers: input.movers,
    phone: input.phone,
    accessPoints: input.accessPoints,
    advertisers: input.advertisers,
  })
  const rotations = findRotatingAddresses(input.history)
  const byAddress = new Map<string, string[]>()
  for (const group of rotations) {
    for (const address of group.addresses) byAddress.set(`${group.kind}:${address}`, group.addresses)
  }
  return sources.map((source) => {
    const addresses = new Set<string>()
    for (const key of source.keys) {
      const match = byAddress.get(`wifi:${key}`) ?? byAddress.get(`bluetooth:${key}`)
      if (match) for (const address of match) addresses.add(address)
    }
    const title = input.nameForGroup(source.labelIds, source.label)
    const detail = source.signals.map((signal) => signal.title).slice(0, 3).join(', ')
    return makeHit({
      tab: 'log',
      id: source.id,
      title,
      detail,
      text: textOf([
        title,
        source.label,
        ...source.keys,
        ...addresses,
        ...source.signals.flatMap((signal) => [signal.title, signal.detail]),
        ...source.enrichments.map(enrichmentSearchText),
      ]),
    })
  })
}

function siteHits(sites: SiteRecord[]): SearchHit[] {
  return sites.flatMap((site) => {
    const claims = site.claims ?? []
    const radios = site.radios ?? []
    const events = site.events ?? []
    const heard = site.lastWalk?.heard ?? []
    const heardDevices = site.lastWalk?.heardDevices ?? []
    const siteText = textOf([
      site.name,
      boundaryLabel(site.boundary),
      ...claims.flatMap((claim) => [claim.ssid, claim.bssid, claim.baseline]),
      ...radios.flatMap((radio) => [radio.ssid, radio.bssid, radio.security]),
      ...events.flatMap((event) => [event.detail, event.ssid, event.bssid, event.kind]),
      ...heard.flatMap((beacon) => [beacon.ssid, beacon.bssid, beacon.security]),
      ...heardDevices.flatMap((device) => [device.name, device.address]),
    ])
    return [
      makeHit({
        tab: 'sites',
        id: siteSearchId(site.id),
        title: site.name,
        detail: boundaryLabel(site.boundary),
        text: siteText,
      }),
      ...claims.map((claim) => makeHit({
        tab: 'sites',
        id: claimSearchId(site.id, claim.bssid, claim.ssid),
        title: claim.ssid || claim.bssid || 'Claimed radio',
        detail: [site.name, claim.bssid, claim.baseline].filter(Boolean).join(' · '),
        text: textOf([claim.ssid, claim.bssid, claim.baseline, site.name]),
      })),
      ...events.map((event) => makeHit({
        tab: 'sites',
        id: eventSearchId(site.id, event.kind, event.bssid, event.episode),
        title: event.ssid || event.bssid || event.detail,
        detail: `${site.name} · ${event.detail}`,
        text: textOf([event.detail, event.ssid, event.bssid, event.kind, event.severity, site.name]),
      })),
    ]
  })
}

function reviewHits(digest: WeeklyReview): SearchHit[] {
  return [
    ...digest.openNetworks.map((row) => makeHit({
      tab: 'changes',
      id: changeOpenSearchId(row.name, row.security),
      title: row.name,
      detail: [row.security, row.place].filter(Boolean).join(' · '),
      text: textOf([row.name, row.security, row.place, 'open']),
    })),
    ...digest.highRisk.map((row) => makeHit({
      tab: 'changes',
      id: changeRiskSearchId(row.kind, row.id, row.name),
      title: row.name,
      detail: row.reason,
      text: textOf([row.name, row.reason, row.kind, row.id, row.status, 'high risk']),
    })),
    ...(digest.newRadios ?? []).map((radio) => makeHit({
      tab: 'changes',
      id: changeRadioSearchId(radio.kind, radio.id),
      title: radio.label,
      detail: radio.kind,
      text: textOf([radio.label, radio.kind, radio.id, 'new']),
      lat: radio.lat,
      lon: radio.lon,
    })),
    ...(digest.overdueWalks ?? []).map((row) => makeHit({
      tab: 'changes',
      id: changeWalkSearchId(row.site, row.dueAt),
      title: row.site,
      detail: `Walk due ${row.dueAt}`,
      text: textOf([row.site, 'walk', 'due', row.dueAt, row.walkedAt]),
    })),
    ...(digest.siteFindings ?? []).map((row) => makeHit({
      tab: 'changes',
      id: changeFindingSearchId(row.site, row.label),
      title: row.label,
      detail: row.site,
      text: textOf([row.site, row.label, row.detail, row.kind, 'finding']),
    })),
    ...(digest.siteEvents ?? []).map((row) => makeHit({
      tab: 'changes',
      id: changeEventSearchId(row.site, row.label, row.at),
      title: row.label,
      detail: row.site,
      text: textOf([row.site, row.label, row.kind, row.bssid, row.severity, 'event']),
    })),
    ...(digest.ownedChanges ?? []).map((row, index) => makeHit({
      tab: 'changes',
      id: changeOwnedSearchId(row.text, index),
      title: row.text,
      detail: 'Owned-network change',
      text: textOf([row.text, 'owned']),
    })),
  ]
}

function ownedHits(catalog: SubnetCatalog | null, changes: OwnedChange[], device?: DeviceDetails | null): SearchHit[] {
  const hits = [
    ...(catalog?.hosts ?? []).map((host) => hostHit(host)),
    ...changes.map((change) => {
      const title = ownedChangeText(change)
      return makeHit({
        tab: 'owned',
        id: ownedChangeSearchId(change.kind, change.ip, change.name),
        title,
        detail: change.ip,
        text: textOf([title, change.kind, change.ip, change.name, change.previousName]),
      })
    }),
  ]
  if (device) {
    hits.push(makeHit({
      tab: 'owned',
      id: OWNED_DEVICE_SEARCH_ID,
      title: device.hostname,
      detail: [device.os, device.browser, device.cpu].filter(Boolean).join(' · '),
      text: textOf([device.hostname, device.os, device.browser, device.cpu, 'this device']),
    }))
  }
  return hits
}

function securityHits(readings: SecurityReading[] | null): SearchHit[] {
  const byId = new Map((readings ?? []).map((reading) => [reading.id, reading]))
  return SECURITY_CHECKS.map((check) => {
    const reading = byId.get(check.id)
    return makeHit({
      tab: 'mac',
      id: securitySearchId(check.id),
      title: check.title,
      detail: reading?.value || check.detail,
      text: textOf([check.title, check.detail, check.secureSentence, reading?.value, 'security']),
    })
  })
}

function hostScanHits(report: HostScanReport | null): SearchHit[] {
  if (!report) return []
  return [
    makeHit({
      tab: 'mac',
      id: 'host-scan',
      title: report.hostname,
      detail: 'This Mac',
      text: textOf([report.hostname, 'This Mac', report.scannedAt]),
    }),
    ...report.checks.flatMap((check) => [
      makeHit({
        tab: 'mac',
        id: hostCheckSearchId(check.id),
        title: check.label,
        detail: check.detail,
        text: textOf([check.label, check.detail, check.status, ...check.findings.flatMap((item) => [item.path, item.reason])]),
      }),
      ...check.findings.map((finding) => makeHit({
        tab: 'mac',
        id: findingSearchId(finding.id),
        title: finding.path,
        detail: finding.reason,
        text: textOf([finding.path, finding.reason, finding.severity, check.label]),
      })),
    ]),
  ]
}

function processHits(snapshot: ProcessSnapshot | null): SearchHit[] {
  if (!snapshot) return []
  const names = parseAllowlist(snapshot.allowlistText)
  return [
    ...snapshot.live.map((row) => liveHit(row)),
    ...snapshot.catalog.entries.map((entry) => catalogProcessHit(entry, names)),
  ]
}

function connectionHits(catalog: ConnectionCatalog | null, sockets: ClassifiedSocket[]): SearchHit[] {
  return [
    ...sockets.map((row) => makeHit({
      tab: 'connections',
      id: socketSearchId(socketKey(row)),
      title: row.process,
      detail: [row.protocol.toUpperCase(), endpointLabel(row.remote ?? row.local, row.remote == null), row.flags.map(flagLabel).join(', ')].filter(Boolean).join(' · '),
      text: textOf([
        row.process,
        String(row.pid),
        row.protocol,
        row.state,
        endpointLabel(row.local, false),
        row.remote ? endpointLabel(row.remote, false) : '',
        ...row.flags.map(flagLabel),
      ]),
    })),
    ...(catalog?.entries ?? []).map((entry) => connectionHit(entry)),
  ]
}

function radioHit(
  tab: 'range' | 'map',
  ap: AccessPoint,
  nameForGroup: CatalogSearchInput['nameForGroup'],
): SearchHit {
  const title = nameForGroup(labelIds(ap), ap.label)
  const spot = coordsOf(ap.networks)
  return makeHit({
    tab,
    id: ap.id,
    title,
    detail: `Wi-Fi · ${ap.best.security} · ${Math.round(ap.best.bestRssi)} dBm`,
    text: textOf([
      title,
      ap.label,
      ...ap.ssids,
      ...ap.networks.flatMap((network) => [
        network.hidden || !network.ssid ? 'Hidden' : network.ssid,
        network.bssid,
        network.security,
        network.capabilities,
      ]),
      enrichmentText(ap.networks),
    ]),
    lat: spot.lat,
    lon: spot.lon,
  })
}

function advertiserHit(
  tab: 'range' | 'map',
  group: AdvertiserGroup,
  nameForGroup: CatalogSearchInput['nameForGroup'],
  prefixBluetooth: boolean,
): SearchHit {
  const name = nameForGroup(labelIds(group), group.label)
  const title = group.named ? name : `${name} · ${group.devices.length}`
  const spot = coordsOf(group.devices)
  return makeHit({
    tab,
    id: prefixBluetooth ? `bluetooth:${group.id}` : group.id,
    title,
    detail: `Bluetooth · ${Math.round(group.best.bestRssi)} dBm`,
    text: textOf([
      name,
      group.label,
      ...group.devices.flatMap((device) => [device.name, device.address, ...device.serviceUuids]),
      enrichmentText(group.devices),
    ]),
    lat: spot.lat,
    lon: spot.lon,
  })
}

function cellHit(cell: CellRecord, nameFor: CatalogSearchInput['nameFor']): SearchHit {
  const placed = cell.siteLat != null && cell.siteLon != null
  const label = cell.role === 'serving' ? 'Serving tower' : 'Remote tower'
  const title = nameFor(cell.key, placed ? label : `${label}, heard here`)
  return makeHit({
    tab: 'map',
    id: cell.key,
    title,
    detail: `${cell.radio.toUpperCase()} ${cell.cellId}`,
    text: textOf([title, label, cell.radio, cell.cellId, cell.key, cell.mcc, cell.mnc, cell.area, cell.pci == null ? '' : String(cell.pci)]),
    lat: cell.siteLat ?? cell.bestLat,
    lon: cell.siteLon ?? cell.bestLon,
  })
}

function roomHit(room: Room, nameFor: CatalogSearchInput['nameFor']): SearchHit {
  const title = nameFor(room.id, room.originLabel)
  return makeHit({
    tab: 'map',
    id: room.id,
    title,
    detail: room.members.map((member) => member.label).slice(0, 4).join(', '),
    text: textOf([title, room.originLabel, room.originBssid, ...room.members.flatMap((member) => [member.label, member.id])]),
    lat: room.lat,
    lon: room.lon,
  })
}

function hostHit(host: SubnetHost): SearchHit {
  const flag = classifyRecorder(host)
  const notice = flag ? (flag.kind === 'recorder' ? 'Likely recorder' : 'Likely camera') : ''
  return makeHit({
    tab: 'owned',
    id: hostSearchId(host.ip),
    title: host.name || host.ip,
    detail: [host.ip, roleLabel(host.role), host.mac, notice].filter(Boolean).join(' · '),
    text: textOf([
      host.ip,
      host.name,
      host.mac,
      roleLabel(host.role),
      host.present ? 'present' : 'absent',
      notice,
      ...(flag?.reasons ?? []),
      ...host.services,
      ...host.ports.map(String),
    ]),
  })
}

function liveHit(row: LiveProcess): SearchHit {
  const command = row.command.trim() || baseName(row.path)
  return makeHit({
    tab: 'processes',
    id: liveProcessSearchId(row.pid),
    title: clip(command),
    detail: `${row.pid} · ${row.user}`,
    text: textOf([command, row.path, row.user, String(row.pid), row.state, 'running']),
  })
}

function catalogProcessHit(entry: ProcessEntry, names: string[]): SearchHit {
  const standing = processStanding(entry, names)
  return makeHit({
    tab: 'processes',
    id: processSearchId(entry.path),
    title: entry.name,
    detail: [entry.path, SIGNATURE_LABEL[entry.signature.status], STANDING_LABEL[standing]].join(' · '),
    text: textOf([
      entry.name,
      entry.path,
      entry.user,
      SIGNATURE_LABEL[entry.signature.status],
      entry.signature.status,
      entry.signature.identifier,
      entry.signature.authority,
      STANDING_LABEL[standing],
      standing,
    ]),
  })
}

function connectionHit(entry: ConnectionEntry): SearchHit {
  return makeHit({
    tab: 'connections',
    id: connectionSearchId(entry.process, entry.protocol, entry.listen, entry.destination.host, entry.destination.port),
    title: entry.process,
    detail: [entry.protocol.toUpperCase(), endpointLabel(entry.destination, entry.listen), entry.flags.map(flagLabel).join(', ')].filter(Boolean).join(' · '),
    text: textOf([
      entry.process,
      String(entry.pid),
      entry.protocol,
      entry.state,
      endpointLabel(entry.destination, entry.listen),
      endpointLabel(entry.local, false),
      ...entry.flags.map(flagLabel),
    ]),
  })
}

async function readSecurity(): Promise<SecurityReading[] | null> {
  const read = window.wifiMapping?.security?.read
  if (!read) return lastSecurityReadings()
  return read()
}

function endpointLabel(endpoint: { host: string; port: number | null }, listen: boolean): string {
  const host = endpoint.host.includes(':') && !endpoint.host.startsWith('[') ? `[${endpoint.host}]` : endpoint.host
  const text = endpoint.port == null ? host : `${host}:${endpoint.port}`
  return listen ? `listen ${text}` : text
}

function coordsOf(items: { bestLat: number | null; bestLon: number | null }[]): { lat: number | null; lon: number | null } {
  const found = items.find((item) => item.bestLat != null && item.bestLon != null)
  return { lat: found?.bestLat ?? null, lon: found?.bestLon ?? null }
}

function enrichmentText(items: ReadonlyArray<{ enrichment?: DeviceEnrichment | null }>): string {
  return items.flatMap((item) => (item.enrichment ? [enrichmentSearchText(item.enrichment)] : [])).join(' ')
}

function baseName(path: string): string {
  const parts = path.split('/')
  return parts[parts.length - 1] || path
}

function clip(value: string, max = 80): string {
  const trimmed = value.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max - 1)}...`
}

function textOf(parts: Array<string | number | null | undefined>): string {
  return parts.flatMap((part) => {
    if (part == null) return []
    const value = String(part).trim()
    return value ? [value] : []
  }).join(' ')
}

function makeHit(hit: {
  tab: SearchHit['tab']
  id: string
  title: string
  detail: string
  text?: string
  lat?: number | null
  lon?: number | null
}): SearchHit {
  return {
    tab: hit.tab,
    id: hit.id,
    title: hit.title,
    detail: hit.detail,
    text: hit.text ?? textOf([hit.title, hit.detail]),
    lat: hit.lat ?? null,
    lon: hit.lon ?? null,
  }
}
