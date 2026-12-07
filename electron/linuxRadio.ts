import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect as connectNet, type Socket } from 'node:net'
import { locationIsFresh } from '../shared/siteScope.js'

export const IFACE_NAME = /^[A-Za-z][A-Za-z0-9._-]{0,14}$/
const MAC_ADDRESS = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i
const ADAPTER_PATH = /^\/org\/bluez\/hci\d+$/
const REMOTE_OUI = 'fa:0b:bc'
const BACKLOG_LIMIT = 8

const NMCLI_DEVICES = ['-t', '-f', 'DEVICE,TYPE,STATE', 'device', 'status'] as const
const NMCLI_LIST = ['-t', '-f', 'IN-USE,SSID,BSSID,SIGNAL,FREQ,CHAN,SECURITY,DEVICE', 'dev', 'wifi', 'list', '--rescan', 'no'] as const
const NMCLI_ACTIVE = ['-t', '-f', 'ACTIVE,SSID,BSSID', 'dev', 'wifi', 'list', '--rescan', 'no'] as const
const BUSCTL_OBJECTS = ['call', '--json=short', 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects'] as const

const BIN_PATHS = {
  nmcli: ['/usr/bin/nmcli'],
  iw: ['/usr/sbin/iw', '/usr/bin/iw'],
  busctl: ['/usr/bin/busctl'],
} as const

export type RadioBin = keyof typeof BIN_PATHS

export interface RadioRun {
  ok: boolean
  stdout: string
  stderr?: string
}

export type RadioRunner = (bin: RadioBin, args: readonly string[]) => Promise<RadioRun>

export interface GpsFix {
  lat: number
  lon: number
  accuracy: number
  locationAgeMs: number
  altitudeM?: number
  verticalAccuracyM?: number
  relativeM?: number
  speedMps?: number
}

export interface GpsPort {
  start(): void
  stop(): void
  status(): 'granted' | 'denied' | 'not-determined'
  fix(nowMs: number): GpsFix | null
  forget(): void
}

export interface LinuxScanner {
  start(callback: (json: string) => void): void
  stop(): void
  setPeriod(ms: number): void
  setBacklog(count: number): void
  promptLocation(): void
  forgetLocation(): void
  locationStatus(): string
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  requestLocation(): void
  freshFix(): { lat: number; lon: number; accuracy: number; locationAgeMs: number } | null
}

interface WifiNetwork {
  ssid: string
  bssid: string
  rssi: number
  frequencyMhz: number
  channel: number
  band: string
  channelWidthMhz: number
  centerFreq0: number
  centerFreq1: number
  wifiStandard: string
  capabilities: string
  securityTypes: string[]
  passpoint: boolean
  responder80211mc: boolean
  responder80211az: boolean
  twtResponder: boolean
  secureHeLtf: boolean
  rangingFrameProtection: boolean
  apMldMac: null
  apMloLinkId: null
  affiliatedLinks: []
  operatorName: null
  venueName: null
  countryCode: string | null
  maxRateMbps: number | null
  stationCount: number | null
  channelUtilization: number | null
  admissionCapacity: number | null
  vendorOuis: string[]
  noiseDbm: number | null
}

interface RemoteHit {
  band: string
  channel: number
  widthMhz: number
  rssi: number
  bytes: number[]
}

interface WifiSurvey {
  networks: WifiNetwork[]
  remoteHits: RemoteHit[]
  interfaceBand: string | null
  interfaceChannel: number | null
  interfaceNoise: number | null
  joined: { ssid?: string; bssid?: string } | null
  coarse: boolean
  wifiOn: boolean
}

interface BleDevice {
  address: string
  addressType: 'public' | 'random'
  name: string | null
  rssi: number
  txPower: number | null
  serviceUuids: string[]
}

function sameArgs(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index])
}

export function commandAllowed(bin: RadioBin, args: readonly string[]): boolean {
  if (bin === 'nmcli') {
    return sameArgs(args, NMCLI_DEVICES) || sameArgs(args, NMCLI_LIST) || sameArgs(args, NMCLI_ACTIVE)
  }
  if (bin === 'iw') {
    return args.length === 4 && args[0] === 'dev' && IFACE_NAME.test(args[1] ?? '') && args[2] === 'scan' && args[3] === 'passive'
  }
  if (bin === 'busctl') {
    if (sameArgs(args, BUSCTL_OBJECTS)) return true
    return args.length === 5
      && args[0] === 'call'
      && args[1] === 'org.bluez'
      && ADAPTER_PATH.test(args[2] ?? '')
      && args[3] === 'org.bluez.Adapter1'
      && args[4] === 'StartDiscovery'
  }
  return false
}

