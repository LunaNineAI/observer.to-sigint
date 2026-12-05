import { assumeBluetooth, assumeWifi, type AssumedProduct, type BluetoothIdentity, type WifiIdentity } from './assumedProduct.js'
import type { SiteEvent, SiteEventKind } from './sites.js'
import { joinedNetworkIsOwned, type SubnetHost } from './ownedNetwork.js'
import { isPrivateIpv4, normalizeMac, parseIpv4 } from './subnet.js'

export const DECOY_LOG_CAP = 500
export const EXTRA_DECOY_CAP = 4
export const LISTEN_CAP = 10
export const DAILY_CAP = 6
export const MAIL_CONNECTION_CAP = 30
export const SOURCE_CAP = 30
export const SWEEP_WINDOW_MS = 60_000
export const SWEEP_PORT_MIN = 4
export const BRUTE_HITS = 8

export type DecoyTransport = 'tcp' | 'udp'
export type DecoyOutcome = 'attempted' | 'hit'

export interface DecoySocket {
  port: number
  transport: DecoyTransport
}

export interface DecoyProfile {
  id: string
  label: string
  ports: readonly DecoySocket[]
  livePorts: readonly DecoySocket[]
  selectable: boolean
  banner: string | null
}

export interface ActiveDecoy {
  profileId: string
  name: string | null
  ports: DecoySocket[]
}

export interface DecoyConnection {
  at: string
  ip: string
  mac: string | null
  name: string | null
  profileId: string
  decoyName: string
  port: number
  outcome: DecoyOutcome
  profiled: boolean
  bytes: number
  transport?: DecoyTransport
}

export interface DecoyOffer {
  profileId: string
  label: string
  count: number
}

const TCP = (port: number): DecoySocket => ({ port, transport: 'tcp' })
const UDP = (port: number): DecoySocket => ({ port, transport: 'udp' })

const FTP_BANNER = '220 WDMyCloud FTP server ready.\r\n'
const SSH_BANNER = 'SSH-2.0-OpenSSH_9.2p1 Debian-2\r\n'

function live(ports: readonly DecoySocket[]): DecoySocket[] {
  return ports.filter((item) => item.port > 1023 && item.port < 65536)
}

function profile(
  id: string,
  label: string,
  ports: readonly DecoySocket[],
  banner: string | null = null,
): DecoyProfile {
  const open = live(ports)
  return { id, label, ports, livePorts: open, selectable: open.length > 0, banner }
}

export const DECOY_PROFILES: readonly DecoyProfile[] = [
  profile('canary', 'Canary', [TCP(2222), TCP(3389), TCP(5900), TCP(9200)]),
  profile('xbox', 'Xbox', [TCP(3074), UDP(3074), UDP(5050)]),
  profile('tapo', 'Tapo C210', [TCP(2020), TCP(554)]),
  profile('ftp', 'WD My Cloud', [TCP(21)], FTP_BANNER),
  profile('ssh', 'Raspberry Pi', [TCP(22)], SSH_BANNER),
  profile('printer', 'HP DeskJet 2700 series', [TCP(9100), TCP(631)]),
  profile('printer-canon', 'Canon', [TCP(9100), TCP(631)]),
  profile('printer-epson', 'EPSON', [TCP(9100), TCP(631)]),
  profile('printer-brother', 'Brother', [TCP(9100), TCP(631)]),
  profile('roku', 'Roku', [TCP(8060)]),
  profile('diskstation', 'DiskStation', [TCP(5000), TCP(5001)]),
  profile('ps5', 'PS5', [TCP(9295)]),
  profile('chromecast', 'Chromecast', [TCP(8008), TCP(8009)]),
  profile('firetv', 'Fire TV', [TCP(8008), TCP(8009)]),
  profile('ipcam', 'IP camera', [TCP(8000), TCP(34567)]),
  profile('nest', 'Nest Cam', [TCP(8000), TCP(34567)]),
  profile('ring', 'Ring', [TCP(8000), TCP(34567)]),
  profile('windows', 'Windows PC', [TCP(3389)]),
  profile('kasa', 'Kasa plug', [TCP(9999)]),
]

