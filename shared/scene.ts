import { haversineMeters } from './geo.js'
import { eastNorthMeters } from './height.js'
import { distanceFromRssi } from './pathloss.js'
import { collapseCells, collapseDevices } from './radios.js'
import type {
  Capability,
  ContentKind,
  MotionKind,
  MotionTrack,
  Room,
  RoomMember,
  ScanCell,
  ScanDevice,
  ScenePing,
  SpeedKind,
} from './types.js'
import { RUN_LIMIT_MPS } from './types.js'

const STILL_MPS = 1.5
const GAP_MS = 30_000
const HISTORY_LIMIT = 40
const SOLID_LOCATED = 6

export function pingFrom(scan: {
  observedAt: string
  lat?: number | null
  lon?: number | null
  speedMps?: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  wifiOn?: boolean
  bluetoothOn?: boolean
  cellOn?: boolean
  networks?: { bssid: string; ssid: string; rssi: number }[]
  devices?: ScanDevice[]
  cells?: ScanCell[]
}): ScenePing {
  return {
    observedAt: scan.observedAt,
    lat: scan.lat ?? null,
    lon: scan.lon ?? null,
    speedMps: scan.speedMps ?? null,
    altitudeM: scan.altitudeM ?? null,
    verticalAccuracyM: scan.verticalAccuracyM ?? null,
    relativeM: scan.relativeM ?? null,
    wifiOn: Boolean(scan.wifiOn),
    bluetoothOn: Boolean(scan.bluetoothOn),
    cellOn: Boolean(scan.cellOn),
    networks: (scan.networks ?? []).map((network) => ({
      bssid: network.bssid,
      ssid: network.ssid,
      rssi: network.rssi,
    })),
    devices: collapseDevices(scan.devices ?? []),
    cells: collapseCells(scan.cells ?? []),
  }
}

export function stripPing(ping: ScenePing): ScenePing {
  return {
    ...ping,
    devices: ping.devices.map((device) => ({
      address: device.address,
      addressType: device.addressType,
      name: device.name,
      rssi: device.rssi,
      txPower: device.txPower,
      serviceUuids: device.serviceUuids,
    })),
  }
}

export function trimHistory(history: ScenePing[]): ScenePing[] {
  return history.slice(-HISTORY_LIMIT)
}

function deviation(values: number[]): number {
  if (values.length < 2) return 0
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length
  return Math.sqrt(variance)
}

function still(speed: number | null): boolean {
  return speed == null || speed <= STILL_MPS
}

function contentKind(addressType: string, rssi: number[], present: number, total: number, phoneStill: boolean): ContentKind {
  const spread = deviation(rssi)
  if (addressType === 'public' || (phoneStill && rssi.length >= 2 && spread < 3)) return 'fixed'
  if (addressType === 'random' && (present < total || spread > 6)) return 'carried'
  return 'unknown'
}

function findRoot(parent: Map<string, string>, id: string): string {
  const next = parent.get(id) ?? id
  if (next === id) return id
  const root = findRoot(parent, next)
  parent.set(id, root)
  return root
}

function cellIdentity(cell: ScanCell): string {
  return [cell.radio, cell.mcc, cell.mnc, cell.area, cell.cellId].join(':')
}

function geometry(pings: ScenePing[], indexes: number[]) {
  const fixes = indexes.map((index) => pings[index]).filter((ping) => ping.lat != null && ping.lon != null)
  const lat = fixes.length ? fixes.reduce((sum, ping) => sum + (ping.lat ?? 0), 0) / fixes.length : null
  const lon = fixes.length ? fixes.reduce((sum, ping) => sum + (ping.lon ?? 0), 0) / fixes.length : null
  let travel = 0
  for (let i = 0; i < fixes.length; i += 1) {
    for (let j = i + 1; j < fixes.length; j += 1) {
      travel = Math.max(travel, haversineMeters(fixes[i].lat!, fixes[i].lon!, fixes[j].lat!, fixes[j].lon!))
    }
  }
  let eastSpan = 0
  let northSpan = 0
  if (lat != null && lon != null && fixes.length > 1) {
    const offsets = fixes.map((ping) => eastNorthMeters(lat, lon, ping.lat!, ping.lon!))
    eastSpan = Math.max(...offsets.map((item) => item.east)) - Math.min(...offsets.map((item) => item.east))
    northSpan = Math.max(...offsets.map((item) => item.north)) - Math.min(...offsets.map((item) => item.north))
  }
  return {
    lat,
    lon,
    travel,
    eastSpan,
    northSpan,
    confidence: Math.round(Math.min(1, indexes.length / 4) * 100) / 100,
  }
}