export function wifiScanArgs(iface: string): string[] | null {
  if (!IFACE_NAME.test(iface)) return null
  return ['dev', iface, 'scan', 'passive']
}

function numberOrNull(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

export function nmcliSignalToRssi(strength: number): number {
  if (!Number.isFinite(strength)) return -100
  const clamped = Math.max(0, Math.min(100, strength))
  return Math.round(clamped / 2 - 100)
}

export function bandChannel(freqMhz: number): { band: string; channel: number } | null {
  if (!Number.isFinite(freqMhz)) return null
  if (freqMhz === 2484) return { band: '2.4', channel: 14 }
  if (freqMhz >= 2412 && freqMhz <= 2472 && (freqMhz - 2412) % 5 === 0) {
    return { band: '2.4', channel: (freqMhz - 2412) / 5 + 1 }
  }
  if (freqMhz >= 5000 && freqMhz <= 5900 && (freqMhz - 5000) % 5 === 0) {
    return { band: '5', channel: (freqMhz - 5000) / 5 }
  }
  if (freqMhz === 5935) return { band: '6', channel: 2 }
  if (freqMhz >= 5955 && freqMhz <= 7115 && (freqMhz - 5955) % 5 === 0) {
    return { band: '6', channel: (freqMhz - 5950) / 5 }
  }
  return null
}

function channelToFreq(band: string, channel: number): number {
  if (band === '2.4') return channel === 14 ? 2484 : 2407 + channel * 5
  if (band === '5') return 5000 + channel * 5
  if (band === '6') return channel === 2 ? 5935 : 5950 + channel * 5
  return 0
}

export function splitNmcli(line: string): string[] {
  const fields: string[] = []
  let current = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '\\' && index + 1 < line.length) {
      current += line[index + 1]
      index += 1
      continue
    }
    if (char === ':') {
      fields.push(current)
      current = ''
      continue
    }
    current += char
  }
  fields.push(current)
  return fields
}

function macAddress(value: string): string | null {
  const text = value.trim().toLowerCase()
  return MAC_ADDRESS.test(text) ? text : null
}

function locallyAdministered(address: string): boolean {
  const first = Number.parseInt(address.slice(0, 2), 16)
  return Number.isFinite(first) && (first & 0x02) !== 0
}

interface SecurityReading {
  types: string[]
  capabilities: string
}

function unique(values: string[]): string[] {
  return [...new Set(values)]
}

function capabilityLabel(types: string[], wpa1: boolean): string {
  if (types.includes('OWE')) return 'OWE'
  if (types.includes('SAE') && types.includes('EAP')) return 'WPA3-ENT'
  if (types.includes('SAE') && types.includes('PSK')) return 'WPA3 SAE WPA2'
  if (types.includes('SAE')) return 'WPA3 SAE'
  if (types.includes('EAP')) return 'WPA2 EAP'
  if (types.includes('PSK') && wpa1) return 'WPA WPA2'
  if (types.includes('PSK')) return 'WPA2'
  if (types.includes('WEP')) return 'WEP'
  return ''
}

export function securityFromLabels(input: { text: string; wpa1?: boolean; privacy?: boolean }): SecurityReading {
  const upper = input.text.toUpperCase()
  const hasSae = /SAE|WPA3/.test(upper)
  const hasEap = /802\.1X|EAP/.test(upper)
  const hasPsk = /PSK/.test(upper) || /WPA1/.test(upper) || (/WPA2/.test(upper) && !hasEap)
  const hasWep = /WEP/.test(upper) || (input.privacy === true && !hasSae && !hasEap && !hasPsk && !/OWE/.test(upper) && !/RSN/.test(upper))
  const hasOwe = /OWE/.test(upper)
  const types = unique([
    ...(hasOwe ? ['OWE'] : []),
    ...(hasSae ? ['SAE'] : []),
    ...(hasEap ? ['EAP'] : []),
    ...(hasPsk ? ['PSK'] : []),
    ...(hasWep ? ['WEP'] : []),
  ])
  if (types.length === 0) types.push('OPEN')
  return { types, capabilities: capabilityLabel(types, input.wpa1 === true) }
}