const PREFERRED = ['xbox', 'tapo']
const DAILY_EXTRAS = ['canary', 'printer', 'roku', 'diskstation', 'ps5', 'chromecast', 'ipcam', 'windows', 'kasa']
const RADIO_KINDS = new Set<SiteEventKind>(['evil_twin', 'open', 'wep', 'fingerprint', 'unstable'])
const DAY_MS = 24 * 60 * 60 * 1000

const NAMES: Record<string, readonly string[]> = {
  xbox: ['XboxOne', 'Xbox-Series-X', 'XboxSeriesX'],
  roku: ['Living-Room-Roku', 'Bedroom-Roku'],
  firetv: ['Fire-TV', 'Living-Room-Fire-TV'],
  ftp: ['WDMyCloud', 'MyCloud'],
  ssh: ['raspberrypi', 'pihole'],
}

export function decoyProfile(id: string): DecoyProfile | null {
  return DECOY_PROFILES.find((item) => item.id === id) ?? null
}

export function utcDay(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return ''
  return new Date(time).toISOString().slice(0, 10)
}

function mix(seed: number, n: number): number {
  let x = (seed + Math.imul(n + 1, 0x9e3779b9)) >>> 0
  x ^= x >>> 16
  x = Math.imul(x, 0x7feb352d)
  x ^= x >>> 15
  x = Math.imul(x, 0x846ca68b)
  x ^= x >>> 16
  return x >>> 0
}

export function decoySeed(siteId: string, day: string): number {
  let hash = 2166136261
  const text = `${siteId}\n${day}`
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function hex(seed: number, n: number, width: number): string {
  return mix(seed, n).toString(16).padStart(8, '0').slice(0, width)
}

function letters(seed: number, width: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let value = mix(seed, 9)
  let out = ''
  for (let i = 0; i < width; i += 1) {
    out += alphabet[value % alphabet.length]
    value = mix(value, i + 3)
  }
  return out
}

function taken(names: readonly string[]): Set<string> {
  return new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean))
}

function free(name: string, used: Set<string>): boolean {
  return !used.has(name.toLowerCase())
}

export function decoyName(profileId: string, seed: number, usedNames: readonly string[]): string | null {
  const used = taken(usedNames)
  const listed = NAMES[profileId]
  if (listed) {
    const start = mix(seed, 4) % listed.length
    for (let step = 0; step < listed.length; step += 1) {
      const name = listed[(start + step) % listed.length] ?? ''
      if (free(name, used)) return name
    }
    return null
  }
  if (profileId === 'tapo') {
    const choices = ['C210', `C210-${hex(seed, 1, 4)}`]
    const start = mix(seed, 2) % choices.length
    for (let step = 0; step < choices.length; step += 1) {
      const name = choices[(start + step) % choices.length] ?? ''
      if (free(name, used)) return name
    }
    return null
  }
  if (profileId === 'ipcam') {
    const name = `IPCAM-${hex(seed, 5, 4)}`
    return free(name, used) ? name : null
  }
  if (profileId === 'windows') {
    const first = `DESKTOP-${letters(seed, 7)}`
    if (free(first, used)) return first
    const second = `DESKTOP-${letters(mix(seed, 8), 7)}`
    return free(second, used) ? second : null
  }
  if (profileId === 'kasa') {
    const name = `HS103-${hex(seed, 6, 4)}`
    return free(name, used) ? name : null
  }
  if (profileId === 'canary') return null
  const item = decoyProfile(profileId)
  if (!item) return null
  return free(item.label, used) ? item.label : null
}

export function decoyIdentity(name: string): string {
  return name.toLowerCase().replace(/[\s-]+/g, '')
}

export function announceOnce(items: readonly { name: string; port: number; transport?: DecoyTransport }[]): { name: string; port: number }[] {
  const chosen = new Map<string, { name: string; port: number; transport: DecoyTransport }>()
  for (const item of items) {
    const name = item.name.trim()
    if (!name || item.port < 1024 || item.port > 65535) continue
    const key = decoyIdentity(name)
    if (!key) continue
    const transport: DecoyTransport = item.transport === 'tcp' ? 'tcp' : 'udp'
    const existing = chosen.get(key)
    if (!existing || (existing.transport !== 'tcp' && transport === 'tcp')) {
      chosen.set(key, { name, port: item.port, transport })
    }
  }
  return [...chosen.values()].map(({ name, port }) => ({ name, port }))
}

