import { haversineMeters } from './geo.js'
import { classifySecurity } from './security.js'
import { PIN_REFRESH_MS, PIN_SHIFT_M } from './siteScope.js'
import { RSSI_HOLD_DB } from './stationary.js'
import { RUN_LIMIT_MPS } from './types.js'
import { STILL_MPS } from './travel.js'

/** A new picture is sent twice so a repeat can confirm a finding, then held. */
export const SWEEP_REPEAT_UPLOADS = 2

export interface SweepSample {
  scanId: string
  observedAt: string
  lat: number | null
  lon: number | null
  altitudeM?: number | null
  speedMps?: number | null
  wifiOn?: boolean
  bluetoothOn?: boolean
  cellOn?: boolean
  networks?: readonly unknown[]
  devices?: readonly unknown[]
  cells?: readonly unknown[]
  interfaceNoise?: number | null
  interfaceBand?: string | null
  interfaceChannel?: number | null
  driveId?: string | null
  siteId?: string | null
  orgId?: string | null
  accountId?: string | null
}

export interface UploadPicture {
  key: string
  uploads: number
  at: number
  lat: number | null
  lon: number | null
  altitudeM: number | null
}

export function partitionSweeps<T extends SweepSample>(
  scans: readonly T[],
  picture: UploadPicture | null,
): { upload: T[]; skip: T[]; picture: UploadPicture | null } {
  const ordered = [...scans].sort((left, right) => sweepTime(left) - sweepTime(right) || left.scanId.localeCompare(right.scanId))
  const upload: T[] = []
  const skip: T[] = []
  let current = picture
  for (const scan of ordered) {
    if (!scan.scanId) {
      upload.push(scan)
      continue
    }
    const decision = judgeSweep(current, scan)
    if (decision.upload) {
      upload.push(scan)
      current = decision.picture
    } else {
      skip.push(scan)
    }
  }
  return { upload, skip, picture: current }
}

function judgeSweep(picture: UploadPicture | null, scan: SweepSample): { upload: boolean; picture: UploadPicture } {
  const key = sweepKey(scan)
  const at = sweepTime(scan)
  const lat = finite(scan.lat)
  const lon = finite(scan.lon)
  const altitudeM = finite(scan.altitudeM)
  if (!picture || picture.key !== key || placeMoved(picture, lat, lon, altitudeM)) {
    return { upload: true, picture: { key, uploads: 1, at, lat, lon, altitudeM } }
  }
  if (picture.uploads < SWEEP_REPEAT_UPLOADS || at - picture.at >= PIN_REFRESH_MS) {
    return {
      upload: true,
      picture: { key, uploads: picture.uploads + 1, at, lat, lon, altitudeM },
    }
  }
  return { upload: false, picture }
}

function placeMoved(picture: UploadPicture, lat: number | null, lon: number | null, altitudeM: number | null): boolean {
  if (lat != null && lon != null) {
    if (picture.lat == null || picture.lon == null) return true
    if (haversineMeters(picture.lat, picture.lon, lat, lon) > PIN_SHIFT_M) return true
  }
  if (altitudeM != null && picture.altitudeM != null && Math.abs(altitudeM - picture.altitudeM) > PIN_SHIFT_M) return true
  return false
}

function sweepKey(scan: SweepSample): string {
  const lines = [
    `account:${text(scan.accountId)}`,
    `drive:${text(scan.driveId)}`,
    `site:${text(scan.siteId)}`,
    `org:${text(scan.orgId)}`,
    `wifi:${scan.wifiOn === true}`,
    `bt:${scan.bluetoothOn === true}`,
    `cell:${scan.cellOn === true}`,
    `band:${text(scan.interfaceBand)}`,
    `channel:${whole(scan.interfaceChannel)}`,
    `noise:${bucket(scan.interfaceNoise)}`,
    `speed:${speedClass(scan.speedMps)}`,
  ]
  const radios: string[] = []
  for (const network of records(scan.networks)) {
    const bssid = text(network.bssid).toLowerCase()
    if (!bssid) continue
    const capabilities = text(network.capabilities)
    const types = strings(network.securityTypes)
    radios.push([
      'w',
      bssid,
      text(network.ssid),
      classifySecurity(capabilities, types),
      capabilities,
      whole(network.channel),
      text(network.band),
      bucket(network.rssi),
    ].join('\t'))
  }
  for (const device of records(scan.devices)) {
    const address = text(device.address).toLowerCase()
    if (!address) continue
    radios.push([
      'b',
      address,
      text(device.name),
      text(device.addressType),
      bucket(device.rssi),
      strings(device.serviceUuids).sort().join(','),
    ].join('\t'))
  }
  for (const cell of records(scan.cells)) {
    radios.push([
      'c',
      text(cell.radio),
      text(cell.mcc),
      text(cell.mnc),
      text(cell.area),
      text(cell.cellId),
      cell.registered === true ? '1' : '0',
      bucket(cell.rssi),
    ].join('\t'))
  }
  radios.sort()
  return [...lines, ...radios].join('\n')
}

function speedClass(speed: number | null | undefined): string {
  const value = finite(speed)
  if (value == null || value <= STILL_MPS) return 'still'
  if (value <= RUN_LIMIT_MPS) return 'walk'
  return 'drive'
}

function bucket(value: unknown): string {
  const reading = finite(typeof value === 'number' ? value : Number(value))
  if (reading == null) return ''
  return String(Math.round(reading / RSSI_HOLD_DB) * RSSI_HOLD_DB)
}

function sweepTime(scan: SweepSample): number {
  const time = Date.parse(scan.observedAt)
  return Number.isFinite(time) ? time : 0
}

function records(value: readonly unknown[] | undefined): Record<string, unknown>[] {
  if (!value) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return []
    return [item as Record<string, unknown>]
  })
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => text(item)).filter(Boolean)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function whole(value: unknown): string {
  const reading = finite(typeof value === 'number' ? value : Number(value))
  return reading == null ? '' : String(Math.trunc(reading))
}

function finite(value: number | null | undefined): number | null {
  return value == null || !Number.isFinite(value) ? null : value
}