function emptyNetwork(partial: Pick<WifiNetwork, 'ssid' | 'bssid' | 'rssi' | 'frequencyMhz' | 'channel' | 'band'> & Partial<WifiNetwork>): WifiNetwork {
  return {
    channelWidthMhz: 20,
    centerFreq0: partial.frequencyMhz,
    centerFreq1: 0,
    wifiStandard: 'unknown',
    capabilities: '',
    securityTypes: ['OPEN'],
    passpoint: false,
    responder80211mc: false,
    responder80211az: false,
    twtResponder: false,
    secureHeLtf: false,
    rangingFrameProtection: false,
    apMldMac: null,
    apMloLinkId: null,
    affiliatedLinks: [],
    operatorName: null,
    venueName: null,
    countryCode: null,
    maxRateMbps: null,
    stationCount: null,
    channelUtilization: null,
    admissionCapacity: null,
    vendorOuis: [],
    noiseDbm: null,
    ...partial,
  }
}

function freqMhz(text: string): number | null {
  const mhz = text.match(/(\d+(?:\.\d+)?)\s*MHz/i)
  if (mhz) return Math.round(Number(mhz[1]))
  const ghz = text.match(/(\d+(?:\.\d+)?)\s*GHz/i)
  if (ghz) return Math.round(Number(ghz[1]) * 1000)
  const bare = Number(text)
  return Number.isFinite(bare) && bare > 2000 ? Math.round(bare) : null
}

export function chooseWifiIface(text: string): string | null {
  const rows = text.split('\n').flatMap((line) => {
    const [device, type, state] = splitNmcli(line.trim())
    if (!device || type !== 'wifi' || !IFACE_NAME.test(device)) return []
    return [{ device, state: state ?? '' }]
  })
  return rows.find((row) => row.state === 'connected')?.device ?? rows[0]?.device ?? null
}

export function parseNmcliWifi(text: string): { networks: WifiNetwork[]; joined: { ssid?: string; bssid?: string } | null } {
  const networks: WifiNetwork[] = []
  let joined: { ssid?: string; bssid?: string } | null = null
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const [inUse, ssid, bssidText, signalText, freqText, chanText, security, device] = splitNmcli(line)
    if (device && !IFACE_NAME.test(device)) continue
    const bssid = macAddress(bssidText ?? '')
    if (!bssid) continue
    const frequency = freqMhz(freqText ?? '')
    const channelText = Number(chanText)
    const located = frequency != null ? bandChannel(frequency) : null
    const channel = Number.isInteger(channelText) && channelText > 0 ? channelText : located?.channel ?? 0
    const band = located?.band ?? (channel > 14 ? '5' : '2.4')
    const frequencyMhz = frequency ?? (channel > 0 ? channelToFreq(band, channel) : 0)
    if (!frequencyMhz) continue
    const securityReading = securityFromLabels({ text: security ?? '' })
    const network = emptyNetwork({
      ssid: (ssid ?? '').slice(0, 128),
      bssid,
      rssi: nmcliSignalToRssi(Number(signalText)),
      frequencyMhz,
      channel,
      band,
      capabilities: securityReading.capabilities,
      securityTypes: securityReading.types,
    })
    const previous = networks.find((item) => item.bssid === bssid)
    if (!previous || network.rssi > previous.rssi) {
      if (previous) networks.splice(networks.indexOf(previous), 1)
      networks.push(network)
    }
    if ((inUse ?? '').trim() === '*' && !joined) {
      joined = { ...(network.ssid ? { ssid: network.ssid } : {}), bssid }
    }
  }
  return { networks: networks.slice(0, 512), joined }
}

export function parseNmcliActive(text: string): { ssid?: string; bssid?: string } | null {
  for (const line of text.split('\n')) {
    const [active, ssid, bssidText] = splitNmcli(line.trim())
    if (active !== 'yes' && active !== '*') continue
    const bssid = macAddress(bssidText ?? '')
    const name = (ssid ?? '').slice(0, 128)
    if (!bssid && !name) continue
    return { ...(name ? { ssid: name } : {}), ...(bssid ? { bssid } : {}) }
  }
  return null
}