function groupsSharing(pings: ScenePing[], covered: Set<number>, keysOf: (ping: ScenePing) => string[]): number[][] {
  const indexes = pings.map((_, index) => index).filter((index) => !covered.has(index) && keysOf(pings[index]).length > 0)
  const parent = new Map(indexes.map((index) => [String(index), String(index)]))
  const unite = (left: string, right: string) => {
    const a = findRoot(parent, left)
    const b = findRoot(parent, right)
    if (a !== b) parent.set(a, b)
  }
  const owners = new Map<string, number[]>()
  for (const index of indexes) {
    for (const key of keysOf(pings[index])) {
      const list = owners.get(key) ?? []
      list.push(index)
      owners.set(key, list)
    }
  }
  for (const list of owners.values()) {
    for (let index = 1; index < list.length; index += 1) unite(String(list[0]), String(list[index]))
  }
  const groups = new Map<string, number[]>()
  for (const index of indexes) {
    const root = findRoot(parent, String(index))
    const list = groups.get(root) ?? []
    list.push(index)
    groups.set(root, list)
  }
  return [...groups.values()]
}

interface Probe {
  rssi: number
  lat: number | null
  lon: number | null
  at: number
}

function probesFrom(pings: ScenePing[], indexes: number[], read: (ping: ScenePing) => number | null): Probe[] {
  const probes: Probe[] = []
  for (const index of indexes) {
    const ping = pings[index]
    const rssi = read(ping)
    if (rssi == null || !Number.isFinite(rssi)) continue
    probes.push({ rssi, lat: ping.lat, lon: ping.lon, at: Date.parse(ping.observedAt) })
  }
  return probes
}

function probesFor(pings: ScenePing[], indexes: number[], bssid: string | null, memberIds: string[]): Probe[] {
  if (bssid) {
    const series = probesFrom(pings, indexes, (ping) => ping.networks.find((network) => network.bssid === bssid)?.rssi ?? null)
    if (series.length >= 2) return series
  }
  let best: Probe[] = []
  for (const id of memberIds) {
    const series = probesFrom(pings, indexes, (ping) => ping.devices.find((device) => device.address === id)?.rssi ?? null)
    if (series.length > best.length) best = series
  }
  return best
}

function movedMeters(left: Probe, right: Probe): number | null {
  if (left.lat == null || left.lon == null || right.lat == null || right.lon == null) return null
  return haversineMeters(left.lat, left.lon, right.lat, right.lon)
}

function walkSpans(probes: Probe[]): { east: number; north: number } {
  const fixes = probes.filter((probe) => probe.lat != null && probe.lon != null)
  if (fixes.length < 2) return { east: 0, north: 0 }
  const lat = fixes.reduce((sum, probe) => sum + (probe.lat ?? 0), 0) / fixes.length
  const lon = fixes.reduce((sum, probe) => sum + (probe.lon ?? 0), 0) / fixes.length
  const offsets = fixes.map((probe) => eastNorthMeters(lat, lon, probe.lat!, probe.lon!))
  return {
    east: Math.max(...offsets.map((item) => item.east)) - Math.min(...offsets.map((item) => item.east)),
    north: Math.max(...offsets.map((item) => item.north)) - Math.min(...offsets.map((item) => item.north)),
  }
}

function bounced(probes: Probe[]): boolean {
  if (probes.length < 3) return false
  for (let dip = 1; dip < probes.length - 1; dip += 1) {
    if (probes[dip - 1].rssi - probes[dip].rssi < 4) continue
    for (let back = dip + 1; back < probes.length; back += 1) {
      const moved = movedMeters(probes[dip], probes[back])
      const elapsed = probes[back].at - probes[dip].at
      if (moved != null && moved > 15) break
      if (Number.isFinite(elapsed) && elapsed > 20_000) break
      if (probes[back].rssi - probes[dip].rssi >= 4 && probes[dip - 1].rssi - probes[back].rssi <= 3) return true
    }
  }
  const spans = walkSpans(probes)
  const travel = Math.max(spans.east, spans.north)
  const values = probes.map((probe) => probe.rssi)
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length
  return travel <= 4 && deviation(values) >= 4 && mean >= -70
}

function lineFit(points: { x: number; y: number }[]): { slope: number; intercept: number } | null {
  if (points.length < 2) return null
  const count = points.length
  const sumX = points.reduce((sum, point) => sum + point.x, 0)
  const sumY = points.reduce((sum, point) => sum + point.y, 0)
  const sumXY = points.reduce((sum, point) => sum + point.x * point.y, 0)
  const sumXX = points.reduce((sum, point) => sum + point.x * point.x, 0)
  const denom = count * sumXX - sumX * sumX
  if (Math.abs(denom) < 1e-6) return null
  const slope = (count * sumXY - sumX * sumY) / denom
  return { slope, intercept: (sumY - slope * sumX) / count }
}

function dissipated(probes: Probe[]): boolean {
  if (probes.length < 3 || bounced(probes)) return false
  const start = probes.find((probe) => probe.lat != null && probe.lon != null)
  const points = start && start.lat != null && start.lon != null
    ? probes.flatMap((probe) => (
      probe.lat == null || probe.lon == null ? [] : [{ x: haversineMeters(start.lat!, start.lon!, probe.lat, probe.lon), y: probe.rssi }]
    ))
    : probes.map((probe, index) => ({ x: index, y: probe.rssi }))
  if (points.length < 3) return false
  const fit = lineFit(points)
  if (!fit || fit.slope >= -0.15) return false
  if (points[0].y - points[points.length - 1].y < 8) return false
  const residual = deviation(points.map((point) => point.y - (fit.intercept + fit.slope * point.x)))
  return residual <= 3.5
}