export function listeningNames(items: readonly { name: string | null; port: number; transport?: DecoyTransport }[]): string[] {
  return announceOnce(items.flatMap((item) => (
    item.name ? [{ name: item.name, port: item.port, transport: item.transport }] : []
  ))).map((item) => item.name)
}

export type ProbeWatchAction = 'keep' | 'stop' | 'run'

export function probeWatchAction(input: {
  joined: { ssid?: string | null; bssid?: string | null } | null
  claims: readonly { ssid: string; bssid: string | null }[]
  boundAddress: string | null
  interfaceAddress: string | null
}): ProbeWatchAction {
  const bound = input.boundAddress
  const current = input.interfaceAddress
  const addressChanged = Boolean(bound) && Boolean(current) && current !== bound
  const joined = input.joined
  const empty = !(joined?.ssid?.trim()) && !(joined?.bssid?.trim())
  if (addressChanged) {
    if (!empty && joined && joinedNetworkIsOwned(joined, input.claims)) return 'run'
    return 'stop'
  }
  if (empty) return 'keep'
  if (!joined || !joinedNetworkIsOwned(joined, input.claims)) return 'stop'
  return 'run'
}

export function announcedNameOk(profileId: string, name: string | null): boolean {
  if (profileId === 'canary') return name == null || name === ''
  if (!name || name.length > 80) return false
  if (profileId === 'tapo') return name === 'C210' || /^C210-[0-9a-f]{4}$/.test(name)
  if (profileId === 'ipcam') return /^IPCAM-[0-9a-f]{4}$/.test(name)
  if (profileId === 'windows') return /^DESKTOP-[A-Z0-9]{7}$/.test(name)
  if (profileId === 'kasa') return /^HS103-[0-9a-f]{4}$/.test(name)
  const listed = NAMES[profileId]
  if (listed) return listed.includes(name)
  const item = decoyProfile(profileId)
  return item?.label === name
}

function shuffle<T>(items: readonly T[], seed: number): T[] {
  const next = [...items]
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = mix(seed, i) % (i + 1)
    const swap = next[i]
    next[i] = next[j] as T
    next[j] = swap as T
  }
  return next
}

function activate(profileId: string, seed: number, usedNames: readonly string[]): ActiveDecoy | null {
  const item = decoyProfile(profileId)
  if (!item?.selectable) return null
  const name = decoyName(profileId, seed, usedNames)
  if (profileId !== 'canary' && !name) return null
  return { profileId, name, ports: [...item.livePorts] }
}

export function pickDecoys(siteId: string, day: string, usedNames: readonly string[] = []): ActiveDecoy[] {
  const seed = decoySeed(siteId, day)
  const order = [...PREFERRED, ...shuffle(DAILY_EXTRAS, seed)]
  const chosen: ActiveDecoy[] = []
  for (const id of order) {
    const active = activate(id, seed, usedNames)
    if (!active) continue
    chosen.push(active)
    if (chosen.length >= DAILY_CAP) break
  }
  return assignPorts(chosen)
}

export function assembleListening(
  siteId: string,
  day: string,
  usedNames: readonly string[],
  extraIds: readonly string[],
): ActiveDecoy[] {
  const seed = decoySeed(siteId, day)
  const daily = pickDecoys(siteId, day, usedNames)
  const seen = new Set(daily.map((item) => item.profileId))
  const extras: ActiveDecoy[] = []
  for (const id of normalizeExtraDecoys(extraIds)) {
    if (seen.has(id)) continue
    const active = activate(id, seed, usedNames)
    if (!active) continue
    extras.push(active)
    seen.add(id)
  }
  return assignPorts([...daily, ...extras]).slice(0, LISTEN_CAP)
}

function assignPorts(chosen: readonly ActiveDecoy[]): ActiveDecoy[] {
  const windows = chosen.some((item) => item.profileId === 'windows')
  const used = new Set<string>()
  const out: ActiveDecoy[] = []
  for (const decoy of chosen) {
    let ports = decoy.ports.filter((item) => item.port > 1023)
    if (decoy.profileId === 'canary' && windows) ports = ports.filter((item) => item.port !== 3389)
    ports = ports.filter((item) => !used.has(`${item.transport}:${item.port}`))
    if (ports.length === 0) continue
    for (const item of ports) used.add(`${item.transport}:${item.port}`)
    out.push({ ...decoy, ports })
  }
  return out
}

