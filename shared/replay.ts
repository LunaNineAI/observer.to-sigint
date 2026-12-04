import { cellKeyOf } from './radios.js'
import { cleanSiteId } from './siteScope.js'
import { classifySecurity } from './security.js'
import type { ScanAp, ScanCell, ScanDevice, SecurityLabel } from './types.js'

export const REPLAY_LIMIT = 500

export interface CompactWifi {
  bssid: string
  ssid: string
  rssi: number
  channel: number
  security: SecurityLabel
  stationCount: number | null
  channelUtilization: number | null
  admissionCapacity: number | null
}

export interface CompactBle {
  address: string
  name: string | null
  rssi: number
}

export interface CompactCell {
  key: string
  radio: string
  rssi: number
}

export const TRACK_WINDOW_MS = 6 * 60 * 60 * 1000
export const TRACK_FETCH_LIMIT = 8000
export const TRACK_POINT_LIMIT = 2000

export interface TrackFix {
  observedAt: string
  lat: number
  lon: number
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
  speedMps: number | null
}

export interface CompactScan {
  scanId: string
  driveId: string | null
  scannerId: string | null
  scannerLabel: string | null
  observedAt: string
  lat: number | null
  lon: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  speedMps?: number | null
  siteId?: string | null
  wifi: CompactWifi[]
  bluetooth: CompactBle[]
  cells?: CompactCell[]
}

export function compactScan(input: {
  scanId: string
  driveId?: string | null
  scannerId?: string | null
  scannerLabel?: string | null
  observedAt: string
  lat?: number | null
  lon?: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  speedMps?: number | null
  siteId?: string | null
  networks?: ScanAp[]
  devices?: ScanDevice[]
  cells?: ScanCell[]
}): CompactScan {
  return {
    scanId: input.scanId,
    driveId: input.driveId ?? null,
    scannerId: input.scannerId ?? null,
    scannerLabel: input.scannerLabel?.trim().slice(0, 80) || null,
    observedAt: input.observedAt,
    lat: input.lat ?? null,
    lon: input.lon ?? null,
    altitudeM: finite(input.altitudeM),
    verticalAccuracyM: finite(input.verticalAccuracyM),
    relativeM: finite(input.relativeM),
    speedMps: finite(input.speedMps),
    siteId: cleanSiteId(input.siteId),
    wifi: (input.networks ?? []).flatMap((network) => {
      const bssid = network.bssid?.trim().toLowerCase()
      if (!bssid || !Number.isFinite(network.rssi)) return []
      return [{
        bssid,
        ssid: network.ssid,
        rssi: network.rssi,
        channel: network.channel,
        security: classifySecurity(network.capabilities ?? '', network.securityTypes ?? []),
        stationCount: finite(network.stationCount),
        channelUtilization: finite(network.channelUtilization),
        admissionCapacity: finite(network.admissionCapacity),
      }]
    }),
    bluetooth: (input.devices ?? []).flatMap((device) => {
      if (!device.address?.trim() || !Number.isFinite(device.rssi)) return []
      return [{
        address: device.address.trim().toLowerCase(),
        name: device.name?.trim().slice(0, 120) || null,
        rssi: device.rssi,
      }]
    }),
    cells: (input.cells ?? []).flatMap((cell) => {
      const mcc = cell.mcc?.trim()
      const mnc = cell.mnc?.trim()
      const area = cell.area?.trim()
      const cellId = cell.cellId == null ? '' : String(cell.cellId).trim()
      if (!cell.radio || !mcc || !mnc || !area || !cellId || !Number.isFinite(cell.rssi)) return []
      return [{
        key: cellKeyOf({ radio: cell.radio, mcc, mnc, area, cellId }),
        radio: cell.radio,
        rssi: cell.rssi,
      }]
    }),
  }
}