function wallFrom(probes: Probe[], id: string): Room['walls'] {
  let best: { index: number; drop: number } | null = null
  for (let index = 1; index < probes.length; index += 1) {
    const drop = probes[index - 1].rssi - probes[index].rssi
    if (drop < 8) continue
    const moved = movedMeters(probes[index - 1], probes[index])
    if (moved == null || moved < 0.5 || moved > 8) continue
    const before = probes.slice(Math.max(0, index - 3), index).map((probe) => probe.rssi)
    const after = probes.slice(index, Math.min(probes.length, index + 3)).map((probe) => probe.rssi)
    if (before.length < 2 || after.length < 2) continue
    if (deviation(before) > 4 || deviation(after) > 4) continue
    if (!best || drop > best.drop) best = { index, drop }
  }
  if (!best) return []
  const left = probes[best.index - 1]
  const right = probes[best.index]
  if (left.lat == null || left.lon == null || right.lat == null || right.lon == null) return []
  const offset = eastNorthMeters(left.lat, left.lon, right.lat, right.lon)
  const travelBearing = (Math.atan2(offset.east, offset.north) * 180) / Math.PI
  return [{
    id: `${id}:wall`,
    lat: (left.lat + right.lat) / 2,
    lon: (left.lon + right.lon) / 2,
    bearingDeg: (travelBearing + 90 + 360) % 360,
    lengthM: 6,
  }]
}

function cloneWalls(walls: Room['walls']): NonNullable<Room['walls']> {
  return (walls ?? []).map((wall) => ({ ...wall }))
}

function copyRoom(room: Room): Room {
  return {
    ...room,
    members: room.members.map((member) => ({ ...member })),
    walls: cloneWalls(room.walls),
  }
}

const GRID_M = 10

function gridId(room: Room): string {
  if (room.lat == null || room.lon == null) return `${room.id}@open`
  const latStep = GRID_M / 110540
  const lonStep = GRID_M / (111320 * Math.max(Math.cos((room.lat * Math.PI) / 180), 0.2))
  const lat = Math.round(room.lat / latStep) * latStep
  const lon = Math.round(room.lon / lonStep) * lonStep
  return `${room.id}@${lat.toFixed(5)},${lon.toFixed(5)}`
}

function applyEnclosure(room: Room, pings: ScenePing[], indexes: number[], keptWalls?: Room['walls']): Room {
  const probes = probesFor(pings, indexes, room.originBssid, room.members.map((member) => member.id))
  const frozen = cloneWalls(keptWalls)
  if (probes.length < 3) return { ...room, enclosure: 'room', walls: frozen }
  const spans = walkSpans(probes)
  const bounce = bounced(probes)
  const fade = dissipated(probes)
  const long = Math.max(spans.east, spans.north)
  const short = Math.min(spans.east, spans.north)
  const hall = long >= 8 && short <= 6 && long >= Math.max(short, 0.5) * 2.5
  const enclosure = fade && !bounce ? 'outside' : hall && !fade ? 'hallway' : 'room'
  let widthM = room.widthM
  let depthM = room.depthM
  if (enclosure === 'outside') {
    widthM = Math.max(spans.east, 4)
    depthM = Math.max(spans.north, 4)
  } else if (enclosure === 'hallway') {
    if (spans.east >= spans.north) {
      widthM = Math.max(spans.east, 8)
      depthM = Math.max(Math.min(spans.north, 6), 2)
    } else {
      widthM = Math.max(Math.min(spans.east, 6), 2)
      depthM = Math.max(spans.north, 8)
    }
  }
  return { ...room, widthM, depthM, enclosure, walls: frozen.length > 0 ? frozen : wallFrom(probes, room.id) }
}

function shellReach(room: Room): number {
  return Math.max(8, Math.hypot(room.widthM, room.depthM) / 2)
}

function centerDistance(prior: Room, next: Room): number | null {
  if (prior.lat == null || prior.lon == null || next.lat == null || next.lon == null) return null
  return haversineMeters(prior.lat, prior.lon, next.lat, next.lon)
}

function centerLeft(prior: Room, next: Room): boolean {
  const distance = centerDistance(prior, next)
  return distance != null && distance > shellReach(prior)
}

function centerInside(prior: Room, next: Room): boolean {
  const distance = centerDistance(prior, next)
  return distance != null && distance <= shellReach(prior)
}

function sameOrigin(prior: Room, next: Room): boolean {
  if (prior.originKind !== next.originKind || !prior.originBssid || !next.originBssid) return false
  return prior.originBssid.toLowerCase() === next.originBssid.toLowerCase()
}