export function normalizeExtraDecoys(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const ids: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const found = decoyProfile(item)
    if (!found?.selectable || ids.includes(found.id)) continue
    ids.push(found.id)
    if (ids.length >= EXTRA_DECOY_CAP) break
  }
  return ids
}

function offerProfile(product: AssumedProduct): string | null {
  if (product.manufacturer === 'Apple' || product.manufacturer === 'Raspberry Pi') return null
  if (product.category === 'Access Point' || product.category === 'Router' || product.category === 'Phone') return null
  if (product.category === 'Tablet' || product.category === 'Audio' || product.category === 'Wearable') return null
  if (product.category === 'Beacon' || product.category === 'Vehicle' || product.category === 'Industrial') return null
  if (product.category === 'Home Appliance' || product.category === 'Unknown' || product.category === 'Peripheral') return null
  if (product.category === 'Printer') {
    if (product.manufacturer === 'Canon') return 'printer-canon'
    if (product.manufacturer === 'Epson') return 'printer-epson'
    if (product.manufacturer === 'Brother') return 'printer-brother'
    return 'printer'
  }
  if (product.category === 'TV') {
    if (product.manufacturer === 'Roku' || product.product === 'streaming player') return 'roku'
    if (product.product === 'Chromecast') return 'chromecast'
    if (product.product === 'Fire TV') return 'firetv'
    return null
  }
  if (product.category === 'Camera') {
    if (product.manufacturer === 'Nest' || product.product === 'Nest camera') return 'nest'
    if (product.product === 'Ring') return 'ring'
    return 'ipcam'
  }
  if (product.category === 'Computer') return 'windows'
  return null
}

export function commonDecoyOffers(wifi: readonly WifiIdentity[], bluetooth: readonly BluetoothIdentity[] = []): DecoyOffer[] {
  const groups = new Map<string, { label: string, profileId: string, count: number }>()
  const assumed = [
    ...wifi.map((radio) => assumeWifi(radio)),
    ...bluetooth.map((radio) => assumeBluetooth(radio)),
  ]
  for (const product of assumed) {
    if (!product) continue
    const profileId = offerProfile(product)
    if (!profileId || !decoyProfile(profileId)?.selectable) continue
    const label = [product.manufacturer, product.product].filter(Boolean).join(' ') || product.category
    const key = `${profileId}\n${label}`
    const existing = groups.get(key)
    if (existing) existing.count += 1
    else groups.set(key, { label, profileId, count: 1 })
  }
  return [...groups.values()]
    .filter((item) => item.count >= 2)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map((item) => ({ profileId: item.profileId, label: `${item.label}, ${item.count} radios`, count: item.count }))
}

function hostFor(ip: string, hosts: readonly SubnetHost[]): SubnetHost | null {
  return hosts.find((host) => host.role === 'host' && host.present && host.ip === ip) ?? null
}

function knownBefore(ip: string, hosts: readonly SubnetHost[] | null): boolean {
  if (!hosts) return false
  return hosts.some((host) => host.role === 'host' && host.present && host.ip === ip)
}

export function markProfiled<T extends { ip: string, port: number, profileId: string, outcome: DecoyOutcome, profiled: boolean }>(rows: readonly T[]): T[] {
  const hits = new Map<string, { ports: Set<number>, profiles: Set<string> }>()
  for (const row of rows) {
    if (row.outcome !== 'hit') continue
    const found = hits.get(row.ip) ?? { ports: new Set<number>(), profiles: new Set<string>() }
    found.ports.add(row.port)
    found.profiles.add(row.profileId)
    hits.set(row.ip, found)
  }
  return rows.map((row) => {
    const found = hits.get(row.ip)
    const profiled = Boolean(found && (found.ports.size >= 2 || found.profiles.size >= 2))
    return { ...row, profiled }
  })
}

export interface ScanTouch {
  at: string
  ip: string
  profileId: string
  port: number
  outcome: DecoyOutcome
  decoyName?: string
  transport?: DecoyTransport
  bytes?: number
}