function hexBytes(text: string): number[] {
  return text.trim().split(/\s+/).flatMap((part) => {
    if (!/^[0-9a-f]{2}$/i.test(part)) return []
    return [Number.parseInt(part, 16)]
  })
}

function maxRate(block: string): number | null {
  const rates = [...block.matchAll(/(?:Supported rates|Extended supported rates):\s*([^\n]+)/gi)]
  const values = rates.flatMap((match) => [...(match[1] ?? '').matchAll(/(\d+(?:\.\d+)?)/g)].map((item) => Number(item[1])))
  const finite = values.filter((value) => Number.isFinite(value))
  if (finite.length === 0) return null
  return Math.round(Math.max(...finite))
}

function widthOf(block: string, band: string, frequencyMhz: number): { width: number; center0: number; center1: number } {
  const line = block.match(/channel width:\s*([^\n]+)/i)?.[1] ?? ''
  let width = 20
  if (/160/.test(line)) width = 160
  else if (/80/.test(line)) width = 80
  else if (/40/.test(line) || /STA channel width:\s*any/i.test(block)) width = 40
  const segment1 = Number(block.match(/center freq segment 1:\s*(\d+)/i)?.[1] ?? 0)
  const segment2 = Number(block.match(/center freq segment 2:\s*(\d+)/i)?.[1] ?? 0)
  const center0 = segment1 > 0 ? channelToFreq(band, segment1) : frequencyMhz
  const center1 = segment2 > 0 ? channelToFreq(band, segment2) : 0
  return { width, center0: center0 || frequencyMhz, center1 }
}

function standardOf(block: string): string {
  if (/\bEHT\b|EHT operation/i.test(block)) return 'be'
  if (/\bHE operation\b|\bHE capabilities\b/i.test(block)) return 'ax'
  if (/VHT operation|VHT capabilities/i.test(block)) return 'ac'
  if (/HT operation|HT capabilities/i.test(block)) return 'n'
  return 'unknown'
}

function suitesOf(block: string): { text: string; wpa1: boolean; privacy: boolean } {
  let section = ''
  const suites: string[] = []
  let wpa1 = false
  for (const line of block.split('\n')) {
    if (/^\tRSN:/.test(line)) section = 'rsn'
    else if (/^\tWPA:/.test(line)) {
      section = 'wpa'
      wpa1 = true
    } else if (/^\t[A-Za-z]/.test(line)) section = ''
    if (!section || !/Authentication suites:/.test(line)) continue
    suites.push(line.split(':').slice(1).join(':'))
  }
  return {
    text: suites.join(' '),
    wpa1,
    privacy: /capability:.*Privacy/i.test(block),
  }
}

