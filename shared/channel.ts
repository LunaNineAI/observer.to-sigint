export interface ChannelObservation {
  band: '2.4' | '5'
  channel: number
  frequencyMhz: number
  widthMhz: 20 | 40 | 80
  rssi: number
  noiseDbm: number | null
  utilization: number | null
  bssid: string | null
  ssid: string | null
}

export interface RemoteId {
  aircraftId: string | null
  lat: number | null
  lon: number | null
  altitudeM: number | null
  speedMps: number | null
}

export interface RemoteHit {
  transport: 'wifi' | 'bluetooth'
  channel: number | null
  widthMhz: 20 | 40 | 80 | null
  id: RemoteId
}

export interface AirSweep {
  lat: number | null
  lon: number | null
  channels: ChannelObservation[]
  remoteIds: RemoteHit[]
  noiseUnknown: boolean
}

export interface HeardRadio {
  address: string
  name: string | null
  rssi: number
  channel: number | null
  widthMhz: 20 | 40 | 80 | null
}

const WIDTHS = new Set([20, 40, 80])

export function channelObservation(input: {
  band: string
  channel: number
  frequencyMhz: number
  widthMhz: number
  rssi: number
  noiseDbm?: number | null
  utilization?: number | null
  bssid?: string | null
  ssid?: string | null
}): ChannelObservation | null {
  if (input.band === '6' || input.band === '6GHz') return null
  if (input.band !== '2.4' && input.band !== '5') return null
  if (!WIDTHS.has(input.widthMhz)) return null
  if (!Number.isFinite(input.rssi) || !Number.isFinite(input.frequencyMhz)) return null
  return {
    band: input.band,
    channel: input.channel,
    frequencyMhz: input.frequencyMhz,
    widthMhz: input.widthMhz as 20 | 40 | 80,
    rssi: input.rssi,
    noiseDbm: finiteOrNull(input.noiseDbm),
    utilization: finiteOrNull(input.utilization),
    bssid: input.bssid ?? null,
    ssid: input.ssid ?? null,
  }
}

export function remoteIdFromInformationElements(bytes: Uint8Array): RemoteId | null {
  let offset = 0
  let found: RemoteId | null = null
  while (offset + 2 <= bytes.length) {
    const elementId = bytes[offset] ?? 0
    const length = bytes[offset + 1] ?? 0
    if (offset + 2 + length > bytes.length) break
    if (elementId === 221 && length >= 4) {
      const body = bytes.subarray(offset + 2, offset + 2 + length)
      if (body[0] === 0xfa && body[1] === 0x0b && body[2] === 0xbc && body[3] === 0x0d) {
        found = mergeRemote(found, parseRemotePayload(body.subarray(4)))
      }
    }
    offset += 2 + length
  }
  return found
}

export function remoteIdFromBleServiceData(bytes: Uint8Array): RemoteId | null {
  return parseRemotePayload(bytes)
}

export function noiseOnly(input: { noiseDbm: number | null; beacon: boolean }): 'unknown' | null {
  if (input.beacon || input.noiseDbm == null) return null
  if (input.noiseDbm > -90) return 'unknown'
  return null
}