export function withoutTombstones(
  scan: CompactScan,
  hidden: (kind: 'ap' | 'adv', id: string) => boolean,
): CompactScan {
  return {
    ...scan,
    wifi: scan.wifi.filter((network) => !hidden('ap', network.bssid)),
    bluetooth: scan.bluetooth.filter((device) => !hidden('adv', device.address)),
    cells: scan.cells ?? [],
  }
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export const CLIP_HUD_LIMIT = 80

export interface HudSignal {
  kind: 'wifi' | 'bluetooth' | 'cell'
  id: string
  label: string
  rssi: number
}

export function signalsAtRecording(
  scans: readonly CompactScan[],
  input: {
    fromMs: number
    toMs: number
    nearby: (lat: number, lon: number) => boolean
    limit?: number
  },
): { signals: HudSignal[]; omitted: number } {
  if (!Number.isFinite(input.fromMs) || !Number.isFinite(input.toMs) || input.toMs < input.fromMs) {
    return { signals: [], omitted: 0 }
  }
  const best = new Map<string, HudSignal>()
  for (const scan of scans) {
    const at = Date.parse(scan.observedAt)
    if (!Number.isFinite(at) || at < input.fromMs || at > input.toMs) continue
    if (scan.lat == null || scan.lon == null || !Number.isFinite(scan.lat) || !Number.isFinite(scan.lon)) continue
    if (!input.nearby(scan.lat, scan.lon)) continue
    for (const network of scan.wifi) {
      if (!Number.isFinite(network.rssi)) continue
      const id = `wifi:${network.bssid}`
      const name = hudText(network.ssid, 32) || 'Hidden'
      const label = Number.isFinite(network.channel) ? `${name} · ${network.channel}` : name
      keepStronger(best, { kind: 'wifi', id, label: label.slice(0, 48), rssi: network.rssi })
    }
    for (const device of scan.bluetooth) {
      if (!Number.isFinite(device.rssi)) continue
      const id = `bluetooth:${device.address}`
      const label = hudText(device.name ?? '', 40) || 'Unnamed'
      keepStronger(best, { kind: 'bluetooth', id, label, rssi: device.rssi })
    }
    for (const cell of scan.cells ?? []) {
      if (!Number.isFinite(cell.rssi)) continue
      const id = `cell:${cell.key}`
      const label = hudText(cell.radio, 8).toUpperCase() || 'Cell'
      keepStronger(best, { kind: 'cell', id, label, rssi: cell.rssi })
    }
  }
  const ranked = [...best.values()].sort((a, b) => b.rssi - a.rssi || a.label.localeCompare(b.label))
  const limit = input.limit ?? CLIP_HUD_LIMIT
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : CLIP_HUD_LIMIT
  return { signals: ranked.slice(0, cap), omitted: Math.max(0, ranked.length - cap) }
}

function hudText(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max)
}

function keepStronger(best: Map<string, HudSignal>, next: HudSignal): void {
  const current = best.get(next.id)
  if (!current || next.rssi > current.rssi) best.set(next.id, next)
}

export function trackFixFrom(scan: CompactScan): TrackFix | null {
  if (scan.lat == null || scan.lon == null || !Number.isFinite(scan.lat) || !Number.isFinite(scan.lon)) return null
  return {
    observedAt: scan.observedAt,
    lat: scan.lat,
    lon: scan.lon,
    altitudeM: finite(scan.altitudeM),
    verticalAccuracyM: finite(scan.verticalAccuracyM),
    relativeM: finite(scan.relativeM),
    speedMps: finite(scan.speedMps),
  }
}

export function thinTrack<T>(items: T[], limit: number): T[] {
  if (limit < 1 || items.length <= limit) return items.slice()
  if (limit === 1) return [items[items.length - 1]]
  const last = items.length - 1
  const picked: T[] = []
  for (let index = 0; index < limit; index += 1) {
    const item = items[Math.round((index * last) / (limit - 1))]
    if (picked[picked.length - 1] !== item) picked.push(item)
  }
  return picked
}