export function parseIwScan(text: string): WifiSurvey {
  const networks: WifiNetwork[] = []
  const remoteHits: RemoteHit[] = []
  let interfaceBand: string | null = null
  let interfaceChannel: number | null = null
  let interfaceNoise: number | null = null
  let joined: { ssid?: string; bssid?: string } | null = null
  for (const chunk of text.split(/\n(?=BSS )/)) {
    const header = chunk.match(/^BSS ([0-9a-f:]{17})/i)
    if (!header) continue
    const bssid = macAddress(header[1] ?? '')
    if (!bssid) continue
    const frequency = Number(chunk.match(/\bfreq:\s*(\d+)/)?.[1] ?? 0)
    const located = bandChannel(frequency)
    if (!located || !frequency) continue
    const channelText = Number(chunk.match(/DS Parameter set:\s*channel\s+(\d+)/i)?.[1] ?? located.channel)
    const channel = Number.isInteger(channelText) && channelText > 0 ? channelText : located.channel
    const ssid = (chunk.match(/\n\tSSID: ?(.*)/)?.[1] ?? '').trim().slice(0, 128)
    const rssi = Math.round(Number(chunk.match(/signal:\s*(-?\d+(?:\.\d+)?)\s*dBm/i)?.[1] ?? Number.NaN))
    if (!Number.isFinite(rssi)) continue
    const noise = Number(chunk.match(/noise:\s*(-?\d+(?:\.\d+)?)\s*dBm/i)?.[1] ?? Number.NaN)
    const width = widthOf(chunk, located.band, frequency)
    const security = securityFromLabels(suitesOf(chunk))
    const ouis: string[] = []
    for (const match of chunk.matchAll(/Vendor specific:\s*OUI\s+([0-9a-f:]{8})\s*,\s*data:\s*([0-9a-f ]+)/gi)) {
      const oui = (match[1] ?? '').toLowerCase()
      if (oui && ouis.length < 16 && !ouis.includes(oui)) ouis.push(oui)
      if (oui !== REMOTE_OUI) continue
      const data = hexBytes(match[2] ?? '')
      if (data[0] !== 0x0d || data.length + 3 > 255) continue
      const bytes = [221, data.length + 3, 0xfa, 0x0b, 0xbc, ...data]
      remoteHits.push({
        band: located.band,
        channel,
        widthMhz: width.width,
        rssi,
        bytes,
      })
    }
    const stations = Number(chunk.match(/station count:\s*(\d+)/i)?.[1] ?? Number.NaN)
    const utilization = Number(chunk.match(/channel utilisation:\s*(\d+)\s*\/\s*255/i)?.[1] ?? Number.NaN)
    const admission = Number(chunk.match(/available admission capacity:\s*(\d+)/i)?.[1] ?? Number.NaN)
    const country = chunk.match(/Country:\s*([A-Z]{2})/)?.[1] ?? null
    const network = emptyNetwork({
      ssid,
      bssid,
      rssi,
      frequencyMhz: frequency,
      channel,
      band: located.band,
      channelWidthMhz: width.width,
      centerFreq0: width.center0,
      centerFreq1: width.center1,
      wifiStandard: standardOf(chunk),
      capabilities: security.capabilities,
      securityTypes: security.types,
      countryCode: country,
      maxRateMbps: maxRate(chunk),
      stationCount: Number.isFinite(stations) ? stations : null,
      channelUtilization: Number.isFinite(utilization) ? utilization : null,
      admissionCapacity: Number.isFinite(admission) ? admission : null,
      vendorOuis: ouis,
      noiseDbm: Number.isFinite(noise) ? Math.round(noise) : null,
    })
    const previous = networks.find((item) => item.bssid === bssid)
    if (!previous || network.rssi > previous.rssi) {
      if (previous) networks.splice(networks.indexOf(previous), 1)
      networks.push(network)
    }
    if (/^BSS [^\n]*-- associated/.test(chunk)) {
      interfaceBand = located.band
      interfaceChannel = channel
      if (network.noiseDbm != null) interfaceNoise = network.noiseDbm
      joined = { ...(ssid ? { ssid } : {}), bssid }
    }
  }
  return {
    networks: networks.slice(0, 512),
    remoteHits: remoteHits.slice(0, 64),
    interfaceBand,
    interfaceChannel,
    interfaceNoise,
    joined,
    coarse: false,
    wifiOn: true,
  }
}

function dbusData(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  if ('data' in value) return (value as { data?: unknown }).data
  return value
}

function propValue(props: unknown[], name: string): unknown {
  for (const prop of props) {
    if (!Array.isArray(prop) || prop[0] !== name) continue
    return dbusData(prop[1])
  }
  return undefined
}

function remoteService(uuid: string): boolean {
  const text = uuid.toLowerCase()
  return text === 'fffa' || text.startsWith('0000fffa')
}

function byteList(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    const parsed = numberOrNull(item)
    return parsed == null || parsed < 0 || parsed > 255 ? [] : [parsed]
  })
}

