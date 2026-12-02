import { cellKeyOf } from './radios.js'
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