function memberOverlap(prior: Room, next: Room): boolean {
  if (prior.originKind !== 'bluetooth' && next.originKind !== 'bluetooth') return false
  const left = prior.members.map((member) => member.id.toLowerCase())
  const right = new Set(next.members.map((member) => member.id.toLowerCase()))
  if (left.length === 0 || right.size === 0) return false
  const shared = left.filter((id) => right.has(id)).length
  return shared * 2 >= Math.min(left.length, right.size)
}

function holdShell(next: Room, prior: Room): Room {
  return {
    ...next,
    id: prior.id,
    lat: prior.lat,
    lon: prior.lon,
    radiusM: prior.radiusM,
    widthM: prior.widthM,
    depthM: prior.depthM,
    enclosure: prior.enclosure,
    walls: (prior.walls ?? []).map((wall) => ({ ...wall })),
    settled: true,
  }
}

function settleFitted(room: Room, pings: ScenePing[], indexes: number[]): Room {
  const probes = probesFor(pings, indexes, room.originBssid, room.members.map((member) => member.id))
  const located = probes.filter((probe) => probe.lat != null && probe.lon != null).length
  return { ...room, settled: located >= SOLID_LOCATED && room.lat != null && room.lon != null }
}

interface RoomDraft {
  room: Room
  indexes: number[]
}

function holdDrafts(pings: ScenePing[], drafts: RoomDraft[], priorRooms: Room[]): Room[] {
  const settled = priorRooms.filter((room) => room.settled)
  const walled = priorRooms.filter((room) => (room.walls?.length ?? 0) > 0)
  const claimed = new Set<Room>()
  const matches = new Map<RoomDraft, Room>()
  const take = (rooms: Room[], pick: (draft: RoomDraft, room: Room) => boolean) => {
    for (const draft of drafts) {
      if (matches.has(draft)) continue
      const hit = rooms.find((room) => !claimed.has(room) && pick(draft, room))
      if (!hit) continue
      claimed.add(hit)
      matches.set(draft, hit)
    }
  }
  const samePlace = (draft: RoomDraft, room: Room) => room.id === draft.room.id && !centerLeft(room, draft.room)
  const sameSignal = (draft: RoomDraft, room: Room) => sameOrigin(room, draft.room) && !centerLeft(room, draft.room)
  const sameMembers = (draft: RoomDraft, room: Room) => memberOverlap(room, draft.room) && !centerLeft(room, draft.room)
  take(settled, samePlace)
  take(walled, samePlace)
  take(settled, sameSignal)
  take(walled, sameSignal)
  take(settled, sameMembers)
  take(walled, sameMembers)
  take(settled, (draft, room) => centerInside(room, draft.room))
  const kept = walled.filter((room) => !claimed.has(room))
  const keptIds = new Set(kept.map((room) => room.id))
  const consumed = new Set<Room>()
  const placed = drafts.map((draft) => {
    const prior = matches.get(draft)
    if (prior?.settled) return holdShell(draft.room, prior)
    let room = draft.room
    let walls = prior?.walls
    if (!prior && keptIds.has(room.id)) {
      const nextId = gridId(room)
      const collided = kept.find((item) => item.id === nextId)
      if (collided) {
        consumed.add(collided)
        if (collided.settled) return holdShell(draft.room, collided)
        room = { ...room, id: collided.id }
        walls = collided.walls
      } else {
        room = { ...room, id: nextId }
      }
    }
    const fitted = settleFitted(applyEnclosure(room, pings, draft.indexes, walls), pings, draft.indexes)
    if (walls?.length) return { ...fitted, id: prior?.id ?? room.id, walls: cloneWalls(walls) }
    return fitted
  })
  return [...placed, ...kept.filter((room) => !consumed.has(room)).map(copyRoom)]
}

function signalRoom(
  id: string,
  originKind: Room['originKind'],
  originLabel: string,
  originBssid: string | null,
  reach: number,
  pings: ScenePing[],
  indexes: number[],
): RoomDraft {
  const place = geometry(pings, indexes)
  const radius = Math.max(reach, 1)
  return {
    room: {
      id,
      originKind,
      originLabel,
      originBssid,
      lat: place.lat,
      lon: place.lon,
      radiusM: radius + place.travel,
      widthM: Math.max(place.eastSpan, 2 * radius),
      depthM: Math.max(place.northSpan, 2 * radius),
      confidence: place.confidence,
      members: [],
    },
    indexes,
  }
}

function strongestWifi(pings: ScenePing[], indexes: number[]): { bssid: string; label: string; reach: number } | null {
  const stats = new Map<string, { ssid: string; rssi: number[] }>()
  for (const index of indexes) {
    for (const network of pings[index].networks) {
      const stat = stats.get(network.bssid) ?? { ssid: network.ssid, rssi: [] }
      if (network.ssid) stat.ssid = network.ssid
      stat.rssi.push(network.rssi)
      stats.set(network.bssid, stat)
    }
  }
  let best: { bssid: string; label: string; reach: number; mean: number } | null = null
  for (const [bssid, stat] of stats) {
    const mean = stat.rssi.reduce((sum, value) => sum + value, 0) / stat.rssi.length
    if (best && mean <= best.mean) continue
    const rssi = stat.rssi[stat.rssi.length - 1]
    best = { bssid, label: stat.ssid || bssid, reach: distanceFromRssi(rssi, null), mean }
  }
  return best
}