export function sweepFromNative(value: unknown): AirSweep {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const networks = Array.isArray(raw.networks) ? raw.networks : []
  const channels = networks.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const network = item as Record<string, unknown>
    const observed = channelObservation({
      band: String(network.band ?? ''),
      channel: numberValue(network.channel) ?? 0,
      frequencyMhz: numberValue(network.frequencyMhz) ?? 0,
      widthMhz: numberValue(network.channelWidthMhz) ?? 20,
      rssi: numberValue(network.rssi) ?? 0,
      noiseDbm: numberValue(network.noiseDbm),
      utilization: numberValue(network.channelUtilization),
      bssid: typeof network.bssid === 'string' ? network.bssid : null,
      ssid: typeof network.ssid === 'string' ? network.ssid : null,
    })
    return observed ? [observed] : []
  })
  const remoteIds: RemoteHit[] = []
  for (const hit of Array.isArray(raw.remoteHits) ? raw.remoteHits : []) {
    if (!hit || typeof hit !== 'object') continue
    const row = hit as Record<string, unknown>
    const bytes = byteList(row.bytes)
    if (!bytes) continue
    const id = remoteIdFromInformationElements(bytes)
    if (!id) continue
    const width = numberValue(row.widthMhz)
    remoteIds.push({
      transport: 'wifi',
      channel: numberValue(row.channel),
      widthMhz: width === 20 || width === 40 || width === 80 ? width : null,
      id,
    })
  }
  for (const item of Array.isArray(raw.bleRemote) ? raw.bleRemote : []) {
    const bytes = byteList(item)
    if (!bytes) continue
    const id = remoteIdFromBleServiceData(bytes)
    if (!id) continue
    remoteIds.push({ transport: 'bluetooth', channel: null, widthMhz: null, id })
  }
  const interfaceBand = String(raw.interfaceBand ?? '')
  const interfaceChannel = numberValue(raw.interfaceChannel)
  const interfaceNoise = numberValue(raw.interfaceNoise)
  const beaconOnInterface = channels.some((channel) => channel.channel === interfaceChannel && channel.band === interfaceBand)
  return {
    lat: numberValue(raw.lat),
    lon: numberValue(raw.lon),
    channels,
    remoteIds,
    noiseUnknown: noiseOnly({ noiseDbm: interfaceNoise, beacon: beaconOnInterface || channels.length > 0 && interfaceChannel == null }) === 'unknown',
  }
}

export function heardRadios(value: unknown): HeardRadio[] {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const radios: HeardRadio[] = []
  for (const item of Array.isArray(raw.networks) ? raw.networks : []) {
    if (!item || typeof item !== 'object') continue
    const network = item as Record<string, unknown>
    const observed = channelObservation({
      band: String(network.band ?? ''),
      channel: numberValue(network.channel) ?? 0,
      frequencyMhz: numberValue(network.frequencyMhz) ?? 0,
      widthMhz: numberValue(network.channelWidthMhz) ?? 20,
      rssi: numberValue(network.rssi) ?? 0,
      bssid: typeof network.bssid === 'string' ? network.bssid : null,
      ssid: typeof network.ssid === 'string' ? network.ssid : null,
    })
    if (!observed?.bssid) continue
    radios.push({
      address: observed.bssid.toLowerCase(),
      name: observed.ssid,
      rssi: observed.rssi,
      channel: observed.channel,
      widthMhz: observed.widthMhz,
    })
  }
  for (const item of Array.isArray(raw.devices) ? raw.devices : []) {
    if (!item || typeof item !== 'object') continue
    const device = item as Record<string, unknown>
    if (typeof device.address !== 'string' || !device.address.trim()) continue
    const rssi = numberValue(device.rssi)
    if (rssi == null) continue
    radios.push({
      address: device.address.toLowerCase(),
      name: typeof device.name === 'string' ? device.name : null,
      rssi,
      channel: null,
      widthMhz: null,
    })
  }
  return radios
}

export function listedDrone(input: {
  address: string
  name: string | null
  rssi: readonly number[]
  ouis: readonly string[]
  names: readonly string[]
  macInsideSite: boolean
}): boolean {
  if (!input.macInsideSite) return false
  if (input.rssi.length < 3) return false
  const span = Math.max(...input.rssi) - Math.min(...input.rssi)
  if (span < 4) return false
  const oui = input.address.toLowerCase().slice(0, 8)
  const name = (input.name ?? '').toLowerCase()
  const ouiHit = input.ouis.some((item) => item.toLowerCase() === oui)
  const nameHit = name.length > 0 && input.names.some((item) => item && name.includes(item.toLowerCase()))
  return ouiHit || nameHit
}