export interface ScanProfile {
  ip: string
  pattern: 'sweep' | 'brute'
  ports: number[]
  decoys: string[]
  transports: DecoyTransport[]
  startedAt: string
  endedAt: string
  count: number
  bytes: number
  summary: string
}

function byteCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 256) return null
  return value
}

function touchTransport(row: ScanTouch): DecoyTransport {
  if (row.transport === 'tcp' || row.transport === 'udp') return row.transport
  return decoyProfile(row.profileId)?.livePorts.find((socket) => socket.port === row.port)?.transport ?? 'tcp'
}

function burstLabel(started: string, ended: string): string {
  const ms = Date.parse(ended) - Date.parse(started)
  if (!Number.isFinite(ms) || ms < 1000) return 'under a second'
  const seconds = Math.round(ms / 1000)
  return seconds === 1 ? '1 second' : `${seconds} seconds`
}

function profileRows(rows: readonly ScanTouch[]): ScanProfile[] {
  const byIp = new Map<string, ScanTouch[]>()
  for (const row of rows) {
    if (!isPrivateIpv4(row.ip) || (row.outcome !== 'hit' && row.outcome !== 'attempted')) continue
    if (!decoyProfile(row.profileId)?.selectable) continue
    if (!Number.isInteger(row.port)) continue
    const list = byIp.get(row.ip) ?? []
    list.push(row)
    byIp.set(row.ip, list)
  }
  const profiles: ScanProfile[] = []
  for (const [ip, list] of byIp) {
    const ordered = [...list].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.port - b.port)
    const ports: number[] = []
    const decoys: string[] = []
    const transports: DecoyTransport[] = []
    const portCounts = new Map<number, number>()
    let bytes = 0
    for (const row of ordered) {
      if (!ports.includes(row.port)) ports.push(row.port)
      const name = row.decoyName || decoyProfile(row.profileId)?.label || row.profileId
      if (!decoys.includes(name)) decoys.push(name)
      const transport = touchTransport(row)
      if (!transports.includes(transport)) transports.push(transport)
      bytes += byteCount(row.bytes) ?? 0
      portCounts.set(row.port, (portCounts.get(row.port) ?? 0) + 1)
    }
    const startedAt = ordered[0]?.at ?? ''
    const endedAt = ordered[ordered.length - 1]?.at ?? startedAt
    const shared = { ip, decoys, transports, startedAt, endedAt, count: ordered.length, bytes }
    if (ports.length >= SWEEP_PORT_MIN) {
      const sweep = { ...shared, pattern: 'sweep' as const, ports }
      profiles.push({ ...sweep, summary: profileSummary(sweep) })
    }
    const repeated = [...portCounts.entries()].filter(([, count]) => count >= BRUTE_HITS).map(([port]) => port)
    if (repeated.length) {
      const brute = { ...shared, pattern: 'brute' as const, ports: repeated }
      profiles.push({ ...brute, summary: profileSummary(brute) })
    }
  }
  return profiles.sort((a, b) => a.ip.localeCompare(b.ip) || (a.pattern === b.pattern ? 0 : a.pattern === 'sweep' ? -1 : 1))
}

export function profileSummary(profile: Pick<ScanProfile, 'pattern' | 'ports' | 'decoys' | 'transports' | 'startedAt' | 'endedAt' | 'bytes'>): string {
  const decoys = profile.decoys.slice(0, 4).join(', ') || 'a decoy'
  const span = burstLabel(profile.startedAt, profile.endedAt)
  const via = profile.transports.length ? ` via ${profile.transports.join(' and ')}` : ''
  const arrived = profile.bytes > 0 ? ` ${profile.bytes} bytes arrived.` : ' No bytes arrived.'
  if (profile.pattern === 'brute') {
    const ports = profile.ports.join(', ')
    return `Repeated connections to port ${ports} on ${decoys} over ${span}${via}.${arrived}`
  }
  return `Ports ${profile.ports.join(', ')} on ${decoys} over ${span}${via}.${arrived}`
}

export function scanProfiles(touches: readonly ScanTouch[], nowIso: string): ScanProfile[] {
  const now = Date.parse(nowIso)
  if (Number.isNaN(now)) return []
  const windowed = touches.filter((row) => {
    const time = Date.parse(row.at)
    return !Number.isNaN(time) && time <= now && now - time <= SWEEP_WINDOW_MS
  })
  return profileRows(windowed)
}