function strongestCell(pings: ScenePing[], indexes: number[]): { key: string; label: string; reach: number } | null {
  let best: { key: string; label: string; reach: number; rssi: number } | null = null
  for (const index of indexes) {
    for (const cell of pings[index].cells) {
      if (best && cell.rssi <= best.rssi) continue
      best = {
        key: cellIdentity(cell),
        label: `${cell.radio.toUpperCase()} ${cell.cellId}`,
        reach: distanceFromRssi(cell.rssi, null),
        rssi: cell.rssi,
      }
    }
  }
  return best
}

function roomsFromSignals(pings: ScenePing[], covered: Set<number>): RoomDraft[] {
  const drafts: RoomDraft[] = []
  const claim = (indexes: number[]) => {
    for (const index of indexes) covered.add(index)
  }
  for (const indexes of groupsSharing(pings, covered, (ping) => ping.networks.map((network) => network.bssid))) {
    const origin = strongestWifi(pings, indexes)
    if (!origin) continue
    drafts.push(signalRoom(`room:wifi:${origin.bssid}`, 'wifi', origin.label, origin.bssid, origin.reach, pings, indexes))
    claim(indexes)
  }
  for (const indexes of groupsSharing(pings, covered, (ping) => ping.cells.map(cellIdentity))) {
    const origin = strongestCell(pings, indexes)
    if (!origin) continue
    drafts.push(signalRoom(`room:cell:${origin.key}`, 'cell', origin.label, null, origin.reach, pings, indexes))
    claim(indexes)
  }
  const gps = pings
    .map((_, index) => index)
    .filter((index) => !covered.has(index) && pings[index].lat != null && pings[index].lon != null)
  if (gps.length > 0) drafts.push(signalRoom('room:gps', 'gps', 'GPS', null, 10, pings, gps))
  return drafts
}