function parseRemotePayload(bytes: Uint8Array): RemoteId | null {
  return mergeRemote(readMessages(bytes, 0), readMessages(bytes, 1))
}

function readMessages(bytes: Uint8Array, start: number): RemoteId | null {
  if (start >= bytes.length) return null
  const type = (bytes[start] ?? 0) >> 4
  if (type === 0xf) {
    const size = bytes[start + 1] ?? 0
    const count = bytes[start + 2] ?? 0
    if (size !== 25 || count < 1 || count > 9) return null
    if (bytes.length < start + 3 + count * 25) return null
    let found: RemoteId | null = null
    for (let index = 0; index < count; index += 1) {
      const message = bytes.subarray(start + 3 + index * 25, start + 3 + (index + 1) * 25)
      found = mergeRemote(found, readMessage(message))
    }
    return found
  }
  if (type > 5) return null
  let found: RemoteId | null = null
  let offset = start
  while (offset + 25 <= bytes.length) {
    const next = (bytes[offset] ?? 0) >> 4
    if (next > 5) break
    found = mergeRemote(found, readMessage(bytes.subarray(offset, offset + 25)))
    offset += 25
    if (found?.aircraftId && found.lat != null) break
  }
  return found
}

function readMessage(bytes: Uint8Array): RemoteId | null {
  const type = (bytes[0] ?? 0) >> 4
  if (type === 0) {
    const id = asciiId(bytes.subarray(2, 22))
    return id ? { aircraftId: id, lat: null, lon: null, altitudeM: null, speedMps: null } : null
  }
  if (type !== 1) return null
  const lat = readI32(bytes, 5) / 1e7
  const lon = readI32(bytes, 9) / 1e7
  const positioned = lat !== 0 || lon !== 0
  const valid = positioned && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
  const altitudeRaw = readU16(bytes, 15)
  const speedByte = bytes[3] ?? 0
  const speedMult = ((bytes[1] ?? 0) & 0x80) !== 0
  return {
    aircraftId: null,
    lat: valid ? lat : null,
    lon: valid ? lon : null,
    altitudeM: altitudeRaw === 0 ? null : altitudeRaw * 0.5 - 1000,
    speedMps: speedByte === 255 ? null : speedByte * (speedMult ? 0.75 : 0.25),
  }
}

function mergeRemote(left: RemoteId | null, right: RemoteId | null): RemoteId | null {
  if (!left) return right
  if (!right) return left
  const merged = {
    aircraftId: left.aircraftId ?? right.aircraftId,
    lat: left.lat ?? right.lat,
    lon: left.lon ?? right.lon,
    altitudeM: left.altitudeM ?? right.altitudeM,
    speedMps: left.speedMps ?? right.speedMps,
  }
  if (!merged.aircraftId && merged.lat == null && merged.lon == null) return null
  return merged
}

function asciiId(bytes: Uint8Array): string | null {
  let text = ''
  for (const value of bytes) {
    if (value === 0) break
    if (value < 32 || value > 126) return null
    text += String.fromCharCode(value)
  }
  const trimmed = text.trim()
  return trimmed.length ? trimmed : null
}

function byteList(value: unknown): Uint8Array | null {
  if (!Array.isArray(value) || value.length < 25 || value.length > 400) return null
  const bytes = new Uint8Array(value.length)
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index]
    if (typeof item !== 'number' || item < 0 || item > 255) return null
    bytes[index] = item
  }
  return bytes
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readU16(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function readI32(bytes: Uint8Array, offset: number): number {
  const value = (
    (bytes[offset] ?? 0)
    | ((bytes[offset + 1] ?? 0) << 8)
    | ((bytes[offset + 2] ?? 0) << 16)
    | ((bytes[offset + 3] ?? 0) << 24)
  ) >>> 0
  return value > 0x7fffffff ? value - 0x100000000 : value
}