export function profilesFromLog(rows: readonly ScanTouch[]): ScanProfile[] {
  const byIp = new Map<string, ScanTouch[]>()
  for (const row of rows) {
    const list = byIp.get(row.ip) ?? []
    list.push(row)
    byIp.set(row.ip, list)
  }
  const found: ScanProfile[] = []
  for (const list of byIp.values()) {
    const ordered = [...list].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    let burst: ScanTouch[] = []
    let burstEnd = 0
    const flush = () => {
      if (burst.length) found.push(...profileRows(burst))
      burst = []
    }
    for (const row of ordered) {
      const time = Date.parse(row.at)
      if (Number.isNaN(time)) continue
      if (burst.length && time - burstEnd > SWEEP_WINDOW_MS) flush()
      burst.push(row)
      burstEnd = time
    }
    flush()
  }
  return found
}

export function acceptDecoyConnections(value: unknown, hosts: readonly SubnetHost[]): DecoyConnection[] {
  if (!Array.isArray(value)) return []
  const rows: DecoyConnection[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    if ('payload' in item || 'banner' in item) continue
    const row = item as Record<string, unknown>
    if ('bytes' in row && byteCount(row.bytes) == null) continue
    if (typeof row.at !== 'string' || Number.isNaN(Date.parse(row.at))) continue
    if (typeof row.ip !== 'string' || !isPrivateIpv4(row.ip)) continue
    if (typeof row.profileId !== 'string') continue
    const found = decoyProfile(row.profileId)
    if (!found?.selectable) continue
    if (typeof row.port !== 'number' || !found.livePorts.some((socket) => socket.port === row.port)) continue
    if (row.outcome !== 'attempted' && row.outcome !== 'hit') continue
    const host = hostFor(row.ip, hosts)
    const decoyName = typeof row.decoyName === 'string' && announcedNameOk(row.profileId, row.decoyName) ? row.decoyName : (found.label)
    const transport = row.transport === 'tcp' || row.transport === 'udp' ? row.transport : undefined
    rows.push({
      at: new Date(row.at).toISOString(),
      ip: row.ip,
      mac: host?.mac ? normalizeMac(host.mac) : null,
      name: host?.name ?? null,
      profileId: found.id,
      decoyName,
      port: row.port,
      outcome: row.outcome,
      profiled: false,
      bytes: byteCount(row.bytes) ?? 0,
      ...(transport ? { transport } : {}),
    })
    if (rows.length >= 100) break
  }
  return markProfiled(rows)
}

function clip(text: string): string {
  return text.length > 400 ? `${text.slice(0, 397)}...` : text
}

function who(ip: string, host: SubnetHost | null): string {
  const named = host?.name ? `${host.name} at ${ip}` : ip
  return host?.mac ? `${named}, hardware address ${host.mac}` : named
}

export interface IntrusionJudgment {
  event: SiteEvent | null
  events: SiteEvent[]
  repeat: boolean
  profiles: ScanProfile[]
}

function patternEvent(profile: ScanProfile, input: {
  hosts: readonly SubnetHost[]
  radioEvents: readonly SiteEvent[]
  now: string
}): SiteEvent | null {
  const now = Date.parse(input.now)
  if (Number.isNaN(now) || !isPrivateIpv4(profile.ip)) return null
  const host = hostFor(profile.ip, input.hosts)
  const source = who(profile.ip, host)
  const bssid = host?.mac ? normalizeMac(host.mac) ?? profile.ip : profile.ip
  const cutoff = now - DAY_MS
  const radio = input.radioEvents
    .filter((event) => RADIO_KINDS.has(event.kind) && Date.parse(event.at) >= cutoff)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null
  const radioNote = radio ? ` ${radio.ssid || 'A claimed name'} was also heard from ${radio.bssid}, which is not the claimed radio.` : ''
  const shape = profile.pattern === 'sweep'
    ? 'A host on this network opened several decoy ports in a short time. That is the shape of a port sweep.'
    : 'A host on this network opened one decoy port again and again. That is repeated connections to one port.'
  const day = utcDay(input.now)
  const mark = profile.pattern === 'sweep' ? profile.ports.join('.') : String(profile.ports[0] ?? 0)
  const episode = `${day}|${profile.pattern}|${bssid}|${mark}`.slice(0, 80)
  const decoyLabel = profile.decoys[0] ?? 'decoy'
  return {
    kind: 'intrusion',
    severity: 'critical',
    at: input.now,
    bssid,
    ssid: decoyLabel.slice(0, 200),
    channel: null,
    detail: clip(`${shape} Likely source: ${source}. ${profile.summary}${radioNote} The observer recorded the address, the time, and the ports. It sent no banner and did not identify a person.`),
    episode,
  }
}