export function inferRooms(pings: ScenePing[], priorRooms: Room[] = []): Room[] {
  const heard = new Map<string, number[]>()
  pings.forEach((ping, index) => {
    for (const device of ping.devices) {
      const list = heard.get(device.address) ?? []
      list.push(index)
      heard.set(device.address, list)
    }
  })
  const core = [...heard.entries()].filter(([, indexes]) => indexes.length >= 1).map(([address]) => address)
  const drafts: RoomDraft[] = []
  const covered = new Set<number>()
  if (core.length > 0) {
  const parent = new Map(core.map((address) => [address, address]))
  const unite = (left: string, right: string) => {
    const a = findRoot(parent, left)
    const b = findRoot(parent, right)
    if (a !== b) parent.set(a, b)
  }
  for (const ping of pings) {
    const present = [...new Set(ping.devices.map((device) => device.address).filter((address) => parent.has(address)))]
    for (let index = 1; index < present.length; index += 1) unite(present[0], present[index])
  }
  const groups = new Map<string, Set<string>>()
  for (const address of core) {
    const root = findRoot(parent, address)
    const set = groups.get(root) ?? new Set<string>()
    set.add(address)
    groups.set(root, set)
  }
  for (const [address, indexes] of heard) {
    if (parent.has(address)) continue
    for (const index of indexes) {
      const partner = pings[index].devices.find((device) => parent.has(device.address))
      if (!partner) continue
      groups.get(findRoot(parent, partner.address))?.add(address)
      break
    }
  }
  for (const members of groups.values()) {
    const addresses = [...members].sort()
    const indexes = pings
      .map((ping, index) => (ping.devices.some((device) => members.has(device.address)) ? index : -1))
      .filter((index) => index >= 0)
    const coreIndexes = indexes.filter((index) => pings[index].devices.some((device) => parent.has(device.address) && members.has(device.address)))
    const used = coreIndexes.length > 0 ? coreIndexes : indexes
    const apStats = new Map<string, { ssid: string; rssi: number[] }>()
    for (const index of used) {
      for (const network of pings[index].networks) {
        const stat = apStats.get(network.bssid) ?? { ssid: network.ssid, rssi: [] }
        if (network.ssid) stat.ssid = network.ssid
        stat.rssi.push(network.rssi)
        apStats.set(network.bssid, stat)
      }
    }
    let originBssid: string | null = null
    let originLabel = 'Bluetooth'
    let originKind: Room['originKind'] = 'bluetooth'
    let bestMean = -Infinity
    for (const [bssid, stat] of apStats) {
      if (stat.rssi.length < Math.ceil(used.length / 2)) continue
      const mean = stat.rssi.reduce((sum, value) => sum + value, 0) / stat.rssi.length
      if (mean < -67 || deviation(stat.rssi) > 6 || mean <= bestMean) continue
      bestMean = mean
      originBssid = bssid
      originLabel = stat.ssid || bssid
      originKind = 'wifi'
    }
    const fixes = used
      .map((index) => pings[index])
      .filter((ping) => ping.lat != null && ping.lon != null)
    const lat = fixes.length ? fixes.reduce((sum, ping) => sum + (ping.lat ?? 0), 0) / fixes.length : null
    const lon = fixes.length ? fixes.reduce((sum, ping) => sum + (ping.lon ?? 0), 0) / fixes.length : null
    let travel = 0
    for (let i = 0; i < fixes.length; i += 1) {
      for (let j = i + 1; j < fixes.length; j += 1) {
        travel = Math.max(travel, haversineMeters(fixes[i].lat!, fixes[i].lon!, fixes[j].lat!, fixes[j].lon!))
      }
    }
    const phoneStill = used.every((index) => still(pings[index].speedMps))
    let reach = 1
    const rssiSpread: number[] = []
    const roomMembers: RoomMember[] = []
    for (const address of addresses) {
      const samples = used.flatMap((index) => pings[index].devices.filter((device) => device.address === address))
      if (samples.length === 0) continue
      const distances = samples.map((device) => distanceFromRssi(device.rssi, device.txPower))
      reach = Math.max(reach, ...distances)
      rssiSpread.push(deviation(samples.map((device) => device.rssi)))
      const latest = samples[samples.length - 1]
      roomMembers.push({
        id: address,
        label: latest.name?.trim() || address,
        kind: contentKind(latest.addressType, samples.map((device) => device.rssi), samples.length, used.length, phoneStill),
        distanceM: distances[distances.length - 1] ?? null,
      })
    }
    let eastSpan = 0
    let northSpan = 0
    if (lat != null && lon != null && fixes.length > 1) {
      const offsets = fixes.map((ping) => eastNorthMeters(lat, lon, ping.lat!, ping.lon!))
      eastSpan = Math.max(...offsets.map((item) => item.east)) - Math.min(...offsets.map((item) => item.east))
      northSpan = Math.max(...offsets.map((item) => item.north)) - Math.min(...offsets.map((item) => item.north))
    }
    const spread = rssiSpread.length ? rssiSpread.reduce((sum, value) => sum + value, 0) / rssiSpread.length : 0
    const confidence = Math.round(Math.min(1, used.length / 4) * (1 - Math.min(1, spread / 12)) * 100) / 100
    drafts.push({
      room: {
        id: `room:${addresses.join('+')}`,
        originKind,
        originLabel,
        originBssid,
        lat,
        lon,
        radiusM: reach + travel,
        widthM: Math.max(eastSpan, 2 * reach),
        depthM: Math.max(northSpan, 2 * reach),
        confidence,
        members: roomMembers,
      },
      indexes: used,
    })
    for (const index of used) covered.add(index)
  }
  }
  drafts.push(...roomsFromSignals(pings, covered))
  return holdDrafts(pings, drafts, priorRooms).sort((a, b) => a.id.localeCompare(b.id))
}

interface Sample {
  time: number
  distance: number
  phoneLat: number | null
  phoneLon: number | null
  phoneSpeed: number | null
  broadcastLat: number | null
  broadcastLon: number | null
  label: string
}

interface Span {
  id: string
  label: string
  samples: Sample[]
}

function groupSpans(samples: Sample[], id: string): Span[] {
  const sorted = [...samples].sort((a, b) => a.time - b.time)
  const groups: Sample[][] = []
  for (const sample of sorted) {
    const current = groups[groups.length - 1]
    if (!current || sample.time - current[current.length - 1].time > GAP_MS) groups.push([sample])
    else current.push(sample)
  }
  return groups.map((group) => ({
    id,
    label: group.find((sample) => sample.label)?.label || id,
    samples: group,
  }))
}

function netChange(values: number[]): number {
  return values[values.length - 1] - values[0]
}

function trendsAgree(left: number[], right: number[]): boolean {
  if (left.length < 2 || right.length < 2) return false
  const leftChange = netChange(left)
  const rightChange = netChange(right)
  if (Math.abs(leftChange) < 0.4 || Math.abs(rightChange) < 0.4) return false
  if (Math.sign(leftChange) !== Math.sign(rightChange)) return false
  return Math.abs(leftChange - rightChange) / Math.max(Math.abs(leftChange), Math.abs(rightChange)) < 0.65
}

function groundSpeed(samples: Sample[]): number | null {
  const located = samples.filter((sample) => sample.broadcastLat != null && sample.broadcastLon != null)
  if (located.length < 2) return null
  let meters = 0
  let seconds = 0
  for (let index = 1; index < located.length; index += 1) {
    const dt = (located[index].time - located[index - 1].time) / 1000
    if (dt <= 0) continue
    meters += haversineMeters(located[index - 1].broadcastLat!, located[index - 1].broadcastLon!, located[index].broadcastLat!, located[index].broadcastLon!)
    seconds += dt
  }
  if (seconds <= 0) return null
  return meters / seconds
}