export function parseBluezObjects(text: string): { devices: BleDevice[]; bleRemote: number[][]; adapterPath: string | null } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { devices: [], bleRemote: [], adapterPath: null }
  }
  const devices: BleDevice[] = []
  const bleRemote: number[][] = []
  let adapterPath: string | null = null
  function walk(node: unknown): void {
    if (Array.isArray(node)) {
      const path = node[0]
      const ifaces = node[1]
      if (typeof path === 'string' && path.startsWith('/org/bluez/') && Array.isArray(ifaces)) {
        for (const iface of ifaces) {
          if (!Array.isArray(iface)) continue
          const name = iface[0]
          const props = iface[1]
          if (name === 'org.bluez.Adapter1' && ADAPTER_PATH.test(path)) adapterPath = path
          if (name === 'org.bluez.Device1' && Array.isArray(props)) readDevice(props)
        }
      }
      for (const child of node) walk(child)
      return
    }
    if (!node || typeof node !== 'object') return
    for (const child of Object.values(node)) walk(child)
  }
  function readDevice(props: unknown[]): void {
    const address = macAddress(String(propValue(props, 'Address') ?? ''))
    const rssi = numberOrNull(propValue(props, 'RSSI'))
    if (!address || rssi == null) return
    const stated = propValue(props, 'AddressType')
    const addressType = stated === 'public' ? 'public' : stated === 'random' || locallyAdministered(address) ? 'random' : 'public'
    const rawName = propValue(props, 'Name')
    const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim().slice(0, 80) : null
    const tx = numberOrNull(propValue(props, 'TxPower'))
    const uuids = propValue(props, 'UUIDs')
    const serviceUuids = Array.isArray(uuids)
      ? uuids.flatMap((item) => typeof item === 'string' ? [item.toLowerCase().slice(0, 80)] : []).slice(0, 32)
      : []
    devices.push({
      address,
      addressType,
      name,
      rssi: Math.round(rssi),
      txPower: tx == null || tx === 127 ? null : Math.round(tx),
      serviceUuids,
    })
    const serviceData = propValue(props, 'ServiceData')
    if (!Array.isArray(serviceData)) return
    for (const entry of serviceData) {
      if (!Array.isArray(entry)) continue
      const uuid = String(entry[0] ?? '').toLowerCase()
      if (!remoteService(uuid)) continue
      const bytes = byteList(dbusData(entry[1]))
      if (bytes.length < 25 || bytes.length > 400 || bleRemote.length >= 64) continue
      bleRemote.push(bytes)
    }
  }
  walk(parsed)
  return { devices: devices.slice(0, 256), bleRemote, adapterPath }
}

export function fixFromTpv(line: string, nowMs: number, referenceAltitude: number | null): {
  sawTpv: boolean
  fresh: boolean
  fix: GpsFix | null
  referenceAltitude: number | null
} {
  const empty = { sawTpv: false, fresh: false, fix: null, referenceAltitude }
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return empty
  }
  if (!parsed || typeof parsed !== 'object') return empty
  const row = parsed as Record<string, unknown>
  if (row.class !== 'TPV') return empty
  const mode = numberOrNull(row.mode)
  if (mode !== 3) return { sawTpv: true, fresh: false, fix: null, referenceAltitude }
  const lat = numberOrNull(row.lat)
  const lon = numberOrNull(row.lon)
  const time = typeof row.time === 'string' ? Date.parse(row.time) : Number.NaN
  const age = Number.isFinite(time) ? nowMs - time : Number.NaN
  const eph = numberOrNull(row.eph)
  const epx = numberOrNull(row.epx)
  const epy = numberOrNull(row.epy)
  const accuracy = eph != null && eph >= 0 ? eph : epx != null && epy != null && epx >= 0 && epy >= 0 ? Math.max(epx, epy) : null
  const fresh = lat != null && lon != null && locationIsFresh({ ageMs: age, accuracyM: accuracy })
  if (!fresh || lat == null || lon == null || accuracy == null) {
    return { sawTpv: true, fresh: false, fix: null, referenceAltitude }
  }
  const altitude = numberOrNull(row.alt)
  const vertical = numberOrNull(row.epv)
  const speed = numberOrNull(row.speed)
  let reference = referenceAltitude
  const located = altitude != null && vertical != null && vertical >= 0
  if (located && reference == null) reference = altitude
  return {
    sawTpv: true,
    fresh: true,
    referenceAltitude: reference,
    fix: {
      lat,
      lon,
      accuracy,
      locationAgeMs: age,
      ...(located && reference != null && altitude != null && vertical != null
        ? { altitudeM: altitude, verticalAccuracyM: vertical, relativeM: altitude - reference }
        : {}),
      ...(speed != null && speed >= 0 ? { speedMps: speed } : {}),
    },
  }
}

