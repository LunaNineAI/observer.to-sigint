import { haversineMeters } from './geo.js'
import { eastNorthMeters, gpsGround, plottedHeight, STORY_M } from './height.js'
import { distanceFromRssi } from './pathloss.js'
import { floorCenterM, signalFloor } from './signalFloor.js'
import { classifyLeg, nextGround, type TravelKind, type TravelSample } from './travel.js'
import type { SecurityLabel } from './types.js'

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
  kind?: 'wifi' | 'bluetooth'
}

export interface VolumeRoomInput {
  id: string
  label: string
  lat: number | null
  lon: number | null
  widthM: number
  depthM: number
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
  kind: 'wifi' | 'bluetooth'
}

export interface VolumeRoom extends VolumePoint {
  id: string
  label: string
  widthM: number
  depthM: number
  heightM: number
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

const DEFAULT_COLOR = '#3d8bfd'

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
  const phoneMeters = input.phone ? displayMeters(input.phone, ground) : 0
  const phoneY = siteFloor == null ? phoneMeters : floorCenterM(siteFloor, storyM)
  const phone = finitePair(input.phone?.lat, input.phone?.lon) && input.phone?.lat != null && input.phone.lon != null
    ? place(origin, input.phone.lat, input.phone.lon, phoneY)
    : null
  const device = finitePair(input.phone?.lat, input.phone?.lon) && input.phone?.lat != null && input.phone.lon != null
    ? { lat: input.phone.lat, lon: input.phone.lon }
    : null
  const unlocated = input.radios.filter((radio) => !finitePair(radio.lat, radio.lon))
  const spheres: VolumeSphere[] = located.map((radio) => {
    const horizontalM = device ? haversineMeters(device.lat, device.lon, radio.lat, radio.lon) : Number.POSITIVE_INFINITY
    const level = siteFloor == null
      ? null
      : signalFloor({
        siteFloor,
        phone: heightOf(input.phone ?? radio),
        radio: heightOf(radio),
        horizontalM,
        rssi: radio.rssi,
        ground,
        storyM,
      }).floor
    const point = place(origin, radio.lat, radio.lon, level == null ? displayMeters(radio, ground) : floorCenterM(level, storyM))
    return sphereFrom(radio, point, level)
  })
  if (device && phone) {
    unlocated.forEach((radio, index) => {
      const radiusM = distanceFromRssi(radio.rssi, null)
      const angle = (index / Math.max(unlocated.length, 1)) * Math.PI * 2 - Math.PI / 2
      const { east, north } = eastNorthMeters(origin.lat, origin.lon, device.lat, device.lon)
      const point = {
        x: east + Math.cos(angle) * radiusM,
        y: siteFloor == null ? 0 : floorCenterM(siteFloor, storyM),
        z: -(north + Math.sin(angle) * radiusM),
      }
      spheres.push(sphereFrom(radio, point, siteFloor))
    })
  }
  const rooms: VolumeRoom[] = []
  if (siteFloor == null) {
    for (const room of input.rooms) {
      if (!finitePair(room.lat, room.lon) || room.lat == null || room.lon == null) continue
      const point = place(origin, room.lat, room.lon, STORY_M / 2)
      rooms.push({
        ...point,
        id: room.id,
        label: room.label,
        widthM: Math.max(room.widthM, 1),
        depthM: Math.max(room.depthM, 1),
        heightM: STORY_M,
      })
    }
  }
  const plates = siteFloor == null ? [] : platesFor(origin, siteFloor, storyM, spheres, phone, input.rooms, input.shell ?? null)
  const edges: VolumeEdge[] = phone
    ? spheres.map((sphere) => ({ id: sphere.id, points: [phone, { x: sphere.x, y: sphere.y, z: sphere.z }] }))
    : []
  const path: VolumeSegment[] = []
  let previous: TravelSample | null = null
  let previousPoint: VolumePoint | null = null
  let current: VolumeSegment | null = null
  let runningGround: number | null = null
  for (const sample of track) {
    if (sample.lat == null || sample.lon == null) {
      previous = null
      previousPoint = null
      current = null
      continue
    }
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

function sphereFrom(radio: VolumeRadio, point: VolumePoint, floor: number | null): VolumeSphere {
  return {
    ...point,
    id: radio.id,
    label: radio.label,
    rssi: radio.rssi,
    security: radio.security,
    radiusM: distanceFromRssi(radio.rssi, null),
    floor,
    color: radio.color ?? DEFAULT_COLOR,
    kind: radio.kind ?? 'wifi',
  }
}

function platesFor(
  origin: VolumeOrigin,
  siteFloor: number,
  storyM: number,
  spheres: VolumeSphere[],
  phone: VolumePoint | null,
  rooms: VolumeRoomInput[],
  shell: VolumeShell | null,
): VolumePlate[] {
  const floors = new Set<number>([siteFloor])
  for (const sphere of spheres) {
    if (sphere.floor != null) floors.add(sphere.floor)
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

function plateSpread(spheres: VolumeSphere[], phone: VolumePoint | null, rooms: VolumeRoomInput[]): { x: number; z: number; widthM: number; depthM: number } {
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
  if (phone) take(phone.x, phone.z)
  const widthM = Math.max(12, ...(Number.isFinite(minX) ? [maxX - minX + 8] : []), ...rooms.map((room) => room.widthM))
  const depthM = Math.max(12, ...(Number.isFinite(minZ) ? [maxZ - minZ + 8] : []), ...rooms.map((room) => room.depthM))
  const count = spheres.length + (phone ? 1 : 0)
  const x = count > 0 && Number.isFinite(minX) ? (minX + maxX) / 2 : 0
  const z = count > 0 && Number.isFinite(minZ) ? (minZ + maxZ) / 2 : 0
  return { x, z, widthM, depthM }
}