function radialSpeed(samples: Sample[]): number | null {
  let unexplained = 0
  let seconds = 0
  for (let index = 1; index < samples.length; index += 1) {
    const dt = (samples[index].time - samples[index - 1].time) / 1000
    if (dt <= 0) continue
    const change = Math.abs(samples[index].distance - samples[index - 1].distance)
    let phoneMove = 0
    const previous = samples[index - 1]
    const current = samples[index]
    if (previous.phoneLat != null && previous.phoneLon != null && current.phoneLat != null && current.phoneLon != null) {
      phoneMove = haversineMeters(previous.phoneLat, previous.phoneLon, current.phoneLat, current.phoneLon)
    }
    unexplained += Math.max(0, change - phoneMove)
    seconds += dt
  }
  if (seconds <= 0) return null
  return unexplained / seconds
}

function monotonic(distances: number[]): 'approaching' | 'receding' | null {
  if (distances.length < 3) return null
  let down = true
  let up = true
  for (let index = 1; index < distances.length; index += 1) {
    const delta = distances[index] - distances[index - 1]
    if (delta > -0.3) down = false
    if (delta < 0.3) up = false
  }
  if (down) return 'approaching'
  if (up) return 'receding'
  return null
}

function classify(capabilities: Capability[], speed: number | null): { kind: MotionKind; speedKind: SpeedKind } | null {
  if (capabilities.length < 1 || speed == null || speed <= 0.3) return null
  return {
    kind: speed > RUN_LIMIT_MPS ? 'vehicle' : 'person or vehicle',
    speedKind: 'ground',
  }
}

function roomFor(rooms: Room[], address: string): string | null {
  return rooms.find((room) => (
    room.originBssid === address
    || room.id === `room:wifi:${address}`
    || room.id === `room:cell:${address}`
    || room.members.some((member) => member.id === address)
  ))?.id ?? null
}

function sourceTrack(span: Span, capability: Capability, rooms: Room[]): MotionTrack | null {
  const ground = groundSpeed(span.samples)
  const radial = radialSpeed(span.samples)
  const speed = ground ?? radial
  const speedKind: SpeedKind | null = ground != null ? 'ground' : radial != null ? 'radial_lower_bound' : null
  const labeled = classify([capability], speed)
  if (!labeled || speed == null || speedKind == null) return null
  return {
    id: `${capability}:${span.id}@${span.samples[0].time}`,
    label: span.label,
    roomId: roomFor(rooms, span.id),
    kind: speedKind === 'radial_lower_bound' && labeled.kind === 'vehicle' ? 'vehicle' : labeled.kind,
    capabilities: [capability],
    speedMps: speed,
    speedKind,
    distanceM: span.samples[span.samples.length - 1]?.distance ?? null,
  }
}