export function openGpsd(): GpsPort {
  let socket: Socket | null = null
  let buffer = ''
  let status: 'granted' | 'denied' | 'not-determined' = 'not-determined'
  let latest: string | null = null
  let reference: number | null = null
  let stopped = true

  function connect(): void {
    if (socket || stopped) return
    const sock = connectNet({ host: '127.0.0.1', port: 2947 })
    socket = sock
    sock.setEncoding('utf8')
    sock.on('connect', () => {
      sock.write('?WATCH={"enable":true,"json":true};\n')
    })
    sock.on('data', (chunk: string) => {
      buffer += chunk
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline)
        buffer = buffer.slice(newline + 1)
        const read = fixFromTpv(line, Date.now(), reference)
        if (read.fresh && read.fix) {
          latest = line
          reference = read.referenceAltitude
          status = 'granted'
        }
        newline = buffer.indexOf('\n')
      }
      if (buffer.length > 65536) buffer = ''
    })
    sock.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ECONNREFUSED' || error.code === 'EHOSTUNREACH' || error.code === 'ENETUNREACH') status = 'denied'
      if (socket === sock) socket = null
    })
    sock.on('close', () => {
      if (socket === sock) socket = null
    })
  }

  return {
    start() {
      stopped = false
      connect()
    },
    stop() {
      stopped = true
      socket?.destroy()
      socket = null
      buffer = ''
    },
    status() {
      return status
    },
    fix(nowMs) {
      if (!latest) return null
      const read = fixFromTpv(latest, nowMs, reference)
      reference = read.referenceAltitude
      if (!read.fresh || !read.fix) {
        if (status === 'granted') status = 'not-determined'
        return null
      }
      status = 'granted'
      return read.fix
    },
    forget() {
      latest = null
      reference = null
      if (status === 'granted') status = 'not-determined'
    },
  }
}

async function runAllowed(run: RadioRunner, bin: RadioBin, args: readonly string[]): Promise<RadioRun> {
  if (!commandAllowed(bin, args)) return { ok: false, stdout: '', stderr: 'refused' }
  return run(bin, args)
}

function surveyMessage(input: { gps: 'granted' | 'denied' | 'not-determined'; bluetoothOn: boolean; networks: number; coarse: boolean; wifiOn: boolean }): string {
  if (input.gps !== 'granted') return 'Scanning. Allow Location to record where networks were heard. Start gpsd.'
  if (!input.bluetoothOn) return 'Allow Bluetooth for Observer.to to read nearby advertisements.'
  if (!input.wifiOn || input.networks === 0) return 'No Wi-Fi networks were found.'
  if (input.coarse) return 'Scanning nearby networks. Signal is approximate until iw is allowed.'
  return 'Scanning nearby networks.'
}

export async function collectSweep(input: { run: RadioRunner; now: () => number; gps: GpsPort }): Promise<{
  body: Record<string, unknown>
  joined: { ssid?: string; bssid?: string } | null
}> {
  const fix = input.gps.fix(input.now())
  const objects = await runAllowed(input.run, 'busctl', BUSCTL_OBJECTS)
  const blue = objects.ok ? parseBluezObjects(objects.stdout) : { devices: [], bleRemote: [], adapterPath: null }
  if (blue.adapterPath) await runAllowed(input.run, 'busctl', ['call', 'org.bluez', blue.adapterPath, 'org.bluez.Adapter1', 'StartDiscovery'])
  const devices = await runAllowed(input.run, 'nmcli', NMCLI_DEVICES)
  const iface = devices.ok ? chooseWifiIface(devices.stdout) : null
  const scanArgs = iface ? wifiScanArgs(iface) : null
  const iw = scanArgs ? await runAllowed(input.run, 'iw', scanArgs) : { ok: false, stdout: '' }
  let survey: WifiSurvey
  if (iw.ok) {
    survey = parseIwScan(iw.stdout)
  } else {
    const listed = await runAllowed(input.run, 'nmcli', NMCLI_LIST)
    const parsed = listed.ok ? parseNmcliWifi(listed.stdout) : { networks: [], joined: null }
    survey = {
      networks: parsed.networks,
      remoteHits: [],
      interfaceBand: null,
      interfaceChannel: null,
      interfaceNoise: null,
      joined: parsed.joined,
      coarse: listed.ok,
      wifiOn: listed.ok,
    }
  }
  let joined = survey.joined
  if (!joined) {
    const active = await runAllowed(input.run, 'nmcli', NMCLI_ACTIVE)
    joined = active.ok ? parseNmcliActive(active.stdout) : null
  }
  const body: Record<string, unknown> = {
    wifiOn: survey.wifiOn,
    bluetoothOn: objects.ok && blue.adapterPath != null,
    cellOn: false,
    networks: survey.networks,
    devices: blue.devices,
    cells: [],
    remoteHits: survey.remoteHits,
    bleRemote: blue.bleRemote,
    message: surveyMessage({
      gps: input.gps.status(),
      bluetoothOn: objects.ok && blue.adapterPath != null,
      networks: survey.networks.length,
      coarse: survey.coarse,
      wifiOn: survey.wifiOn,
    }),
  }
  if (survey.interfaceBand) body.interfaceBand = survey.interfaceBand
  if (survey.interfaceChannel != null) body.interfaceChannel = survey.interfaceChannel
  if (survey.interfaceNoise != null) body.interfaceNoise = survey.interfaceNoise
  if (fix) Object.assign(body, fix)
  return { body, joined }
}