export function judgeIntrusion(input: {
  touches: readonly ScanTouch[]
  hosts: readonly SubnetHost[]
  previousHosts: readonly SubnetHost[] | null
  radioEvents: readonly SiteEvent[]
  priorEvents: readonly SiteEvent[]
  now: string
}): IntrusionJudgment {
  const none: IntrusionJudgment = { event: null, events: [], repeat: false, profiles: [] }
  const now = Date.parse(input.now)
  if (Number.isNaN(now)) return none
  const profiles = scanProfiles(input.touches, input.now)
  if (profiles.length) {
    const events: SiteEvent[] = []
    let suppressed = false
    for (const profile of profiles) {
      const built = patternEvent(profile, input)
      if (!built) continue
      if (input.priorEvents.some((event) => event.kind === 'intrusion' && event.episode === built.episode)) {
        suppressed = true
        continue
      }
      events.push(built)
    }
    if (events.length || suppressed) {
      return { event: events[0] ?? null, events, repeat: events.length === 0 && suppressed, profiles }
    }
  }
  const hits = input.touches.filter((touch) => touch.outcome === 'hit' && isPrivateIpv4(touch.ip) && decoyProfile(touch.profileId)?.selectable)
  if (hits.length === 0) return { ...none, profiles }
  const byIp = new Map<string, { count: number, profiles: Set<string>, ports: Set<number> }>()
  for (const hit of hits) {
    const found = byIp.get(hit.ip) ?? { count: 0, profiles: new Set<string>(), ports: new Set<number>() }
    found.count += 1
    found.profiles.add(hit.profileId)
    found.ports.add(hit.port)
    byIp.set(hit.ip, found)
  }
  const ranked = [...byIp.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
  const top = ranked[0]
  if (!top) return { ...none, profiles }
  const [ip, stats] = top
  const host = hostFor(ip, input.hosts)
  const others = ranked.slice(1).map(([address]) => address)
  const cutoff = now - DAY_MS
  const radio = input.radioEvents
    .filter((event) => RADIO_KINDS.has(event.kind) && Date.parse(event.at) >= cutoff)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] ?? null
  const fresh = input.previousHosts != null && !knownBefore(ip, input.previousHosts)
  const many = stats.profiles.size >= 2
  let severity: SiteEvent['severity'] = 'review'
  if (radio || fresh || many) severity = 'critical'
  const leadId = [...stats.profiles][0] ?? 'canary'
  const lead = decoyProfile(leadId)
  const leadPort = [...stats.ports][0] ?? lead?.livePorts[0]?.port ?? 0
  const decoyLabel = lead?.label ?? leadId
  const source = who(ip, host)
  const otherText = others.length ? ` Other addresses: ${others.slice(0, 6).join(', ')}.` : ''
  let detail = ''
  let bssid = host?.mac ? normalizeMac(host.mac) ?? ip : ip
  let ssid = decoyLabel
  if (radio) {
    bssid = radio.bssid
    ssid = radio.ssid
    detail = `${radio.ssid || 'A claimed name'} was heard from ${radio.bssid}, which is not the claimed radio, while a decoy was opened. Likely source: that radio. The host that opened the decoy was ${source}. Decoy: ${decoyLabel} on port ${leadPort}.${otherText} The observer did not join the radio and did not test a password. It did not record what was sent, and it did not identify a person.`
  } else if (fresh || many) {
    detail = `A host on this network opened more than one decoy, or it was not in the previous inventory. Likely source: ${source}. Decoy: ${decoyLabel} on port ${leadPort}.${otherText} The observer recorded the address, the time, and the port. It did not record what was sent, and it did not identify a person.`
  } else {
    detail = `A host already on this network opened a decoy. Likely source: ${source}. Decoy: ${decoyLabel} on port ${leadPort}.${otherText} The observer recorded the address, the time, and the port. It did not record what was sent, and it did not identify a person.`
  }
  const day = utcDay(input.now)
  const decoyKey = [...stats.profiles].sort().join('.')
  const episode = `${day}|${radio ? radio.bssid : bssid}|${decoyKey}|${radio ? radio.episode.slice(0, 12) : ''}`.slice(0, 80)
  if (input.priorEvents.some((event) => event.kind === 'intrusion' && event.episode === episode)) {
    return { event: null, events: [], repeat: true, profiles }
  }
  const event: SiteEvent = {
    kind: 'intrusion',
    severity,
    at: input.now,
    bssid,
    ssid: ssid.slice(0, 200),
    channel: null,
    detail: clip(detail),
    episode,
  }
  return { event, events: [event], repeat: false, profiles }
}