export function inferMotion(pings: ScenePing[], rooms: Room[]): MotionTrack[] {
  const ble = new Map<string, Sample[]>()
  const wifi = new Map<string, Sample[]>()
  const cells = new Map<string, Sample[]>()
  pings.forEach((ping) => {
    const time = Date.parse(ping.observedAt)
    if (Number.isNaN(time)) return
    for (const device of ping.devices) {
      const list = ble.get(device.address) ?? []
      list.push({
        time,
        distance: distanceFromRssi(device.rssi, device.txPower),
        phoneLat: ping.lat,
        phoneLon: ping.lon,
        phoneSpeed: ping.speedMps,
        broadcastLat: device.broadcastLat ?? null,
        broadcastLon: device.broadcastLon ?? null,
        label: device.name?.trim() || device.address,
      })
      ble.set(device.address, list)
    }
    for (const network of ping.networks) {
      const list = wifi.get(network.bssid) ?? []
      list.push({
        time,
        distance: distanceFromRssi(network.rssi, null),
        phoneLat: ping.lat,
        phoneLon: ping.lon,
        phoneSpeed: ping.speedMps,
        broadcastLat: null,
        broadcastLon: null,
        label: network.ssid || network.bssid,
      })
      wifi.set(network.bssid, list)
    }
    for (const cell of ping.cells) {
      const id = cellIdentity(cell)
      const list = cells.get(id) ?? []
      list.push({
        time,
        distance: distanceFromRssi(cell.rssi, null),
        phoneLat: ping.lat,
        phoneLon: ping.lon,
        phoneSpeed: ping.speedMps,
        broadcastLat: null,
        broadcastLon: null,
        label: `${cell.radio.toUpperCase()} ${cell.cellId}`,
      })
      cells.set(id, list)
    }
  })
  const bleSpans = [...ble.entries()].flatMap(([id, samples]) => groupSpans(samples, id))
  const wifiSpans = [...wifi.entries()].flatMap(([id, samples]) => groupSpans(samples, id))
  const cellSpans = [...cells.entries()].flatMap(([id, samples]) => groupSpans(samples, id))
  const usedBle = new Set<Span>()
  const usedWifi = new Set<Span>()
  const tracks: MotionTrack[] = []
  for (const radio of bleSpans) {
    let match: { wifi: Span; left: number[]; right: number[] } | null = null
    for (const access of wifiSpans) {
      const byTime = new Map(access.samples.map((sample) => [sample.time, sample.distance]))
      const left: number[] = []
      const right: number[] = []
      for (const sample of radio.samples) {
        const other = byTime.get(sample.time)
        if (other == null) continue
        left.push(sample.distance)
        right.push(other)
      }
      if (!trendsAgree(left, right)) continue
      match = { wifi: access, left, right }
      break
    }
    if (match) {
      usedBle.add(radio)
      const capabilities: Capability[] = ['wifi', 'bluetooth']
      if (radio.samples.some((sample) => sample.broadcastLat != null && sample.broadcastLon != null)) capabilities.push('gps')
      const ground = groundSpeed(radio.samples)
      const radial = radialSpeed(radio.samples)
      const speed = ground ?? radial
      const speedKind: SpeedKind | null = ground != null ? 'ground' : radial != null ? 'radial_lower_bound' : null
      const labeled = classify(capabilities, speed)
      if (!labeled || speed == null || speedKind == null) continue
      const resolvedKind = speedKind === 'radial_lower_bound' && labeled.kind === 'vehicle'
        ? 'vehicle'
        : labeled.kind
      usedWifi.add(match.wifi)
      tracks.push({
        id: `track:${match.wifi.id}+${radio.id}@${radio.samples[0].time}`,
        label: radio.label || match.wifi.label,
        roomId: roomFor(rooms, radio.id),
        kind: resolvedKind,
        capabilities,
        speedMps: speed,
        speedKind,
        distanceM: radio.samples[radio.samples.length - 1]?.distance ?? null,
      })
      continue
    }
  }
  for (const radio of bleSpans) {
    if (usedBle.has(radio)) continue
    const labeled = sourceTrack(radio, 'bluetooth', rooms)
    if (labeled) {
      tracks.push(labeled)
      continue
    }
    if (!radio.samples.every((sample) => still(sample.phoneSpeed))) continue
    const direction = monotonic(radio.samples.map((sample) => sample.distance))
    if (!direction) continue
    tracks.push({
      id: `ble:${radio.id}@${radio.samples[0].time}`,
      label: radio.label,
      roomId: roomFor(rooms, radio.id),
      kind: direction,
      capabilities: ['bluetooth'],
      speedMps: radialSpeed(radio.samples),
      speedKind: 'radial_lower_bound',
      distanceM: radio.samples[radio.samples.length - 1]?.distance ?? null,
    })
  }
  for (const access of wifiSpans) {
    if (usedWifi.has(access)) continue
    const labeled = sourceTrack(access, 'wifi', rooms)
    if (labeled) tracks.push(labeled)
  }
  for (const tower of cellSpans) {
    const labeled = sourceTrack(tower, 'cell', rooms)
    if (labeled) tracks.push(labeled)
  }
  for (const room of rooms) {
    const fixed = room.members.filter((member) => member.kind === 'fixed')
    if (fixed.length < 3) continue
    const jumpy = fixed.filter((member) => {
      const rssi = pings.flatMap((ping) => ping.devices.filter((device) => device.address === member.id).map((device) => device.rssi))
      return deviation(rssi) >= 8
    })
    if (jumpy.length < 3) continue
    if (jumpy.some((member) => tracks.some((track) => track.kind === 'approaching' || track.kind === 'receding') && tracks.some((track) => track.id.includes(member.id)))) continue
    tracks.push({
      id: `shadow:${room.id}`,
      label: 'Body shadow',
      roomId: room.id,
      kind: 'body shadow',
      capabilities: [],
      speedMps: null,
      speedKind: null,
      distanceM: null,
    })
  }
  const latest = [...pings].reverse().find((ping) => {
    if (ping.speedMps == null) return false
    return ping.wifiOn || ping.bluetoothOn || ping.cellOn || (ping.lat != null && ping.lon != null)
  })
  if (latest?.speedMps != null) {
    const capabilities: Capability[] = []
    if (latest.wifiOn) capabilities.push('wifi')
    if (latest.bluetoothOn) capabilities.push('bluetooth')
    if (latest.cellOn) capabilities.push('cell')
    if (latest.lat != null && latest.lon != null) capabilities.push('gps')
    const labeled = classify(capabilities, latest.speedMps)
    if (labeled) {
      tracks.push({
        id: 'phone',
        label: 'This device',
        roomId: null,
        kind: latest.speedMps > RUN_LIMIT_MPS ? 'vehicle' : 'person or vehicle',
        capabilities,
        speedMps: latest.speedMps,
        speedKind: 'ground',
        distanceM: null,
      })
    }
  }
  return tracks
}

export function inferScene(pings: ScenePing[], priorRooms: Room[] = []): { rooms: Room[]; movers: MotionTrack[] } {
  const rooms = inferRooms(pings, priorRooms)
  return { rooms, movers: inferMotion(pings, rooms) }
}
