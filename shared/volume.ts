import { eastNorthMeters, gpsGround, plottedHeight, STORY_M } from './height.js'
import { distanceFromRssi } from './pathloss.js'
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
  lat: number
  lon: number
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
}

export interface VolumeRoomInput {
  id: string
  label: string
  lat: number | null
  lon: number | null
  widthM: number
  depthM: number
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
}

export interface VolumeRoom extends VolumePoint {
  id: string
  label: string
  widthM: number
  depthM: number
  heightM: number
}

export interface VolumeSegment {
  kind: TravelKind
  points: VolumePoint[]
}

export interface VolumeLayout {
  origin: VolumeOrigin | null
  spheres: VolumeSphere[]
  rooms: VolumeRoom[]
  path: VolumeSegment[]
  phone: VolumePoint | null
}

interface HeightSample {
  altitudeM: number | null
  verticalAccuracyM: number | null
  relativeM: number | null
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function originOf(
  phone: { lat: number | null; lon: number | null } | null,
  radios: VolumeRadio[],
): VolumeOrigin | null {
  if (phone?.lat != null && phone.lon != null && Number.isFinite(phone.lat) && Number.isFinite(phone.lon)) {
    return { lat: phone.lat, lon: phone.lon }
  }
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

export function layoutVolume(input: {
  phone: (HeightSample & { lat: number | null; lon: number | null }) | null
  radios: VolumeRadio[]
  rooms: VolumeRoomInput[]
  track: TravelSample[]
}): VolumeLayout {
  const radios = input.radios.filter((radio) => Number.isFinite(radio.lat) && Number.isFinite(radio.lon))
  const origin = originOf(input.phone, radios)
  if (!origin) {
    return { origin: null, spheres: [], rooms: [], path: [], phone: null }
  }
  const track = input.track.map(sampleOf)
  const ground = gpsGround([
    { altitudeM: finite(input.phone?.altitudeM) },
    ...radios.map((radio) => ({ altitudeM: finite(radio.altitudeM) })),
    ...track.map((sample) => ({ altitudeM: sample.altitudeM })),
  ])
  const spheres = radios.map((radio) => {
    const point = place(origin, radio.lat, radio.lon, displayMeters(radio, ground))
    return {
      ...point,
      id: radio.id,
      label: radio.label,
      rssi: radio.rssi,
      security: radio.security,
      radiusM: distanceFromRssi(radio.rssi, null),
    }
  })
  const rooms: VolumeRoom[] = []
  for (const room of input.rooms) {
    if (room.lat == null || room.lon == null || !Number.isFinite(room.lat) || !Number.isFinite(room.lon)) continue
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
  const phone = input.phone?.lat != null && input.phone.lon != null
    ? place(origin, input.phone.lat, input.phone.lon, displayMeters(input.phone, ground))
    : null
  return { origin, spheres, rooms, path, phone }
}