function systemRun(bin: RadioBin, args: readonly string[]): Promise<RadioRun> {
  if (!commandAllowed(bin, args)) return Promise.resolve({ ok: false, stdout: '', stderr: 'refused' })
  const path = BIN_PATHS[bin].find((candidate) => existsSync(candidate))
  if (!path) return Promise.resolve({ ok: false, stdout: '', stderr: 'missing' })
  return new Promise((resolve) => {
    execFile(path, args, { timeout: 8000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        stdout: typeof stdout === 'string' ? stdout : '',
        stderr: typeof stderr === 'string' ? stderr : '',
      })
    })
  })
}

export function createLinuxScanner(options: {
  run?: RadioRunner
  now?: () => number
  openGps?: () => GpsPort
} = {}): LinuxScanner {
  const run = options.run ?? systemRun
  const now = options.now ?? Date.now
  const gps = (options.openGps ?? openGpsd)()
  let period = 3000
  let backlog = 0
  let timer: ReturnType<typeof setInterval> | null = null
  let running = false
  let ticking = false
  let callback: ((json: string) => void) | null = null
  let joined: { ssid?: string; bssid?: string } | null = null

  async function tick(): Promise<void> {
    if (!running || ticking) return
    ticking = true
    try {
      const sweep = await collectSweep({ run, now, gps })
      joined = sweep.joined
      if (!running || !callback || backlog >= BACKLOG_LIMIT) return
      callback(JSON.stringify(sweep.body))
    } catch {
      if (running && callback && backlog < BACKLOG_LIMIT) {
        callback(JSON.stringify({
          message: 'The Wi-Fi scanner is unavailable.',
          wifiOn: false,
          bluetoothOn: false,
          cellOn: false,
          networks: [],
          devices: [],
          cells: [],
        }))
      }
    } finally {
      ticking = false
    }
  }

  return {
    start(next) {
      callback = next
      running = true
      gps.start()
      void tick()
      if (timer) clearInterval(timer)
      timer = setInterval(() => { void tick() }, period)
      timer.unref?.()
    },
    stop() {
      running = false
      if (timer) clearInterval(timer)
      timer = null
      gps.stop()
      const notify = callback
      callback = null
      notify?.(JSON.stringify({ stopped: true }))
    },
    setPeriod(ms) {
      period = Math.max(1000, Math.min(60_000, Math.round(ms) || 3000))
      if (!timer) return
      clearInterval(timer)
      timer = setInterval(() => { void tick() }, period)
      timer.unref?.()
    },
    setBacklog(count) {
      backlog = Number.isFinite(count) && count > 0 ? Math.round(count) : 0
    },
    promptLocation() {
      gps.start()
    },
    requestLocation() {
      gps.start()
    },
    freshFix() {
      gps.start()
      const fix = gps.fix(Date.now())
      if (!fix) return null
      return { lat: fix.lat, lon: fix.lon, accuracy: fix.accuracy, locationAgeMs: fix.locationAgeMs }
    },
    forgetLocation() {
      gps.forget()
    },
    locationStatus() {
      return gps.status()
    },
    async joinedNetwork() {
      try {
        const active = await runAllowed(run, 'nmcli', NMCLI_ACTIVE)
        const parsed = active.ok ? parseNmcliActive(active.stdout) : null
        if (parsed) joined = parsed
        return parsed ?? joined
      } catch {
        return joined
      }
    },
  }
}
