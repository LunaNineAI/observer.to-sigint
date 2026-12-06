import { haversineMeters } from './geo.js'
import { eastNorthMeters, gpsGround, plottedHeight, STORY_M } from './height.js'
import { distanceFromRssi } from './pathloss.js'
import { floorCenterM, signalFloor } from './signalFloor.js'
import { bearingDeg, dwellRssi, heldRssi, rssiMonotone, trailingDwell } from './stationary.js'
import { adoptFix, classifyLeg, nextGround, STILL_MPS, type TravelKind, type TravelSample } from './travel.js'
import type { EnclosureKind, ScenePing, SecurityLabel, SignalWall } from './types.js'

export interface VolumeOrigin {
  lat: number
  lon: number
}

export interface VolumeRadio {
  id: string
  label: string
  rssi: number
  security: SecurityLabel
  lat: number | null
  lon: number | null
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
  color?: string
  kind?: 'wifi' | 'bluetooth' | 'cell'
  bssids?: string[]
  addresses?: string[]
}

export type VolumeRole = 'object' | 'person'

export interface VolumeMarkInput {
  id: string
  label: string
  role: VolumeRole
  distanceM: number | null
}

export interface VolumeRoomInput {
  id: string
  label: string
  lat: number | null
  lon: number | null
  widthM: number
  depthM: number
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  rssi?: number | null
  marks?: VolumeMarkInput[]
  enclosure?: EnclosureKind
  walls?: SignalWall[]
  originBssid?: string | null
}

export interface VolumeShell {
  lat: number
  lon: number
  widthM: number
  depthM: number
  bearingDeg: number
}

export interface VolumePoint {
  x: number
  y: number
  z: number
}

export interface VolumeSphere extends VolumePoint {
  id: string
  label: string
  rssi: number
  security: SecurityLabel
  radiusM: number
  floor: number | null
  color: string
  kind: 'wifi' | 'bluetooth' | 'cell'
}

export interface VolumeMark extends VolumePoint {
  id: string
  label: string
  role: VolumeRole
}

export interface VolumeWall {
  id: string
  x1: number
  y1: number
  z1: number
  x2: number
  y2: number
  z2: number
}

export interface VolumeRoom extends VolumePoint {
  id: string
  label: string
  widthM: number
  depthM: number
  heightM: number
  bearingDeg: number
  floor: number | null
  enclosure: EnclosureKind
  marks: VolumeMark[]
  walls: VolumeWall[]
}

export interface VolumePlate extends VolumePoint {
  floor: number
  widthM: number
  depthM: number
  heightM: number
  bearingDeg: number
}

export interface VolumeEdge {
  id: string
  points: [VolumePoint, VolumePoint]
}

export interface VolumeSegment {
  kind: TravelKind
  points: VolumePoint[]
}

export interface VolumeLayout {
  origin: VolumeOrigin | null
  spheres: VolumeSphere[]
  rooms: VolumeRoom[]
  plates: VolumePlate[]
  edges: VolumeEdge[]
  path: VolumeSegment[]
  phone: VolumePoint | null
  storyM: number
}

export interface RadioFixPoint {
  lat: number
  lon: number
  radiusM: number
}

interface HeightSample {
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
}

export function beyondLocalFrame(
  point: { x: number; z: number },
  phone: { x: number; z: number } | null,
  localM: number,
): boolean {
  if (!Number.isFinite(localM) || localM <= 0) return false
  const originX = phone?.x ?? 0
  const originZ = phone?.z ?? 0
  return Math.hypot(point.x - originX, point.z - originZ) > localM
}

const DEFAULT_COLOR = '#3d8bfd'
export const NEAR_AP_M = 8
const SEAT_M = 1.5

function signalRssi(radio: VolumeRadio, samples: ScenePing[]): number {
  if (samples.length === 0 || !radio.bssids?.length) return radio.rssi
  const latest = samples[samples.length - 1]
  if (latest?.speedMps != null && latest.speedMps > STILL_MPS) return radio.rssi
  return heldRssi(radio.rssi, dwellRssi(samples, radio.bssids))
}