export function responsibleAddress(rows: readonly DecoyConnection[]): DecoyConnection | null {
  const hits = rows.filter((row) => row.outcome === 'hit')
  const pool = hits.length ? hits : rows
  const counts = new Map<string, number>()
  for (const row of pool) counts.set(row.ip, (counts.get(row.ip) ?? 0) + (row.outcome === 'hit' ? 1 : 0))
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const ip = ranked[0]?.[0]
  return pool.find((row) => row.ip === ip) ?? null
}

export interface DecoyStatus {
  profileId: string
  name: string
  attempted: string[]
  hit: string[]
  profiled: string[]
}

export function decoyStatuses(rows: readonly DecoyConnection[]): DecoyStatus[] {
  const groups = new Map<string, DecoyStatus>()
  for (const row of rows) {
    const found = groups.get(row.profileId) ?? {
      profileId: row.profileId,
      name: row.decoyName,
      attempted: [],
      hit: [],
      profiled: [],
    }
    if (row.outcome === 'attempted' && !found.attempted.includes(row.ip)) found.attempted.push(row.ip)
    if (row.outcome === 'hit' && !found.hit.includes(row.ip)) found.hit.push(row.ip)
    if (row.profiled && !found.profiled.includes(row.ip)) found.profiled.push(row.ip)
    groups.set(row.profileId, found)
  }
  return [...groups.values()]
}

export function intrusionAlertText(site: string, detail: string, rows: readonly DecoyConnection[]): string {
  const marked = responsibleAddress(rows)
  const device = marked?.name ? `${marked.name} (${marked.ip})` : (marked?.ip ?? 'unknown')
  const hardware = marked?.mac ? `, hardware address ${marked.mac}` : ''
  const statuses = decoyStatuses(rows).map((item) => {
    const parts = [
      item.attempted.length ? `attempted ${item.attempted.join(', ')}` : '',
      item.hit.length ? `hit ${item.hit.join(', ')}` : '',
      item.profiled.length ? `profiled ${item.profiled.join(', ')}` : '',
    ].filter(Boolean)
    return `- ${item.name}: ${parts.join('; ') || 'no connection'}`
  })
  const lines = rows.slice(0, MAIL_CONNECTION_CAP).map((row) => (
    `- ${row.at} ${row.ip}${row.name ? ` ${row.name}` : ''} ${row.decoyName} port ${row.port} ${row.outcome}${row.profiled ? ' profiled' : ''}`
  ))
  return [
    `Observer.to probe alert for ${site}`,
    '',
    detail,
    '',
    `Responsible: ${device}${hardware}`,
    '',
    'Decoys',
    ...statuses,
    '',
    'Connections',
    ...(lines.length ? lines : ['- None']),
    '',
    'The observer recorded the address, the time, the decoy, and the port. It did not record what was sent, and it did not identify a person.',
  ].join('\n')
}

export function sameSubnet(ip: string, network: string, prefix: number): boolean {
  const left = parseIpv4(ip)
  const right = parseIpv4(network)
  if (left == null || right == null || prefix < 1 || prefix > 32) return false
  const mask = prefix === 32 ? 0xffffffff : ((0xffffffff << (32 - prefix)) >>> 0)
  return (left & mask) === (right & mask)
}