export function radioPoint(input: {
  kind: 'wifi' | 'bluetooth'
  addresses: string[]
  anchor: { bssid: string; lat: number; lon: number } | null
  fixes: Record<string, RadioFixPoint>
  spots: { lat: number | null; lon: number | null; rssi: number }[]
}): { lat: number; lon: number } | null {
  if (input.kind === 'wifi' && input.anchor && input.addresses.some((address) => same(address, input.anchor?.bssid ?? ''))) {
    if (finitePair(input.anchor.lat, input.anchor.lon)) return { lat: input.anchor.lat, lon: input.anchor.lon }
  }
  const prefix = input.kind === 'wifi' ? 'wifi' : 'bluetooth'
  let best: RadioFixPoint | null = null
  for (const address of input.addresses) {
    const fix = input.fixes[`${prefix}:${address.trim().toLowerCase()}`]
    if (!fix || !finitePair(fix.lat, fix.lon)) continue
    if (!best || fix.radiusM < best.radiusM) best = fix
  }
  if (best) return { lat: best.lat, lon: best.lon }
  const located = input.spots
    .filter((spot) => finitePair(spot.lat, spot.lon))
    .sort((left, right) => right.rssi - left.rssi)
  const top = located[0]
  if (!top || top.lat == null || top.lon == null) return null
  return { lat: top.lat, lon: top.lon }
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function finitePair(lat: number | null | undefined, lon: number | null | undefined): boolean {
  return finite(lat) != null && finite(lon) != null
}

function same(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase()
}

function originOf(
  phone: { lat: number | null; lon: number | null } | null,
  radios: { lat: number; lon: number }[],
): VolumeOrigin | null {
  if (finitePair(phone?.lat, phone?.lon) && phone?.lat != null && phone.lon != null) return { lat: phone.lat, lon: phone.lon }
  if (radios.length === 0) return null
  const lat = radios.reduce((sum, radio) => sum + radio.lat, 0) / radios.length
  const lon = radios.reduce((sum, radio) => sum + radio.lon, 0) / radios.length
  return { lat, lon }
}

function displayMeters(sample: HeightSample, ground: number | null): number {
  const plotted = plottedHeight(
    {
      altitudeM: finite(sample.altitudeM),
      verticalAccuracyM: finite(sample.verticalAccuracyM),
      relativeM: finite(sample.relativeM),
    },
    ground,
  )
  if (!plotted || plotted.uncertain) return 0
  return plotted.meters
}

function place(origin: VolumeOrigin, lat: number, lon: number, y: number): VolumePoint {
  const { east, north } = eastNorthMeters(origin.lat, origin.lon, lat, lon)
  return { x: east, y, z: -north }
}

function sampleOf(fix: TravelSample): TravelSample {
  return {
    observedAt: fix.observedAt,
    lat: finite(fix.lat),
    lon: finite(fix.lon),
    altitudeM: finite(fix.altitudeM),
    verticalAccuracyM: finite(fix.verticalAccuracyM),
    relativeM: finite(fix.relativeM),
    speedMps: finite(fix.speedMps),
  }
}

function heightOf(sample: HeightSample) {
  return {
    altitudeM: finite(sample.altitudeM),
    verticalAccuracyM: finite(sample.verticalAccuracyM),
    relativeM: finite(sample.relativeM),
  }
}

export function layoutVolume(input: {
  phone: (HeightSample & { lat: number | null; lon: number | null }) | null
  radios: VolumeRadio[]
  rooms: VolumeRoomInput[]
  track: TravelSample[]
  siteFloor?: number | null
  storyM?: number
  shell?: VolumeShell | null
  samples?: ScenePing[]
}): VolumeLayout {
  const storyM = input.storyM ?? STORY_M
  const siteFloor = input.siteFloor ?? null
  const located = input.radios.flatMap((radio) => (
    finitePair(radio.lat, radio.lon) && radio.lat != null && radio.lon != null ? [{ ...radio, lat: radio.lat, lon: radio.lon }] : []
  ))
  const origin = originOf(input.phone, located)
  if (!origin) {
    return { origin: null, spheres: [], rooms: [], plates: [], edges: [], path: [], phone: null, storyM }
  }
  const track = input.track.map(sampleOf)
  const ground = gpsGround([
    { altitudeM: finite(input.phone?.altitudeM) },
    ...input.radios.map((radio) => ({ altitudeM: finite(radio.altitudeM) })),
    ...track.map((sample) => ({ altitudeM: sample.altitudeM })),
  ])
  const samples = input.samples ?? []
  const phoneMeters = input.phone ? displayMeters(input.phone, ground) : 0
  const phoneY = siteFloor == null ? phoneMeters : floorCenterM(siteFloor, storyM)
  const phone = finitePair(input.phone?.lat, input.phone?.lon) && input.phone?.lat != null && input.phone.lon != null
    ? place(origin, input.phone.lat, input.phone.lon, phoneY)
    : null
  const device = finitePair(input.phone?.lat, input.phone?.lon) && input.phone?.lat != null && input.phone.lon != null
    ? { lat: input.phone.lat, lon: input.phone.lon }
    : null
  const unlocated = input.radios.filter((radio) => !finitePair(radio.lat, radio.lon))
  const drawn: VolumeRadio[] = []
  const spheres: VolumeSphere[] = located.map((radio) => {
    drawn.push(radio)
    const rssi = signalRssi(radio, samples)
    const horizontalM = device ? haversineMeters(device.lat, device.lon, radio.lat, radio.lon) : Number.POSITIVE_INFINITY
    const level = siteFloor == null
      ? null
      : signalFloor({
        siteFloor,
        phone: heightOf(input.phone ?? radio),
        radio: heightOf(radio),
        horizontalM,
        rssi,
        ground,
        storyM,
      }).floor
    const point = place(origin, radio.lat, radio.lon, level == null ? displayMeters(radio, ground) : floorCenterM(level, storyM))
    return sphereFrom(radio, point, level, rssi)
  })
  if (device && phone) {
    for (const radio of unlocated) {
      const rssi = signalRssi(radio, samples)
      const radiusM = distanceFromRssi(rssi, null)
      const id = [...(radio.bssids ?? [])].map((item) => item.trim().toLowerCase()).sort()[0] ?? radio.id
      const radians = (bearingDeg(id) * Math.PI) / 180
      const { east, north } = eastNorthMeters(origin.lat, origin.lon, device.lat, device.lon)
      const point = {
        x: east + Math.sin(radians) * radiusM,
        y: siteFloor == null ? 0 : floorCenterM(siteFloor, storyM),
        z: -(north + Math.cos(radians) * radiusM),
      }
      drawn.push(radio)
      spheres.push(sphereFrom(radio, point, siteFloor, rssi))
    }
  }
  seatStillBluetooth(spheres, drawn, input.rooms, samples)
  const rooms = layoutRooms({
    origin,
    rooms: input.rooms,
    siteFloor,
    storyM,
    phone: input.phone,
    device,
    ground,
    bearingDeg: siteFloor != null ? input.shell?.bearingDeg ?? 0 : 0,
  })
  const plates = siteFloor == null ? [] : platesFor(origin, siteFloor, storyM, spheres, phone, rooms, input.shell ?? null)
  const edges: VolumeEdge[] = phone
    ? spheres.map((sphere) => ({ id: sphere.id, points: [phone, { x: sphere.x, y: sphere.y, z: sphere.z }] }))
    : []
  const path: VolumeSegment[] = []
  let previous: TravelSample | null = null
  let previousPoint: VolumePoint | null = null
  let current: VolumeSegment | null = null
  let runningGround: number | null = null
  for (const sample of track) {
    if (sample.lat == null || sample.lon == null) continue
    if (!adoptFix(previous, sample)) continue
    const point = place(origin, sample.lat, sample.lon, displayMeters(sample, ground))
    if (previous && previousPoint) {
      const leg = classifyLeg(previous, sample, runningGround)
      if (leg.kind == null) {
        current = null
      } else if (current && current.kind === leg.kind) {
        current.points.push(point)
      } else {
        current = { kind: leg.kind, points: [previousPoint, point] }
        path.push(current)
      }
    }
    runningGround = nextGround(runningGround, sample.altitudeM)
    previous = sample
    previousPoint = point
  }
  return { origin, spheres, rooms, plates, edges, path, phone, storyM }
}

function ownsAddress(radio: VolumeRadio, address: string): boolean {
  if (radio.addresses?.some((item) => same(item, address))) return true
  if (radio.bssids?.some((item) => same(item, address))) return true
  const id = radio.id.trim().toLowerCase()
  const key = address.trim().toLowerCase()
  return id === key || id === `bluetooth:${key}` || id === `wifi:${key}`
}

function deviceRssi(samples: ScenePing[], address: string): number[] {
  const dwell = trailingDwell(samples)
  const dwellHas = dwell.some((ping) => ping.devices.some((device) => same(device.address, address)))
  const values: number[] = []
  for (const ping of dwellHas ? dwell : samples) {
    let best: number | null = null
    for (const device of ping.devices) {
      if (!same(device.address, address)) continue
      if (best == null || device.rssi > best) best = device.rssi
    }
    if (best != null) values.push(best)
  }
  return values
}

function broadcastFixed(samples: ScenePing[], address: string): boolean {
  return samples.some((ping) => ping.devices.some((device) => (
    same(device.address, address)
    && device.broadcastLat != null
    && device.broadcastLon != null
    && Number.isFinite(device.broadcastLat)
    && Number.isFinite(device.broadcastLon)
  )))
}

function seatStillBluetooth(
  spheres: VolumeSphere[],
  radios: VolumeRadio[],
  rooms: VolumeRoomInput[],
  samples: ScenePing[],
) {
  for (const room of rooms) {
    const origin = room.originBssid?.trim().toLowerCase()
    if (!origin) continue
    const apIndex = radios.findIndex((radio) => radio.kind !== 'bluetooth' && radio.kind !== 'cell' && ownsAddress(radio, origin))
    const ap = spheres[apIndex]
    if (!ap) continue
    const groups = new Map<VolumeSphere, string[]>()
    for (const mark of room.marks ?? []) {
      const index = radios.findIndex((radio, radioIndex) => spheres[radioIndex]?.kind === 'bluetooth' && ownsAddress(radio, mark.id))
      const sphere = spheres[index]
      if (!sphere) continue
      const list = groups.get(sphere) ?? []
      list.push(mark.id)
      groups.set(sphere, list)
    }
    for (const [sphere, addresses] of groups) {
      if (addresses.some((address) => broadcastFixed(samples, address) || rssiMonotone(deviceRssi(samples, address)))) continue
      const address = [...addresses].sort()[0]
      const radians = (bearingDeg(address) * Math.PI) / 180
      sphere.x = ap.x + Math.sin(radians) * SEAT_M
      sphere.z = ap.z - Math.cos(radians) * SEAT_M
      sphere.y = ap.y
      sphere.floor = ap.floor
    }
  }
}

function sphereFrom(radio: VolumeRadio, point: VolumePoint, floor: number | null, radiusRssi = radio.rssi): VolumeSphere {
  return {
    ...point,
    id: radio.id,
    label: radio.label,
    rssi: radio.rssi,
    security: radio.security,
    radiusM: distanceFromRssi(radiusRssi, null),
    floor,
    color: radio.color ?? DEFAULT_COLOR,
    kind: radio.kind ?? 'wifi',
  }
}

function layoutRooms(input: {
  origin: VolumeOrigin
  rooms: VolumeRoomInput[]
  siteFloor: number | null
  storyM: number
  phone: HeightSample | null
  device: { lat: number; lon: number } | null
  ground: number | null
  bearingDeg: number
}): VolumeRoom[] {
  const placed: VolumeRoom[] = []
  for (const room of input.rooms) {
    if (!finitePair(room.lat, room.lon) || room.lat == null || room.lon == null) continue
    const size = orientRoom(room.widthM, room.depthM, input.bearingDeg)
    const level = input.siteFloor == null
      ? null
      : signalFloor({
        siteFloor: input.siteFloor,
        phone: heightOf(input.phone ?? { altitudeM: null, verticalAccuracyM: null, relativeM: null }),
        radio: heightOf({
          altitudeM: room.altitudeM ?? null,
          verticalAccuracyM: room.verticalAccuracyM ?? null,
          relativeM: room.relativeM ?? null,
        }),
        horizontalM: input.device ? haversineMeters(input.device.lat, input.device.lon, room.lat, room.lon) : Number.POSITIVE_INFINITY,
        rssi: finite(room.rssi) ?? -50,
        ground: input.ground,
        storyM: input.storyM,
      }).floor
    const enclosure = room.enclosure ?? 'room'
    const floorY = level == null ? 0 : floorCenterM(level, input.storyM) - input.storyM / 2
    const point = place(
      input.origin,
      room.lat,
      room.lon,
      enclosure === 'outside' ? floorY + 0.1 : level == null ? STORY_M / 2 : floorCenterM(level, input.storyM),
    )
    const box: VolumeRoom = {
      ...point,
      id: room.id,
      label: room.label,
      widthM: size.widthM,
      depthM: size.depthM,
      heightM: enclosure === 'outside' ? 0.2 : level == null ? STORY_M : input.storyM,
      bearingDeg: size.bearingDeg,
      floor: level,
      enclosure,
      marks: [],
      walls: [],
    }
    const marks = (room.marks ?? []).filter((mark) => (
      mark.distanceM != null && Number.isFinite(mark.distanceM) && mark.distanceM <= NEAR_AP_M
    ))
    box.marks = marks.map((mark) => ({
      ...markPoint(box, mark.id, mark.distanceM ?? 0),
      id: mark.id,
      label: mark.label,
      role: mark.role,
    }))
    placed.push(box)
  }
  return placed
}

function orientRoom(widthM: number, depthM: number, bearingDeg: number): { widthM: number; depthM: number; bearingDeg: number } {
  const width = Math.max(widthM, 1)
  const depth = Math.max(depthM, 1)
  if (!bearingDeg) return { widthM: width, depthM: depth, bearingDeg: 0 }
  if (width >= depth) return { widthM: width, depthM: depth, bearingDeg }
  return { widthM: depth, depthM: width, bearingDeg }
}

function markPoint(room: VolumeRoom, markId: string, distanceM: number): VolumePoint {
  const radians = (bearingDeg(markId) * Math.PI) / 180
  const reach = Math.max(0, distanceM)
  const localX = Math.sin(radians) * reach
  const localZ = -Math.cos(radians) * reach
  const theta = ((90 - room.bearingDeg) * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  return {
    x: room.x + localX * cos + localZ * sin,
    y: room.y,
    z: room.z - localX * sin + localZ * cos,
  }
}

function platesFor(
  origin: VolumeOrigin,
  siteFloor: number,
  storyM: number,
  spheres: VolumeSphere[],
  phone: VolumePoint | null,
  rooms: VolumeRoom[],
  shell: VolumeShell | null,
): VolumePlate[] {
  const floors = new Set<number>([siteFloor])
  for (const sphere of spheres) {
    if (sphere.floor != null) floors.add(sphere.floor)
  }
  for (const room of rooms) {
    if (room.floor != null) floors.add(room.floor)
  }
  const shellPoint = shell ? place(origin, shell.lat, shell.lon, 0) : null
  const spread = plateSpread(spheres, phone, rooms)
  return [...floors].sort((left, right) => left - right).map((floor) => ({
    x: shellPoint?.x ?? spread.x,
    y: floorCenterM(floor, storyM),
    z: shellPoint?.z ?? spread.z,
    floor,
    widthM: shell ? Math.max(shell.widthM, 2) : spread.widthM,
    depthM: shell ? Math.max(shell.depthM, 2) : spread.depthM,
    heightM: storyM,
    bearingDeg: shell?.bearingDeg ?? 0,
  }))
}

const POSE_HOLD_M = 0.5

function pointHolds(previous: VolumePoint | null, next: VolumePoint | null): boolean {
  if (previous == null || next == null) return previous === next
  return Math.abs(previous.x - next.x) <= POSE_HOLD_M
    && Math.abs(previous.y - next.y) <= POSE_HOLD_M
    && Math.abs(previous.z - next.z) <= POSE_HOLD_M
}

/** True when the drawn phone, spheres, and room marks stayed within half a meter. */
export function volumePoseHolds(previous: VolumeLayout, next: VolumeLayout): boolean {
  if (!pointHolds(previous.phone, next.phone)) return false
  if (previous.spheres.length !== next.spheres.length) return false
  for (let index = 0; index < previous.spheres.length; index += 1) {
    const before = previous.spheres[index]
    const after = next.spheres[index]
    if (!before || !after || before.id !== after.id) return false
    if (!pointHolds(before, after)) return false
    if (Math.abs(before.radiusM - after.radiusM) > POSE_HOLD_M) return false
  }
  if (previous.rooms.length !== next.rooms.length) return false
  for (let index = 0; index < previous.rooms.length; index += 1) {
    const before = previous.rooms[index]
    const after = next.rooms[index]
    if (!before || !after || before.id !== after.id || before.marks.length !== after.marks.length) return false
    for (let markIndex = 0; markIndex < before.marks.length; markIndex += 1) {
      const beforeMark = before.marks[markIndex]
      const afterMark = after.marks[markIndex]
      if (!beforeMark || !afterMark || beforeMark.id !== afterMark.id || !pointHolds(beforeMark, afterMark)) return false
    }
  }
  return true
}

function plateSpread(spheres: VolumeSphere[], phone: VolumePoint | null, rooms: VolumeRoom[]): { x: number; z: number; widthM: number; depthM: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  const take = (x: number, z: number) => {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  for (const sphere of spheres) take(sphere.x, sphere.z)
  for (const room of rooms) take(room.x, room.z)
  if (phone) take(phone.x, phone.z)
  const widthM = Math.max(12, ...(Number.isFinite(minX) ? [maxX - minX + 8] : []), ...rooms.map((room) => room.widthM))
  const depthM = Math.max(12, ...(Number.isFinite(minZ) ? [maxZ - minZ + 8] : []), ...rooms.map((room) => room.depthM))
  const count = spheres.length + (phone ? 1 : 0)
  const x = count > 0 && Number.isFinite(minX) ? (minX + maxX) / 2 : 0
  const z = count > 0 && Number.isFinite(minZ) ? (minZ + maxZ) / 2 : 0
  return { x, z, widthM, depthM }
}

/** Walk, still, people, and objects need this many sensors before In range draws them. */
export const MIN_LOCATING_SENSORS = 3

/** A channel-state node silent this long is no longer connected. */
export const LOCATING_SENSOR_FRESH_MS = 8_000

export function locatingSensorCount(input: {
  localSampler: boolean
  nodes: readonly { nodeId: number; heardAt: number }[]
  now: number
  freshMs?: number
}): number {
  if (!Number.isFinite(input.now)) return input.localSampler ? 1 : 0
  const freshMs = input.freshMs ?? LOCATING_SENSOR_FRESH_MS
  const live = new Set<number>()
  for (const node of input.nodes) {
    if (!Number.isInteger(node.nodeId) || node.nodeId < 0 || node.nodeId > 255) continue
    if (!Number.isFinite(node.heardAt) || input.now - node.heardAt >= freshMs) continue
    live.add(node.nodeId)
  }
  return (input.localSampler ? 1 : 0) + live.size
}

/** Drop walk paths, still paths, people, and objects when fewer than three sensors are connected. */
export function withLocatingPicture(layout: VolumeLayout, sensors: number): VolumeLayout {
  if (Number.isFinite(sensors) && sensors >= MIN_LOCATING_SENSORS) return layout
  const path = layout.path.filter((segment) => segment.kind === 'drive' || segment.kind === 'fly')
  const rooms = layout.rooms.some((room) => room.marks.length > 0)
    ? layout.rooms.map((room) => (room.marks.length === 0 ? room : { ...room, marks: [] }))
    : layout.rooms
  if (path.length === layout.path.length && rooms === layout.rooms) return layout
  return { ...layout, path, rooms }
}
