import { Capacitor } from '@capacitor/core'
import { memo, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { errorText, logError } from '../../shared/outputLog'
import cytoscape, { type Core } from 'cytoscape'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { labelIds } from '../../shared/accessPoints'
import { shellStoryM, type BuildingFootprint } from '../../shared/building'
import {
  accessPointMobility,
  advertiserMobility,
  cellInRange,
  isBroadcasting,
  lastPlace,
  layerVisible,
  sweepHeard,
  radioVisible,
  roomLayerVisible,
  sceneLabels,
  type FilterLayer,
  type MotionFilter,
} from '../../shared/mobility'
import { titleProgress, type AccountScore } from '../../shared/score'
import { formatDistance, formatFixedLength } from '../../shared/units'
import type { TrackFix } from '../../shared/replay'
import { FIELD_LABEL_MAX_PX, placeFieldLabels, type FieldLabelPlacement, type FieldMarker } from '../../shared/labelLayout'
import { activeDevice, blendedDevice, joinedRssi, PHONE_ID } from '../../shared/rangeLayout'
import { asSiteDraft, parseSiteFloor, pointInSite, quietBluetoothMarks, quietWifiMarks, radioAreas, securitiesInCatalog, siteClaimingBssid, type QuietMark, type SiteRecord } from '../../shared/sites'
import { MAX_RADIUS_M } from '../../shared/dwell'
import { eastNorthMeters } from '../../shared/height'
import { SELECTED_COLOR, SIGNAL_COLORS, type SignalKind } from '../../shared/sources'
import { earliestSeen, latestSeen, quietLabel } from '../../shared/seen'
import { currentBusinesses, uniquePlacePin } from '../../shared/nearbyBusiness'
import { useUnitSystem } from '../unitSystem'
import { accessPointReachM, rangeDrawPoint, separatePicture } from '../../shared/stationary'
import { beyondLocalFrame, layoutVolume, LOCATING_SENSOR_FRESH_MS, locatingSensorCount, MIN_LOCATING_SENSORS, radioPoint, volumePoseHolds, withLocatingPicture, type VolumeLayout, type VolumeMarkInput, type VolumeRadio, type VolumeRoom, type VolumeRoomInput, type VolumeSphere } from '../../shared/volume'
import type { TravelKind, TravelSample } from '../../shared/travel'
import type { DeviceRecord, Mobility, MotionKind, NetworkRecord, ScenePing, SecurityLabel } from '../../shared/types'
import { api } from '../api'
import { RadioDetail } from '../RadioDetail'
import { isDemoMode } from '../demo'
import { offsiteSync } from '../offsitePref'
import { useScrollToSearch } from '../searchFocus'
import { type MapState } from '../types'
import { SITE_FILTER_COLOR, ViewFilterBar } from '../ViewFilterBar'
import { readRangePref, writeRangeCamera, writeRangeFilters, type RangeCameraPref } from '../viewPrefs'

const NO_HISTORY: ScenePing[] = []
const CORE_MIN_M = 1.2
const CORE_MAX_M = 2.5
const SLIDE_MPS = 3.2
const SLIDE_DISTANCE = 0.75
const PERSON_MOTION = new Set<MotionKind>(['approaching', 'receding', 'body shadow', 'person or vehicle'])

const TRAVEL_COLOR: Record<TravelKind, string> = {
  still: '#989ca3',
  walk: '#3cbf8f',
  drive: '#3d8bfd',
  fly: '#8b6cf0',
}

interface ViewToggles {
  hidden: Set<SecurityLabel>
  showReach: boolean
  showGps: boolean
  showSites: boolean
  hovered: string | null
  selected: string | null
}

const NO_HIDDEN: ReadonlySet<SecurityLabel> = new Set()
const RING_CAP_M = Math.max(MAX_RADIUS_M, 2000)

interface OverlayRing {
  x: number
  z: number
  radiusM: number
  color: string
}

interface MoveKeys {
  forward: boolean
  back: boolean
  left: boolean
  right: boolean
}

function localSamplerPresent(): boolean {
  if (typeof window === 'undefined') return false
  if (window.wifiMapping) return true
  return Capacitor.isNativePlatform()
}

function nodeIdOf(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null
  const nodeId = (payload as { nodeId?: unknown }).nodeId
  if (typeof nodeId !== 'number' || !Number.isInteger(nodeId) || nodeId < 0 || nodeId > 255) return null
  return nodeId
}

function useLocatingSensors(): number {
  const [heard, setHeard] = useState<Record<number, number>>({})
  useEffect(() => {
    const bridge = window.wifiMapping?.occupancy
    if (!bridge) return
    let remove = () => undefined as void
    let stopped = false
    const onNode = (payload: unknown) => {
      const nodeId = nodeIdOf(payload)
      if (nodeId == null) return
      const now = Date.now()
      setHeard((current) => {
        const at = current[nodeId]
        if (at != null && now - at < LOCATING_SENSOR_FRESH_MS / 2) return current
        return { ...current, [nodeId]: now }
      })
    }
    void bridge.addListener('node', onNode).then((handle) => {
      if (stopped) {
        void handle.remove()
        return
      }
      remove = () => {
        void handle.remove()
      }
    })
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - LOCATING_SENSOR_FRESH_MS
      setHeard((current) => {
        let changed = false
        const next: Record<number, number> = {}
        for (const [id, at] of Object.entries(current)) {
          if (at >= cutoff) next[Number(id)] = at
          else changed = true
        }
        return changed ? next : current
      })
    }, 2_000)
    return () => {
      stopped = true
      remove()
      window.clearInterval(timer)
    }
  }, [])
  const nodes = Object.entries(heard).map(([nodeId, heardAt]) => ({ nodeId: Number(nodeId), heardAt }))
  return locatingSensorCount({ localSampler: localSamplerPresent(), nodes, now: Date.now() })
}

function leadSignal(records: { id: string; rssi: number }[], fallback: number): { id: string; rssi: number } {
  const id = records.map((record) => record.id.trim().toLowerCase()).filter(Boolean).sort()[0] ?? ''
  const match = records.find((record) => record.id.trim().toLowerCase() === id)
  const rssi = match && Number.isFinite(match.rssi) ? match.rssi : fallback
  return { id, rssi: Number.isFinite(rssi) ? rssi : -100 }
}

interface GatheredRadio {
  radio: VolumeRadio
  mobility: Mobility
  broadcasting: boolean
  firstSeen: string | null
  lastSeen: string | null
  seenCount: number
  layer: FilterLayer
  reachM: number | null
}

function gatheredRadios(input: {
  accessPoints: MapState['accessPoints']
  advertisers: MapState['advertisers']
  cells: MapState['cells']
  heard: NetworkRecord[]
  heardDevices: DeviceRecord[]
  anchor: MapState['anchor']
  fixes: NonNullable<MapState['fixes']>
  phone: { lat: number | null; lon: number | null } | null
  radiusM: number
  history: ScenePing[]
}): GatheredRadio[] {
  const labels = sceneLabels(input.history)
  const live = sweepHeard(
    input.history,
    [...input.heard.map((network) => network.bssid), ...(input.anchor ? [input.anchor.bssid] : [])],
    input.heardDevices.map((device) => device.address),
  )
  const anchor = input.anchor ? { bssid: input.anchor.bssid, lat: input.anchor.lat, lon: input.anchor.lon } : null
  const origin = input.phone?.lat != null && input.phone.lon != null && Number.isFinite(input.phone.lat) && Number.isFinite(input.phone.lon)
    ? { lat: input.phone.lat, lon: input.phone.lon }
    : null
  const radios: GatheredRadio[] = []
  for (const ap of input.accessPoints) {
    const addresses = ap.networks.map((network) => network.bssid)
    const anchored = Boolean(anchor && addresses.some((address) => address.toLowerCase() === anchor.bssid.toLowerCase()))
    const mobility = accessPointMobility(ap.networks, labels, anchored)
    const broadcasting = isBroadcasting(addresses, live.wifi)
    const saved = mobility === 'moving'
      ? lastPlace(ap.networks)
      : radioPoint({
        kind: 'wifi',
        addresses,
        anchor,
        fixes: input.fixes,
        spots: ap.networks.map((network) => ({ lat: network.bestLat, lon: network.bestLon, rssi: network.bestRssi })),
      })
    const latest = ap.networks.reduce((current, network) => network.lastSeen > current.lastSeen ? network : current)
    const lead = leadSignal(ap.networks.map((network) => ({ id: network.bssid, rssi: network.lastRssi })), latest.lastRssi)
    const leadNetwork = ap.networks.find((network) => network.bssid.trim().toLowerCase() === lead.id) ?? latest
    const reachM = accessPointReachM({
      bssid: lead.id,
      ssid: leadNetwork.ssid,
      hidden: leadNetwork.hidden,
      vendorOuis: leadNetwork.vendorOuis,
      rssi: lead.rssi,
      band: leadNetwork.band,
    })
    const drawn = rangeDrawPoint({
      broadcasting,
      anchored,
      saved,
      origin,
      radiusM: input.radiusM,
      id: lead.id,
      rssi: lead.rssi,
    })
    if (!drawn && !broadcasting) continue
    radios.push({
      mobility,
      broadcasting,
      firstSeen: earliestSeen(ap.networks.map((network) => network.firstSeen)),
      lastSeen: latestSeen(ap.networks.map((network) => network.lastSeen)),
      seenCount: ap.networks.reduce((sum, network) => sum + (Number.isFinite(network.seenCount) ? network.seenCount : 0), 0),
      layer: 'wifi',
      reachM,
      radio: {
        id: ap.id,
        label: ap.label,
        rssi: latest.lastRssi,
        bssids: addresses,
        security: ap.best.security,
        lat: drawn?.lat ?? null,
        lon: drawn?.lon ?? null,
        altitudeM: ap.best.bestAltitudeM,
        verticalAccuracyM: ap.best.bestVerticalAccuracyM,
        relativeM: ap.best.bestRelativeM,
        color: anchored ? SIGNAL_COLORS.gps : SIGNAL_COLORS.wifi,
        kind: 'wifi',
      },
    })
  }
  if (anchor && !radios.some((item) => item.radio.kind === 'wifi' && item.radio.color === SIGNAL_COLORS.gps)) {
    radios.push({
      mobility: 'static',
      broadcasting: true,
      firstSeen: null,
      lastSeen: null,
      seenCount: 0,
      layer: 'wifi',
      reachM: null,
      radio: {
          id: `wifi:${anchor.bssid.toLowerCase()}`,
          label: input.anchor?.ssid || 'Joined network',
          rssi: -50,
          security: 'wpa2',
          lat: anchor.lat,
          lon: anchor.lon,
          altitudeM: null,
          verticalAccuracyM: null,
          relativeM: null,
          color: SIGNAL_COLORS.gps,
          kind: 'wifi',
          bssids: [anchor.bssid],
        },
    })
  }
  for (const group of input.advertisers) {
    const addresses = group.devices.map((device) => device.address)
    const mobility = advertiserMobility(group.devices, labels)
    const broadcasting = isBroadcasting(addresses, live.bluetooth)
    const saved = mobility === 'moving'
      ? lastPlace(group.devices)
      : radioPoint({
        kind: 'bluetooth',
        addresses,
        anchor: null,
        fixes: input.fixes,
        spots: group.devices.map((device) => ({ lat: device.bestLat, lon: device.bestLon, rssi: device.bestRssi })),
      })
    const lead = leadSignal(group.devices.map((device) => ({ id: device.address, rssi: device.lastRssi })), group.best.bestRssi)
    const drawn = rangeDrawPoint({
      broadcasting,
      anchored: false,
      saved,
      origin,
      radiusM: input.radiusM,
      id: lead.id,
      rssi: lead.rssi,
    })
    if (!drawn && !broadcasting) continue
    radios.push({
      mobility,
      broadcasting,
      firstSeen: earliestSeen(group.devices.map((device) => device.firstSeen)),
      lastSeen: latestSeen(group.devices.map((device) => device.lastSeen)),
      seenCount: group.devices.reduce((sum, device) => sum + (Number.isFinite(device.seenCount) ? device.seenCount : 0), 0),
      layer: 'bluetooth',
      reachM: null,
      radio: {
        id: `bluetooth:${group.id}`,
        label: group.label,
        rssi: group.best.bestRssi,
        security: 'open',
        lat: drawn?.lat ?? null,
        lon: drawn?.lon ?? null,
        altitudeM: group.best.bestAltitudeM,
        verticalAccuracyM: group.best.bestVerticalAccuracyM,
        relativeM: group.best.bestRelativeM,
        color: SIGNAL_COLORS.bluetooth,
        kind: 'bluetooth',
        addresses,
      },
    })
  }
  for (const cell of input.cells) {
    const plot = cellInRange(cell, input.phone, input.radiusM)
    if (!plot) continue
    const reach = cell.timingAdvanceM
    radios.push({
      mobility: 'static',
      broadcasting: true,
      firstSeen: null,
      lastSeen: null,
      seenCount: 0,
      layer: 'cell',
      reachM: reach != null && Number.isFinite(reach) && reach > 0 ? Math.min(reach, RING_CAP_M) : null,
      radio: {
        id: `cell:${cell.key}`,
        label: `${cell.radio.toUpperCase()} ${cell.cellId}`,
        rssi: cell.lastRssi,
        security: 'open',
        lat: plot.lat,
        lon: plot.lon,
        altitudeM: cell.bestAltitudeM,
        verticalAccuracyM: cell.bestVerticalAccuracyM,
        relativeM: cell.bestRelativeM,
        color: SIGNAL_COLORS.cell,
        kind: 'cell',
      },
    })
  }
  const roomIds = new Set(radios.flatMap((item) => (
    item.reachM == null && item.layer !== 'cell' && item.radio.color !== SIGNAL_COLORS.gps && item.radio.lat != null && item.radio.lon != null
      ? [item.radio.id]
      : []
  )))
  const separated = separatePicture(
    radios.flatMap((item) => (
      item.radio.lat != null && item.radio.lon != null ? [{ id: item.radio.id, lat: item.radio.lat, lon: item.radio.lon }] : []
    )),
    origin,
    roomIds,
  )
  const moved = new Map(separated.map((spot) => [spot.id, spot]))
  return radios.map((item) => {
    const spot = moved.get(item.radio.id)
    if (!spot || !roomIds.has(item.radio.id)) return item
    return { ...item, radio: { ...item.radio, lat: spot.lat, lon: spot.lon } }
  })
}

function quietMarks(item: GatheredRadio, map: MapState | null, site: SiteRecord | null): QuietMark[] {
  if (!map || item.broadcasting) return []
  const claims = site?.claims ?? []
  const advertiserClaims = site?.advertiserClaims ?? []
  if (item.layer === 'wifi') {
    const ap = map.accessPoints.find((radio) => radio.id === item.radio.id)
    if (!ap) return []
    return quietWifiMarks({
      ssids: ap.ssids,
      bssids: ap.networks.map((network) => network.bssid),
      security: ap.best.security,
      claims,
    })
  }
  if (item.layer !== 'bluetooth') return []
  const group = map.advertisers.find((radio) => item.radio.id === radio.id || item.radio.id === `bluetooth:${radio.id}`)
  if (!group) return []
  return quietBluetoothMarks({
    names: group.devices.flatMap((device) => device.name?.trim() ? [device.name] : []),
    addresses: group.devices.map((device) => device.address),
    claims: advertiserClaims,
  })
}

function wifiHidden(kind: VolumeSphere['kind'], security: SecurityLabel, hidden: ReadonlySet<SecurityLabel>): boolean {
  return kind === 'wifi' && hidden.has(security)
}

function overlayRings(
  layout: VolumeLayout,
  radiusM: number,
  areas: { area: { lat: number; lon: number; radiusM: number } }[],
): { gps: OverlayRing[]; sites: OverlayRing[] } {
  const gps = layout.phone && Number.isFinite(radiusM) && radiusM > 0 && radiusM <= MAX_RADIUS_M
    ? [{ x: layout.phone.x, z: layout.phone.z, radiusM, color: SIGNAL_COLORS.gps }]
    : []
  const origin = layout.origin
  if (!origin) return { gps, sites: [] }
  const siteRings: OverlayRing[] = []
  for (const item of areas) {
    const area = item.area
    if (!Number.isFinite(area.lat) || !Number.isFinite(area.lon) || !Number.isFinite(area.radiusM)) continue
    if (area.radiusM <= 0 || area.radiusM > RING_CAP_M) continue
    const { east, north } = eastNorthMeters(origin.lat, origin.lon, area.lat, area.lon)
    if (!Number.isFinite(east) || !Number.isFinite(north)) continue
    siteRings.push({ x: east, z: -north, radiusM: area.radiusM, color: SITE_FILTER_COLOR })
  }
  return { gps, sites: siteRings }
}

function roomSecurity(map: MapState | null, room: { originKind: string; originBssid: string | null }): SecurityLabel | null {
  if (room.originKind !== 'wifi' || !room.originBssid || !map) return null
  const bssid = room.originBssid.toLowerCase()
  const ap = map.accessPoints.find((item) => item.networks.some((network) => network.bssid.toLowerCase() === bssid))
  return ap?.best.security ?? null
}

function siteForRange(
  sites: SiteRecord[],
  anchorBssid: string | null,
  preferredSiteId: string | null,
  lat: number | null,
  lon: number | null,
): SiteRecord | null {
  if (preferredSiteId) {
    const preferred = sites.find((site) => site.id === preferredSiteId)
    if (preferred) return preferred
  }
  if (anchorBssid) {
    const claimed = siteClaimingBssid(sites, anchorBssid)
    if (claimed) return claimed
  }
  if (lat != null && lon != null) return sites.find((site) => pointInSite(lat, lon, site.boundary)) ?? null
  return null
}

function roomInputs(map: MapState | null, rooms = map?.rooms ?? [], movers = map?.movers ?? []): VolumeRoomInput[] {
  return rooms.map((room) => {
    const network = room.originBssid
      ? map?.networks.find((item) => item.bssid.toLowerCase() === room.originBssid?.toLowerCase())
      : undefined
    const memberDevice = network
      ? undefined
      : map?.devices.find((device) => room.members.some((member) => member.id.toLowerCase() === device.address.toLowerCase()))
    const seen = new Set<string>()
    const marks: VolumeMarkInput[] = []
    for (const member of room.members) {
      const id = member.id.toLowerCase()
      if (seen.has(id)) continue
      seen.add(id)
      marks.push({
        id: member.id,
        label: member.label,
        role: member.kind === 'carried' ? 'person' : 'object',
        distanceM: member.distanceM,
      })
    }
    for (const mover of movers) {
      if (mover.roomId !== room.id || !PERSON_MOTION.has(mover.kind)) continue
      const id = mover.id.toLowerCase()
      if (seen.has(id)) continue
      seen.add(id)
      marks.push({
        id: mover.id,
        label: mover.label,
        role: 'person',
        distanceM: mover.distanceM,
      })
    }
    return {
      id: room.id,
      label: room.originLabel,
      lat: room.lat,
      lon: room.lon,
      widthM: room.widthM,
      depthM: room.depthM,
      altitudeM: network?.bestAltitudeM ?? memberDevice?.bestAltitudeM ?? null,
      verticalAccuracyM: network?.bestVerticalAccuracyM ?? memberDevice?.bestVerticalAccuracyM ?? null,
      relativeM: network?.bestRelativeM ?? memberDevice?.bestRelativeM ?? null,
      rssi: network?.bestRssi ?? memberDevice?.bestRssi ?? null,
      marks,
      enclosure: room.enclosure === 'hallway' ? 'room' : room.enclosure,
      originBssid: room.originBssid,
    }
  })
}

function trackFromHistory(history: ScenePing[]): TravelSample[] {
  return history.map((ping) => ({
    observedAt: ping.observedAt,
    lat: ping.lat,
    lon: ping.lon,
    altitudeM: ping.altitudeM ?? null,
    verticalAccuracyM: ping.verticalAccuracyM ?? null,
    relativeM: ping.relativeM ?? null,
    speedMps: ping.speedMps,
  }))
}

function trackFromFixes(fixes: TrackFix[]): TravelSample[] {
  return fixes.map((fix) => ({
    observedAt: fix.observedAt,
    lat: fix.lat,
    lon: fix.lon,
    altitudeM: fix.altitudeM,
    verticalAccuracyM: fix.verticalAccuracyM,
    relativeM: fix.relativeM,
    speedMps: fix.speedMps,
  }))
}

function ScoreStrip({ score, demo, note }: { score: AccountScore | null; demo: boolean; note: string }) {
  const system = useUnitSystem()
  if (demo) return <p className="score-strip">Demo keeps no score.</p>
  if (note) return <p className="score-strip">{note}</p>
  if (!score) return null
  const remaining = score.nextTitle != null && score.nextPoints != null ? score.nextPoints - score.points : null
  return (
    <section className="score-strip" aria-label="Score">
      <div className="score-head">
        <span>{score.points} points · {score.title}</span>
        {remaining != null && score.nextTitle && <span>{remaining} to {score.nextTitle}</span>}
      </div>
      <div
        className="score-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={score.nextPoints ?? Math.max(score.points, 1)}
        aria-valuenow={score.points}
        aria-label={score.nextTitle ? `${score.title}, toward ${score.nextTitle}` : score.title}
      >
        <span style={{ width: `${Math.round(titleProgress(score.points) * 100)}%` }} />
      </div>
      <p className="score-distances">
        Walk {formatDistance(score.walkM, system)} · Drive {formatDistance(score.driveM, system)} · Fly {formatDistance(score.flyM, system)}
      </p>
      {score.hourPoints > 0 && (
        <p className="score-hour">
          <span>Past hour</span>
          <span>{score.hourPoints}</span>
        </p>
      )}
    </section>
  )
}

function markerMeters(layout: VolumeLayout): number {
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
  for (const sphere of layout.spheres) take(sphere.x, sphere.z)
  for (const segment of layout.path) {
    for (const point of segment.points) take(point.x, point.z)
  }
  const span = Number.isFinite(minX) ? Math.max(maxX - minX, maxZ - minZ, 20) : 20
  return Math.min(CORE_MAX_M, Math.max(CORE_MIN_M, span * 0.04))
}

function contentBox(layout: VolumeLayout, markerM: number, localM = Number.POSITIVE_INFINITY): THREE.Box3 {
  const box = new THREE.Box3()
  const include = (x: number, y: number, z: number, radius = 0) => {
    box.expandByPoint(new THREE.Vector3(x - radius, y - radius, z - radius))
    box.expandByPoint(new THREE.Vector3(x + radius, y + radius, z + radius))
  }
  const distant = new Set(layout.spheres.filter((sphere) => beyondLocalFrame(sphere, layout.phone, localM)).map((sphere) => sphere.id))
  for (const sphere of layout.spheres) {
    if (distant.has(sphere.id)) continue
    include(sphere.x, sphere.y, sphere.z, markerM)
  }
  for (const room of layout.rooms) include(room.x, room.y, room.z, Math.max(room.widthM, room.depthM) / 2)
  for (const plate of layout.plates) include(plate.x, plate.y, plate.z, Math.max(plate.widthM, plate.depthM, plate.heightM) / 2)
  for (const edge of layout.edges) {
    if (distant.has(edge.id)) continue
    for (const point of edge.points) include(point.x, point.y, point.z)
  }
  for (const segment of layout.path) {
    for (const point of segment.points) include(point.x, point.y, point.z)
  }
  if (layout.phone) include(layout.phone.x, layout.phone.y, layout.phone.z, markerM)
  return box
}

function frameCamera(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  layout: VolumeLayout,
  markerM: number,
  extra?: THREE.Object3D | null,
  localM = Number.POSITIVE_INFINITY,
) {
  const box = contentBox(layout, markerM, localM)
  if (extra) {
    extra.updateMatrixWorld(true)
    const shellBox = new THREE.Box3().setFromObject(extra)
    if (!shellBox.isEmpty()) box.union(shellBox)
  }
  if (box.isEmpty()) return
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  const radius = Math.max(size.length() / 2, 8)
  camera.near = 0.1
  camera.far = Math.max(2000, radius * 40)
  camera.position.set(center.x + radius * 0.8, center.y + radius * 0.7, center.z + radius)
  camera.lookAt(center)
  camera.updateProjectionMatrix()
  controls.target.copy(center)
  controls.update()
}

function framedCenter(layout: VolumeLayout, markerM: number, localM = Number.POSITIVE_INFINITY): THREE.Vector3 | null {
  const box = contentBox(layout, markerM, localM)
  if (box.isEmpty()) return null
  return box.getCenter(new THREE.Vector3())
}

function captureRangeCamera(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  layout: VolumeLayout,
  markerM: number,
  localM = Number.POSITIVE_INFINITY,
): RangeCameraPref | null {
  const center = framedCenter(layout, markerM, localM)
  if (!center) return null
  const offset = camera.position.clone().sub(controls.target)
  if (offset.lengthSq() < 1e-8) return null
  const spherical = new THREE.Spherical().setFromVector3(offset)
  const pan = controls.target.clone().sub(center)
  return {
    radius: spherical.radius,
    phi: spherical.phi,
    theta: spherical.theta,
    pan: [pan.x, pan.y, pan.z],
  }
}

function applyRangeCamera(camera: THREE.PerspectiveCamera, controls: OrbitControls, pref: RangeCameraPref) {
  const target = controls.target.clone()
  target.x += pref.pan[0]
  target.y += pref.pan[1]
  target.z += pref.pan[2]
  const offset = new THREE.Vector3().setFromSpherical(new THREE.Spherical(pref.radius, pref.phi, pref.theta))
  controls.target.copy(target)
  camera.position.copy(target).add(offset)
  camera.lookAt(target)
  controls.update()
}

function rememberRangeCamera(camera: THREE.PerspectiveCamera, controls: OrbitControls, layout: VolumeLayout, localM = Number.POSITIVE_INFINITY) {
  const pose = captureRangeCamera(camera, controls, layout, markerMeters(layout), localM)
  if (pose) writeRangeCamera(pose)
}

function paintSpheres(mesh: THREE.InstancedMesh, layout: VolumeLayout, radiusOf: (sphere: VolumeSphere) => number) {
  const dummy = new THREE.Object3D()
  layout.spheres.forEach((sphere, index) => {
    dummy.position.set(sphere.x, sphere.y, sphere.z)
    dummy.scale.setScalar(radiusOf(sphere))
    dummy.updateMatrix()
    mesh.setMatrixAt(index, dummy.matrix)
    mesh.setColorAt(index, new THREE.Color(sphere.color))
  })
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.count = layout.spheres.length
}

function screenPoint(camera: THREE.Camera, point: { x: number; y: number; z: number }, width: number, height: number, target: THREE.Vector3): { x: number; y: number } | null {
  target.set(point.x, point.y, point.z).project(camera)
  if (target.z < -1 || target.z > 1) return null
  return { x: (target.x * 0.5 + 0.5) * width, y: (-target.y * 0.5 + 0.5) * height }
}

function roundMilli(value: number): number {
  return Math.round(value * 1000) / 1000
}

function volumeStructure(layout: VolumeLayout): string {
  const box = contentBox(layout, markerMeters(layout))
  const size = box.isEmpty() ? '' : box.getSize(new THREE.Vector3()).toArray().map((value) => Math.round(value / 5)).join(',')
  const spheres = layout.spheres.map((sphere) => sphere.id).join('\0')
  const edges = layout.edges.map((edge) => edge.id).join('\0')
  const path = layout.path.map((segment) => `${segment.kind}:${segment.points.length}`).join('\0')
  const plates = layout.plates.map((plate) => [
    Math.round(plate.x),
    Math.round(plate.y),
    Math.round(plate.z),
    Math.round(plate.widthM),
    Math.round(plate.depthM),
    Math.round(plate.heightM),
    Math.round(plate.bearingDeg),
  ].join(',')).join('\0')
  const marks = layout.rooms.map((room) => room.marks.map((mark) => mark.id).join(',')).join('|')
  const phone = layout.phone ? '1' : '0'
  return [spheres, edges, path, plates, marks, phone, size].join('\n')
}

function nodeSetKey(layout: VolumeLayout): string {
  const ids = layout.spheres.map((sphere) => sphere.id).sort()
  return `${layout.phone ? 'phone' : ''}\0${ids.join('\0')}`
}

function writeLinePositions(line: THREE.Line, points: { x: number; y: number; z: number }[]) {
  const attribute = line.geometry.getAttribute('position')
  if (!(attribute instanceof THREE.BufferAttribute) || attribute.count !== points.length) {
    const next = new THREE.BufferGeometry().setFromPoints(points.map((point) => new THREE.Vector3(point.x, point.y, point.z)))
    line.geometry.dispose()
    line.geometry = next
    return
  }
  for (let index = 0; index < points.length; index += 1) {
    attribute.setXYZ(index, points[index].x, points[index].y, points[index].z)
  }
  attribute.needsUpdate = true
  line.geometry.computeBoundingSphere()
}

function poseVolume(content: FieldContent, layout: VolumeLayout): boolean {
  if (layout.spheres.length > 0 && (!content.reach || !content.core)) return false
  if (layout.spheres.length === 0 && (content.reach || content.core)) return false
  const marker = markerMeters(layout)
  if (content.reach) paintSpheres(content.reach, layout, (sphere) => Math.max(sphere.radiusM, 0.3))
  if (content.core) paintSpheres(content.core, layout, () => marker)
  content.marker = marker
  if (layout.phone) {
    if (!content.phoneMark || content.phoneRadius <= 0) return false
    content.phoneMark.position.set(layout.phone.x, layout.phone.y, layout.phone.z)
    content.phoneMark.scale.setScalar(Math.max(marker * 0.7, 0.8) / content.phoneRadius)
  } else if (content.phoneMark) {
    return false
  }
  if (layout.edges.length !== content.signalLines.size) return false
  for (const edge of layout.edges) {
    const line = content.signalLines.get(edge.id)
    if (!line) return false
    writeLinePositions(line, edge.points)
  }
  const drawnPath = layout.path.filter((segment) => segment.points.length >= 2)
  if (drawnPath.length !== content.pathLines.length) return false
  for (let index = 0; index < drawnPath.length; index += 1) {
    writeLinePositions(content.pathLines[index], drawnPath[index].points)
  }
  return true
}

function markSignature(layout: VolumeLayout): string {
  return layout.rooms.map((room) => room.marks.map((mark) => (
    `${mark.id}:${Math.round(mark.x * 2)}:${Math.round(mark.y * 2)}:${Math.round(mark.z * 2)}`
  )).join(',')).join('|')
}

function cameraPaintKey(camera: THREE.Camera, width: number, height: number): string {
  const position = camera.position
  const quaternion = camera.quaternion
  return [
    width,
    height,
    roundMilli(position.x),
    roundMilli(position.y),
    roundMilli(position.z),
    roundMilli(quaternion.x),
    roundMilli(quaternion.y),
    roundMilli(quaternion.z),
    roundMilli(quaternion.w),
  ].join(',')
}

function layoutPaintKey(layout: VolumeLayout): string {
  const phone = layout.phone
    ? `${roundMilli(layout.phone.x)},${roundMilli(layout.phone.y)},${roundMilli(layout.phone.z)}`
    : ''
  const spheres = layout.spheres.map((sphere) => `${sphere.id}:${roundMilli(sphere.x)}:${roundMilli(sphere.y)}:${roundMilli(sphere.z)}`).join(';')
  return `${phone}|${spheres}`
}

function togglePaintKey(toggles: ViewToggles): string {
  const hidden = [...toggles.hidden].sort().join(',')
  return `${toggles.selected ?? ''}|${hidden}`
}

const graphPaint = new WeakMap<Core, { key: string; size: string }>()

function setAttr(element: Element, name: string, value: string) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value)
}

function mountGraph(host: HTMLElement | null, layout: VolumeLayout): Core | null {
  if (!host) return null
  host.replaceChildren()
  const elements: cytoscape.ElementDefinition[] = []
  if (layout.phone) {
    elements.push({ data: { id: PHONE_ID, color: SIGNAL_COLORS.gps, size: 16 } })
  }
  for (const sphere of layout.spheres) {
    elements.push({
      data: {
        id: sphere.id,
        color: sphere.color,
        size: 18,
      },
    })
    if (layout.phone) elements.push({ data: { id: `edge-${sphere.id}`, source: PHONE_ID, target: sphere.id } })
  }
  const graph = cytoscape({
    container: host,
    elements,
    style: [
      {
        selector: 'node',
        style: {
          label: '',
          'background-color': 'data(color)',
          width: 'data(size)',
          height: 'data(size)',
        },
      },
      {
        selector: 'node.selected',
        style: {
          'background-color': SELECTED_COLOR,
          'border-width': 3,
          'border-color': '#f1f1f2',
        },
      },
      {
        selector: 'edge',
        style: {
          width: 1,
          'line-color': '#3d4046',
          opacity: 0.85,
        },
      },
    ],
    layout: { name: 'preset', fit: false },
    userZoomingEnabled: false,
    userPanningEnabled: false,
    boxSelectionEnabled: false,
    autoungrabify: true,
  })
  graph.zoom(1)
  graph.pan({ x: 0, y: 0 })
  host.style.position = 'absolute'
  host.style.inset = '0'
  host.style.width = '100%'
  host.style.height = '100%'
  host.style.background = 'transparent'
  return graph
}

function paintGraph(
  graph: Core,
  camera: THREE.Camera,
  layout: VolumeLayout,
  toggles: ViewToggles,
  width: number,
  height: number,
) {
  const key = `${cameraPaintKey(camera, width, height)}|${layoutPaintKey(layout)}|${togglePaintKey(toggles)}`
  const previous = graphPaint.get(graph)
  if (previous?.key === key) return
  const size = `${width}x${height}`
  if (previous?.size !== size) graph.resize()
  graph.zoom(1)
  graph.pan({ x: 0, y: 0 })
  graphPaint.set(graph, { key, size })
  const projected = new THREE.Vector3()
  const byId = new Map(layout.spheres.map((sphere) => [sphere.id, sphere]))
  const shown = (id: string) => {
    if (id === PHONE_ID) return layout.phone != null
    const sphere = byId.get(id)
    if (!sphere) return false
    return !wifiHidden(sphere.kind, sphere.security, toggles.hidden)
  }
  const placeNode = (id: string, point: { x: number; y: number; z: number } | null) => {
    const node = graph.getElementById(id)
    if (node.empty()) return
    const screen = point && shown(id) ? screenPoint(camera, point, width, height, projected) : null
    if (!screen) {
      node.style('display', 'none')
      return
    }
    node.style('display', 'element')
    node.position(screen)
    node.toggleClass('selected', id === toggles.selected)
  }
  if (layout.phone) placeNode(PHONE_ID, layout.phone)
  for (const sphere of layout.spheres) placeNode(sphere.id, sphere)
  graph.edges().forEach((edge) => {
    const visible = edge.source().style('display') !== 'none' && edge.target().style('display') !== 'none'
    edge.style('display', visible ? 'element' : 'none')
  })
}

function visibleFieldMarkers(
  camera: THREE.Camera,
  layout: VolumeLayout,
  titles: Map<string, string>,
  toggles: ViewToggles,
  width: number,
  height: number,
  target: THREE.Vector3,
): FieldMarker[] {
  const markers: FieldMarker[] = []
  if (layout.phone) {
    const screen = screenPoint(camera, layout.phone, width, height, target)
    if (screen) {
      markers.push({
        id: PHONE_ID,
        x: screen.x,
        y: screen.y,
        text: 'This device',
        color: SIGNAL_COLORS.gps,
      })
    }
  }
  for (const sphere of layout.spheres) {
    if (wifiHidden(sphere.kind, sphere.security, toggles.hidden)) continue
    const screen = screenPoint(camera, sphere, width, height, target)
    if (!screen) continue
    const named = titles.get(sphere.id)?.trim()
    markers.push({
      id: sphere.id,
      x: screen.x,
      y: screen.y,
      text: named || sphere.label,
      color: sphere.color,
    })
  }
  return markers
}

function leaderStroke(color: string): string {
  return /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : '#989ca3'
}

const labelPaint = new WeakMap<HTMLElement, string>()

function placementPaintKey(placements: FieldLabelPlacement[], toggles: ViewToggles): string {
  const parts = [`${toggles.selected ?? ''}|${toggles.hovered ?? ''}`]
  for (const place of placements) {
    const leader = place.leader
    parts.push([
      place.id,
      place.text,
      Math.round(place.left),
      Math.round(place.top),
      Math.round(place.width),
      Math.round(place.height),
      leader ? `${Math.round(leader.x1)},${Math.round(leader.y1)},${Math.round(leader.x2)},${Math.round(leader.y2)}` : '',
      place.color,
    ].join(':'))
  }
  return parts.join(';')
}

function syncLeaders(svg: SVGSVGElement, placements: FieldLabelPlacement[]) {
  const leaders = placements.flatMap((place) => (place.leader ? [place] : []))
  while (svg.childNodes.length < leaders.length) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    line.setAttribute('stroke-width', '1.5')
    line.setAttribute('stroke-linecap', 'round')
    svg.appendChild(line)
  }
  while (svg.childNodes.length > leaders.length) svg.lastChild?.remove()
  leaders.forEach((place, index) => {
    const line = svg.childNodes[index]
    const leader = place.leader
    if (!(line instanceof SVGLineElement) || !leader) return
    setAttr(line, 'x1', String(Math.round(leader.x1)))
    setAttr(line, 'y1', String(Math.round(leader.y1)))
    setAttr(line, 'x2', String(Math.round(leader.x2)))
    setAttr(line, 'y2', String(Math.round(leader.y2)))
    setAttr(line, 'stroke', leaderStroke(place.color))
  })
}

function fieldLeaders(host: HTMLElement): SVGSVGElement {
  const found = host.querySelector(':scope > svg')
  if (found instanceof SVGSVGElement) return found
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'field-leaders')
  svg.setAttribute('aria-hidden', 'true')
  host.prepend(svg)
  return svg
}

function syncFieldLabels(
  host: HTMLElement,
  placements: FieldLabelPlacement[],
  toggles: ViewToggles,
  pills: Map<string, HTMLButtonElement | HTMLSpanElement>,
  onSelect: (id: string) => void,
) {
  const key = `${host.clientWidth}x${host.clientHeight}|${placementPaintKey(placements, toggles)}`
  if (labelPaint.get(host) === key) return
  labelPaint.set(host, key)
  const svg = fieldLeaders(host)
  setAttr(svg, 'width', String(host.clientWidth))
  setAttr(svg, 'height', String(host.clientHeight))
  syncLeaders(svg, placements)

  const live = new Set(placements.map((place) => place.id))
  for (const [id, pill] of pills) {
    if (live.has(id)) continue
    pill.remove()
    pills.delete(id)
  }
  for (const place of placements) {
    const selectable = place.id !== PHONE_ID
    let pill = pills.get(place.id)
    if (!pill) {
      pill = document.createElement(selectable ? 'button' : 'span')
      if (pill instanceof HTMLButtonElement) {
        pill.type = 'button'
        const radioId = place.id
        pill.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          onSelect(radioId)
        })
      }
      pill.className = 'field-label is-placed'
      host.append(pill)
      pills.set(place.id, pill)
    }
    if (pill.textContent !== place.text) pill.textContent = place.text
    const tip = place.width >= FIELD_LABEL_MAX_PX ? place.text : ''
    if (pill.title !== tip) pill.title = tip
    pill.style.left = `${place.left}px`
    pill.style.top = `${place.top}px`
    pill.style.width = `${place.width}px`
    pill.style.height = `${place.height}px`
    const hot = place.id === toggles.selected || place.id === toggles.hovered
    pill.classList.toggle('is-hot', hot)
    if (pill instanceof HTMLButtonElement) {
      pill.setAttribute('aria-pressed', place.id === toggles.selected ? 'true' : 'false')
    }
  }
}

interface FieldContent {
  reach: THREE.InstancedMesh | null
  core: THREE.InstancedMesh | null
  signalLines: Map<string, THREE.Line>
  gpsRing: THREE.Group
  siteRings: THREE.Group
  marker: number
  phoneMark: THREE.Mesh | null
  phoneRadius: number
  pathLines: THREE.Line[]
  bins: { geometry: THREE.BufferGeometry; material: THREE.Material }[]
  objects: THREE.Object3D[]
}

function disposeGroupChildren(group: THREE.Group) {
  for (const child of [...group.children]) {
    group.remove(child)
    disposeDrawn(child)
  }
}

function setRings(content: FieldContent, rings: { gps: OverlayRing[]; sites: OverlayRing[] }) {
  disposeGroupChildren(content.gpsRing)
  disposeGroupChildren(content.siteRings)
  const bins: FieldContent['bins'] = []
  for (const ring of rings.gps) addRing(content.gpsRing, ring, bins)
  for (const ring of rings.sites) addRing(content.siteRings, ring, bins)
}

function addRing(group: THREE.Group, ring: OverlayRing, bins: FieldContent['bins']) {
  if (!Number.isFinite(ring.radiusM) || ring.radiusM <= 0 || ring.radiusM > RING_CAP_M) return
  if (!Number.isFinite(ring.x) || !Number.isFinite(ring.z)) return
  const points: THREE.Vector3[] = []
  const steps = 64
  for (let index = 0; index <= steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2
    points.push(new THREE.Vector3(
      ring.x + Math.cos(angle) * ring.radiusM,
      0.2,
      ring.z + Math.sin(angle) * ring.radiusM,
    ))
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points)
  const material = new THREE.LineBasicMaterial({ color: ring.color })
  bins.push({ geometry, material })
  group.add(new THREE.LineLoop(geometry, material))
}

function disposeLayer(scene: THREE.Scene, layer: { group: THREE.Group; bins: FieldContent['bins'] } | null) {
  if (!layer) return
  scene.remove(layer.group)
  for (const item of layer.bins) {
    item.geometry.dispose()
    item.material.dispose()
  }
}

function fillMarks(rooms: VolumeRoom[]): { group: THREE.Group; bins: FieldContent['bins'] } {
  const group = new THREE.Group()
  const bins: FieldContent['bins'] = []
  for (const room of rooms) {
    for (const mark of room.marks) {
      const markGeometry = new THREE.SphereGeometry(mark.role === 'person' ? 0.35 : 0.22, 12, 8)
      const markMaterial = new THREE.MeshBasicMaterial({ color: mark.role === 'person' ? 0xf5d76e : 0x989ca3 })
      bins.push({ geometry: markGeometry, material: markMaterial })
      const body = new THREE.Mesh(markGeometry, markMaterial)
      body.position.set(mark.x, mark.y, mark.z)
      group.add(body)
    }
  }
  return { group, bins }
}

function fillVolume(
  scene: THREE.Scene,
  layout: VolumeLayout,
  shellGroup: THREE.Object3D | null = null,
  localM = Number.POSITIVE_INFINITY,
): FieldContent {
  const bins: FieldContent['bins'] = []
  const objects: THREE.Object3D[] = []
  const add = (object: THREE.Object3D) => {
    scene.add(object)
    objects.push(object)
    return object
  }
  const marker = markerMeters(layout)
  let reach: THREE.InstancedMesh | null = null
  let core: THREE.InstancedMesh | null = null
  if (layout.spheres.length > 0) {
    const sphereGeometry = new THREE.SphereGeometry(1, 20, 16)
    const reachMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.08, depthWrite: false })
    const coreMaterial = new THREE.MeshBasicMaterial()
    bins.push({ geometry: sphereGeometry, material: reachMaterial }, { geometry: sphereGeometry, material: coreMaterial })
    reach = new THREE.InstancedMesh(sphereGeometry, reachMaterial, layout.spheres.length)
    core = new THREE.InstancedMesh(sphereGeometry, coreMaterial, layout.spheres.length)
    reach.frustumCulled = false
    core.frustumCulled = false
    paintSpheres(reach, layout, (sphere) => Math.max(sphere.radiusM, 0.3))
    paintSpheres(core, layout, () => marker)
    add(reach)
    add(core)
  }
  const pathLines: THREE.Line[] = []
  for (const segment of layout.path) {
    if (segment.points.length < 2) continue
    const geometry = new THREE.BufferGeometry().setFromPoints(segment.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)))
    const material = new THREE.LineBasicMaterial({ color: Number.parseInt(TRAVEL_COLOR[segment.kind].slice(1), 16) })
    bins.push({ geometry, material })
    const line = new THREE.Line(geometry, material)
    pathLines.push(line)
    add(line)
  }
  const signalLines = new Map<string, THREE.Line>()
  for (const edge of layout.edges) {
    const geometry = new THREE.BufferGeometry().setFromPoints(edge.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)))
    const material = new THREE.LineBasicMaterial({ color: 0x3d4046 })
    bins.push({ geometry, material })
    const line = new THREE.Line(geometry, material)
    signalLines.set(edge.id, line)
    add(line)
  }
  for (const plate of layout.plates) {
    const geometry = new THREE.BoxGeometry(plate.widthM, plate.heightM, plate.depthM)
    const edges = new THREE.EdgesGeometry(geometry)
    const material = new THREE.LineBasicMaterial({ color: 0xc6c8cc })
    bins.push({ geometry, material }, { geometry: edges, material })
    const lines = new THREE.LineSegments(edges, material)
    lines.position.set(plate.x, plate.y, plate.z)
    lines.rotation.y = ((90 - plate.bearingDeg) * Math.PI) / 180
    add(lines)
  }
  let phoneMark: THREE.Mesh | null = null
  const phoneRadius = layout.phone ? Math.max(marker * 0.7, 0.8) : 0
  if (layout.phone) {
    const geometry = new THREE.SphereGeometry(phoneRadius, 16, 12)
    const material = new THREE.MeshBasicMaterial({ color: 0xf1f1f2 })
    bins.push({ geometry, material })
    phoneMark = new THREE.Mesh(geometry, material)
    phoneMark.position.set(layout.phone.x, layout.phone.y, layout.phone.z)
    add(phoneMark)
  }
  const gpsRing = new THREE.Group()
  const siteRings = new THREE.Group()
  add(gpsRing)
  add(siteRings)
  const box = contentBox(layout, marker, localM)
  if (shellGroup) {
    shellGroup.updateMatrixWorld(true)
    const shellBox = new THREE.Box3().setFromObject(shellGroup)
    if (!shellBox.isEmpty()) box.union(shellBox)
  }
  const span = box.getSize(new THREE.Vector3())
  const gridSize = Math.max(40, Math.ceil(Math.max(span.x, span.z, 20) / 10) * 10)
  const grid = new THREE.GridHelper(gridSize, Math.min(40, Math.max(4, Math.round(gridSize / 10))), 0x3d4046, 0x25272b)
  const center = box.getCenter(new THREE.Vector3())
  grid.position.set(center.x, 0, center.z)
  add(grid)
  return { reach, core, signalLines, gpsRing, siteRings, marker, phoneMark, phoneRadius, pathLines, bins, objects }
}

function disposeMaterial(material: THREE.Material | THREE.Material[]) {
  if (Array.isArray(material)) {
    for (const item of material) item.dispose()
    return
  }
  material.dispose()
}

function disposeDrawn(object: THREE.Object3D) {
  object.traverse((child) => {
    const drawn = child as THREE.Object3D & {
      geometry?: THREE.BufferGeometry
      material?: THREE.Material | THREE.Material[]
    }
    drawn.geometry?.dispose()
    if (drawn.material) disposeMaterial(drawn.material)
  })
}

function clearVolume(scene: THREE.Scene, content: FieldContent) {
  for (const object of content.objects) {
    scene.remove(object)
    disposeDrawn(object)
  }
  content.reach?.dispose()
  content.core?.dispose()
  for (const item of content.bins) {
    item.geometry.dispose()
    item.material.dispose()
  }
}

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function setMoveKey(keys: MoveKeys, event: KeyboardEvent, down: boolean) {
  if (down && typingTarget(event.target)) return
  if (event.code === 'KeyW' || event.code === 'ArrowUp') keys.forward = down
  else if (event.code === 'KeyS' || event.code === 'ArrowDown') keys.back = down
  else if (event.code === 'KeyA' || event.code === 'ArrowLeft') keys.left = down
  else if (event.code === 'KeyD' || event.code === 'ArrowRight') keys.right = down
  else return
  if (down) event.preventDefault()
}

function clearMoveKeys(keys: MoveKeys) {
  keys.forward = false
  keys.back = false
  keys.left = false
  keys.right = false
}

const slideHeading = new THREE.Vector3()
const slideSide = new THREE.Vector3()
const slideUp = new THREE.Vector3(0, 1, 0)
const slideDelta = new THREE.Vector3()
const markerColor = new THREE.Color()

function slideCamera(camera: THREE.PerspectiveCamera, controls: OrbitControls, keys: MoveKeys, dt: number) {
  const forward = (keys.forward ? 1 : 0) - (keys.back ? 1 : 0)
  const strafe = (keys.right ? 1 : 0) - (keys.left ? 1 : 0)
  if (forward === 0 && strafe === 0) return
  camera.updateMatrixWorld()
  slideSide.setFromMatrixColumn(camera.matrix, 0)
  slideSide.y = 0
  if (slideSide.lengthSq() < 1e-8) slideSide.set(1, 0, 0)
  slideSide.normalize()
  slideHeading.crossVectors(slideUp, slideSide).normalize()
  const distance = camera.position.distanceTo(controls.target)
  const step = Math.max(SLIDE_MPS, distance * SLIDE_DISTANCE) * dt
  slideDelta.set(0, 0, 0)
  slideDelta.addScaledVector(slideHeading, forward * step)
  slideDelta.addScaledVector(slideSide, strafe * step)
  camera.position.add(slideDelta)
  controls.target.add(slideDelta)
}

export const FieldView = memo(function FieldView({
  focusId = null,
  map,
  history,
  heard = [],
  heardDevices = [],
  sites = [],
  preferredSiteId = null,
  siteId = null,
  building = null,
  nameFor,
  nameForGroup,
  draftFor,
  rename,
  onSiteSaved,
  onPlaceSaved,
}: {
  focusId?: string | null
  map: MapState | null
  history?: ScenePing[]
  heard?: NetworkRecord[]
  heardDevices?: DeviceRecord[]
  sites?: SiteRecord[]
  preferredSiteId?: string | null
  siteId?: string | null
  building?: BuildingFootprint | null
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
  onSiteSaved?: (site: SiteRecord) => void
  onPlaceSaved?: () => void
}) {
  const samples = history ?? NO_HISTORY
  const demo = isDemoMode()
  const system = useUnitSystem()
  const host = useRef<HTMLDivElement>(null)
  const graphHost = useRef<HTMLDivElement>(null)
  const labelHost = useRef<HTMLDivElement>(null)
  const stageRef = useRef<{
    camera: THREE.PerspectiveCamera
    orbit: OrbitControls
    center: () => void
    repaint: () => void
    poke: () => void
  } | null>(null)
  const keysRef = useRef<MoveKeys>({ forward: false, back: false, left: false, right: false })
  const viewState = useRef<ViewToggles>({ hidden: new Set(), showReach: false, showGps: true, showSites: true, hovered: null, selected: null })
  const ringsRef = useRef<{ gps: OverlayRing[]; sites: OverlayRing[] }>({ gps: [], sites: [] })
  const frameLocalRef = useRef(30)
  frameLocalRef.current = Math.max(map?.radiusM ?? 0, 30)
  const [selected, setSelected] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<SecurityLabel>>(() => new Set(readRangePref().hidden))
  const [kinds, setKinds] = useState<Set<SignalKind>>(() => new Set(readRangePref().kinds))
  const [motion, setMotion] = useState<Set<MotionFilter>>(() => new Set(readRangePref().motion))
  const [showQuiet, setShowQuiet] = useState(() => readRangePref().showQuiet)
  const [showReach, setShowReach] = useState(() => readRangePref().showReach)
  const [showSites, setShowSites] = useState(() => readRangePref().showSites)
  const [track, setTrack] = useState<TrackFix[]>([])
  const [score, setScore] = useState<AccountScore | null>(null)
  const [scoreNote, setScoreNote] = useState('')
  const [floorText, setFloorText] = useState('')
  const [floorError, setFloorError] = useState('')
  const [floorBusy, setFloorBusy] = useState(false)
  const here = useMemo(() => {
    const anchor = map?.anchor ?? null
    const fallback = activeDevice(map?.phone ?? null, anchor, samples)
    if (!anchor) return fallback
    const rssi = joinedRssi(
      [...(map?.accessPoints ?? []).flatMap((ap) => ap.networks), ...(map?.networks ?? [])],
      anchor.bssid,
    )
    if (rssi == null) return fallback
    const gps = map?.phone?.lat != null && map.phone.lon != null ? { lat: map.phone.lat, lon: map.phone.lon } : null
    return blendedDevice({ lat: anchor.lat, lon: anchor.lon }, gps, rssi) ?? fallback
  }, [map?.phone, map?.anchor, map?.accessPoints, map?.networks, samples])
  const site = useMemo(
    () => siteForRange(sites, map?.anchor?.bssid ?? null, preferredSiteId, here?.lat ?? map?.phone?.lat ?? null, here?.lon ?? map?.phone?.lon ?? null),
    [sites, map?.anchor?.bssid, preferredSiteId, here, map?.phone?.lat, map?.phone?.lon],
  )
  const gathered = useMemo(() => gatheredRadios({
    accessPoints: map?.accessPoints ?? [],
    advertisers: map?.advertisers ?? [],
    cells: map?.cells ?? [],
    heard,
    heardDevices,
    anchor: map?.anchor,
    fixes: map?.fixes ?? {},
    phone: here,
    radiusM: map?.radiusM ?? 0,
    history: samples,
  }), [map, heard, heardDevices, here, samples])
  const visible = useMemo(
    () => gathered.filter((item) => layerVisible({
      layer: item.layer,
      security: item.radio.security,
      mobility: item.mobility,
      broadcasting: item.broadcasting,
      kinds,
      motion,
      showQuiet,
      hidden: NO_HIDDEN,
    })),
    [gathered, kinds, motion, showQuiet],
  )
  const radios = useMemo(() => visible.map((item) => item.radio), [visible])
  const motionCounts = useMemo(() => {
    const counts = { static: 0, moving: 0, quiet: 0 }
    for (const item of gathered) {
      if (item.layer === 'cell') continue
      if (item.mobility === 'static' || item.mobility === 'moving') counts[item.mobility] += 1
      if (!item.broadcasting) counts.quiet += 1
    }
    return counts
  }, [gathered])
  const shell = building ? {
    lat: building.lat,
    lon: building.lon,
    widthM: building.widthM,
    depthM: building.depthM,
    bearingDeg: building.bearingDeg,
  } : null
  const visibleRooms = useMemo(() => (map?.rooms ?? []).filter((room) => roomLayerVisible({
    originKind: room.originKind,
    security: roomSecurity(map, room),
    kinds,
    hidden,
  })), [map, kinds, hidden])
  const layoutBase = useMemo(() => layoutVolume({
    phone: map?.phone ? { ...map.phone, lat: here?.lat ?? null, lon: here?.lon ?? null } : null,
    radios,
    rooms: roomInputs(map, visibleRooms),
    track: track.length > 0 ? trackFromFixes(track) : trackFromHistory(samples),
    siteFloor: site?.floor ?? null,
    storyM: building ? shellStoryM(building) : undefined,
    shell,
    samples,
  }), [map, radios, visibleRooms, samples, track, here, site?.floor, building])
  const computedLayout = useMemo(() => {
    const reachById = new Map<string, number>()
    for (const item of visible) {
      if (item.layer === 'cell' && item.reachM != null) reachById.set(item.radio.id, item.reachM)
    }
    if (reachById.size === 0) return layoutBase
    return {
      ...layoutBase,
      spheres: layoutBase.spheres.map((sphere) => {
        const reach = reachById.get(sphere.id)
        return reach == null ? sphere : { ...sphere, radiusM: reach }
      }),
    }
  }, [layoutBase, visible])
  const sensors = useLocatingSensors()
  const pictured = useMemo(
    () => withLocatingPicture(computedLayout, sensors),
    [computedLayout, sensors],
  )
  const layoutHold = useRef<VolumeLayout | null>(null)
  const shown = useMemo(() => {
    const previous = layoutHold.current
    if (previous && volumePoseHolds(previous, pictured)) return previous
    layoutHold.current = pictured
    return pictured
  }, [pictured])
  const shownRef = useRef(shown)
  shownRef.current = shown
  useScrollToSearch(focusId)
  useEffect(() => {
    if (!focusId) return
    const item = gathered.find((entry) => entry.radio.id === focusId)
    if (item) {
      setKinds((current) => current.has(item.layer) ? current : new Set<SignalKind>([...current, item.layer]))
      if (item.layer === 'wifi') {
        const security = item.radio.security
        setHidden((current) => current.has(security) ? new Set([...current].filter((label) => label !== security)) : current)
      }
    }
    if (item?.mobility === 'static' || item?.mobility === 'moving') {
      const kind = item.mobility
      setMotion((current) => current.has(kind) ? current : new Set<MotionFilter>([...current, kind]))
    }
    if (item) setShowQuiet(!item.broadcasting)
    if (shownRef.current.spheres.some((sphere) => sphere.id === focusId)) setSelected(focusId)
  }, [focusId, shown, gathered])
  viewState.current = {
    hidden,
    showReach,
    showGps: kinds.has('gps'),
    showSites,
    hovered: viewState.current.hovered,
    selected,
  }
  const titles = useMemo(() => {
    const names = new Map<string, string>()
    const byId = new Map(gathered.map((item) => [item.radio.id, item]))
    for (const sphere of shown.spheres) {
      const ap = map?.accessPoints.find((item) => item.id === sphere.id)
      const base = ap ? nameForGroup(labelIds(ap), ap.label) : sphere.label
      const item = byId.get(sphere.id)
      const marks = item ? quietMarks(item, map, site) : []
      const named = item ? quietLabel(base, item.broadcasting, item.lastSeen) : base
      names.set(sphere.id, marks.length > 0 ? `${named} · ${marks.map((mark) => mark.tag).join(' · ')}` : named)
    }
    return names
  }, [shown, map, nameForGroup, gathered, site])
  const titlesRef = useRef(titles)
  titlesRef.current = titles
  const securityCounts = useMemo(() => {
    const counts = new Map<SecurityLabel, number>()
    for (const item of gathered) {
      if (item.layer !== 'wifi') continue
      if (!radioVisible({ mobility: item.mobility, broadcasting: item.broadcasting, motion, showQuiet })) continue
      counts.set(item.radio.security, (counts.get(item.radio.security) ?? 0) + 1)
    }
    return counts
  }, [gathered, motion, showQuiet])
  const catalogSecurities = useMemo(
    () => securitiesInCatalog((map?.accessPoints ?? []).map((ap) => ap.best.security)),
    [map?.accessPoints],
  )
  const matched = shown.spheres.some((sphere) => !wifiHidden(sphere.kind, sphere.security, hidden))
  const picked = shown.spheres.find((sphere) => sphere.id === selected && !wifiHidden(sphere.kind, sphere.security, hidden)) ?? null
  const pickedAp = map?.accessPoints.find((ap) => ap.id === picked?.id) ?? null
  const title = pickedAp ? nameForGroup(labelIds(pickedAp), pickedAp.label) : picked?.label ?? ''
  const pickedEntry = visible.find((item) => item.radio.id === picked?.id) ?? null
  const pickedVenue = uniquePlacePin(
    pickedAp?.networks.flatMap((network) => (network.hidden || !network.ssid ? [] : [network.ssid])) ?? [],
    currentBusinesses(site ?? {}),
  )
  const pickedMarks = pickedEntry ? quietMarks(pickedEntry, map, site) : []
  const pickedMobility = pickedEntry?.mobility

  useEffect(() => {
    if (demo || !offsiteSync()) {
      setTrack([])
      setScore(null)
      setScoreNote('')
      return
    }
    let stop = false
    setScoreNote('')
    if (siteId) {
      void api.track(siteId).then((fixes) => {
        if (!stop) setTrack(fixes)
      }).catch((reason: unknown) => {
        if (!stop) logError(errorText(reason, 'The track could not be loaded'))
      })
    } else {
      setTrack([])
    }
    void api.score().then((next) => {
      if (!stop) setScore(next)
    }).catch((reason: unknown) => {
      if (!stop) {
        setScoreNote('Score unavailable')
        logError(errorText(reason, 'Score unavailable'))
      }
    })
    return () => {
      stop = true
    }
  }, [demo, siteId])

  const empty = !shown.phone && gathered.length === 0
  useEffect(() => {
    writeRangeFilters({
      hidden: [...hidden],
      kinds: [...kinds],
      motion: [...motion],
      showQuiet,
      showReach,
      showSites,
    })
  }, [hidden, kinds, motion, showQuiet, showReach, showSites])
  useEffect(() => {
    const canvasHost = host.current
    if (!canvasHost || empty) return
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setClearColor(0x111214, 1)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    canvasHost.replaceChildren(renderer.domElement)
    renderer.domElement.className = 'field-canvas'
    renderer.domElement.setAttribute('aria-label', 'Signal volume')
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.target.set(0, 0, 0)
    let poseDirtyAt = 0
    let poseReady = false
    const rememberPose = () => rememberRangeCamera(camera, controls, shownRef.current, frameLocalRef.current)
    const markPose = () => {
      if (poseReady) poseDirtyAt = performance.now()
    }
    controls.addEventListener('change', markPose)
    controls.addEventListener('end', rememberPose)
    controls.addEventListener('start', wake)
    // OrbitControls cancels wheel events to zoom. Stop that unless the user is
    // pinching or holding Ctrl/Cmd, so the page behind the volume can scroll.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return
      event.stopImmediatePropagation()
    }
    renderer.domElement.addEventListener('wheel', onWheel, { capture: true, passive: true })
    const dummy = new THREE.Object3D()
    const shells: { marks: { group: THREE.Group; bins: FieldContent['bins'] } | null } = {
      marks: null,
    }
    let markKey = ''
    const placeMarks = () => {
      const next = markSignature(shownRef.current)
      if (next === markKey && shells.marks) return
      markKey = next
      disposeLayer(scene, shells.marks)
      shells.marks = fillMarks(shownRef.current.rooms)
      scene.add(shells.marks.group)
    }
    let content = fillVolume(scene, shownRef.current, null, frameLocalRef.current)
    let volumeKey = volumeStructure(shownRef.current)
    let graph: Core | null = null
    let graphNodes = ''
    let sceneDirty = true
    let visibilityDirty = true
    let frame = 0
    let stopped = false
    let last = performance.now()
    const pills = new Map<string, HTMLButtonElement | HTMLSpanElement>()
    const labelPoint = new THREE.Vector3()
    let overlayKey = ''
    function overlaySignature(): string {
      const rect = renderer.domElement.getBoundingClientRect()
      const layout = shownRef.current
      const pose = cameraPaintKey(camera, rect.width, rect.height)
      let body = ''
      if (layout.phone) body += `${Math.round(layout.phone.x * 2)},${Math.round(layout.phone.y * 2)},${Math.round(layout.phone.z * 2)}`
      for (const sphere of layout.spheres) {
        body += `|${sphere.id}:${Math.round(sphere.x * 2)}:${Math.round(sphere.y * 2)}:${Math.round(sphere.z * 2)}`
      }
      let names = ''
      for (const [id, name] of titlesRef.current) names += `${id}=${name}\n`
      return `${pose}\n${body}\n${names}`
    }
    function drawOverlays() {
      const rect = renderer.domElement.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      if (graph) paintGraph(graph, camera, shownRef.current, viewState.current, rect.width, rect.height)
      const names = labelHost.current
      if (!names) return
      const markers = visibleFieldMarkers(camera, shownRef.current, titlesRef.current, viewState.current, rect.width, rect.height, labelPoint)
      syncFieldLabels(
        names,
        placeFieldLabels(markers, { width: rect.width, height: rect.height, margin: 8 }),
        viewState.current,
        pills,
        choose,
      )
    }
    function tick() {
      if (stopped) return
      const now = performance.now()
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const sliding = keysRef.current.forward || keysRef.current.back || keysRef.current.left || keysRef.current.right
      if (sliding) slideCamera(camera, controls, keysRef.current, dt)
      const orbiting = controls.update()
      if (poseDirtyAt && now - poseDirtyAt > 300) {
        poseDirtyAt = 0
        rememberPose()
      }
      if (sliding || orbiting || sceneDirty) {
        const nextOverlay = overlaySignature()
        if (nextOverlay !== overlayKey) {
          drawOverlays()
          overlayKey = nextOverlay
        }
        if (visibilityDirty) applyVisibility()
        renderer.render(scene, camera)
        sceneDirty = false
        visibilityDirty = false
      }
      frame = sliding || orbiting ? window.requestAnimationFrame(tick) : 0
    }
    function wake() {
      if (stopped || frame) return
      last = performance.now()
      frame = window.requestAnimationFrame(tick)
    }
    function poke() {
      sceneDirty = true
      visibilityDirty = true
      wake()
    }
    const repaint = () => {
      const layout = shownRef.current
      const structure = volumeStructure(layout)
      const nodes = nodeSetKey(layout)
      if (structure === volumeKey && poseVolume(content, layout)) {
        placeMarks()
        setRings(content, ringsRef.current)
      } else {
        clearVolume(scene, content)
        placeMarks()
        content = fillVolume(scene, layout, null, frameLocalRef.current)
        setRings(content, ringsRef.current)
        volumeKey = structure
      }
      if (nodes !== graphNodes) {
        graph?.destroy()
        graphHost.current?.replaceChildren()
        graph = mountGraph(graphHost.current, layout)
        graphNodes = nodes
      }
      poke()
    }
    const resize = () => {
      const width = canvasHost.clientWidth
      const height = canvasHost.clientHeight
      if (width < 1 || height < 1) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
      sceneDirty = true
      wake()
    }
    resize()
    const applyVisibility = () => {
      const toggles = viewState.current
      const model = shownRef.current
      if (content.reach) content.reach.visible = toggles.showReach
      content.gpsRing.visible = toggles.showGps
      content.siteRings.visible = toggles.showSites
      model.spheres.forEach((sphere, index) => {
        const visible = !wifiHidden(sphere.kind, sphere.security, toggles.hidden)
        const line = content.signalLines.get(sphere.id)
        if (line) line.visible = visible
        if (!content.reach || !content.core) return
        dummy.position.set(sphere.x, sphere.y, sphere.z)
        dummy.scale.setScalar(visible ? Math.max(sphere.radiusM, 0.3) : 0)
        dummy.updateMatrix()
        content.reach.setMatrixAt(index, dummy.matrix)
        dummy.scale.setScalar(visible ? (sphere.id === toggles.selected ? content.marker * 1.5 : content.marker) : 0)
        dummy.updateMatrix()
        content.core.setMatrixAt(index, dummy.matrix)
        markerColor.set(sphere.id === toggles.selected ? SELECTED_COLOR : sphere.color)
        content.core.setColorAt(index, markerColor)
        content.reach.setColorAt(index, markerColor)
      })
      if (content.reach && content.core) {
        content.reach.instanceMatrix.needsUpdate = true
        content.core.instanceMatrix.needsUpdate = true
        if (content.reach.instanceColor) content.reach.instanceColor.needsUpdate = true
        if (content.core.instanceColor) content.core.instanceColor.needsUpdate = true
      }
    }
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const projected = new THREE.Vector3()
    let downX = 0
    let downY = 0
    const pickId = (event: PointerEvent): string | null => {
      const rect = renderer.domElement.getBoundingClientRect()
      if (rect.width < 1 || rect.height < 1) return null
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hiddenNow = viewState.current.hidden
      const hits = content.core && content.reach ? raycaster.intersectObjects([content.core, content.reach], false) : []
      for (const hit of hits) {
        if (hit.instanceId == null) continue
        const sphere = shownRef.current.spheres[hit.instanceId]
        if (sphere && !wifiHidden(sphere.kind, sphere.security, hiddenNow)) return sphere.id
      }
      let nearest: { id: string; distance: number } | null = null
      for (const sphere of shownRef.current.spheres) {
        if (wifiHidden(sphere.kind, sphere.security, hiddenNow)) continue
        projected.set(sphere.x, sphere.y, sphere.z).project(camera)
        if (projected.z < -1 || projected.z > 1) continue
        const sx = (projected.x * 0.5 + 0.5) * rect.width
        const sy = (-projected.y * 0.5 + 0.5) * rect.height
        const distance = Math.hypot(event.clientX - rect.left - sx, event.clientY - rect.top - sy)
        if (!nearest || distance < nearest.distance) nearest = { id: sphere.id, distance }
      }
      return nearest && nearest.distance <= 40 ? nearest.id : null
    }
    const remember = (patch: Partial<ViewToggles>) => {
      viewState.current = { ...viewState.current, ...patch }
    }
    const onDown = (event: PointerEvent) => {
      downX = event.clientX
      downY = event.clientY
    }
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) return
      const id = pickId(event)
      if (id === viewState.current.hovered) return
      remember({ hovered: id })
      sceneDirty = true
      wake()
    }
    const onUp = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 4) return
      const id = pickId(event)
      if (id === viewState.current.selected) return
      remember({ selected: id })
      setSelected(id)
    }
    const onLeave = (event: PointerEvent) => {
      if (event.buttons !== 0) return
      if (viewState.current.hovered == null) return
      remember({ hovered: null })
      sceneDirty = true
      wake()
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointermove', onMove)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointerleave', onLeave)
    stageRef.current = {
      camera,
      orbit: controls,
      center: () => {
        const model = shownRef.current
        frameCamera(camera, controls, model, markerMeters(model), null, frameLocalRef.current)
        sceneDirty = true
        wake()
      },
      repaint,
      poke,
    }
    repaint()
    frameCamera(camera, controls, shownRef.current, content.marker, null, frameLocalRef.current)
    const savedPose = readRangePref().camera
    if (savedPose) applyRangeCamera(camera, controls, savedPose)
    poseReady = true
    const moveCode = (code: string) => code === 'KeyW' || code === 'ArrowUp' || code === 'KeyS' || code === 'ArrowDown' || code === 'KeyA' || code === 'ArrowLeft' || code === 'KeyD' || code === 'ArrowRight'
    const onKeyDown = (event: KeyboardEvent) => {
      setMoveKey(keysRef.current, event, true)
      if (keysRef.current.forward || keysRef.current.back || keysRef.current.left || keysRef.current.right) wake()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      const moving = moveCode(event.code)
      setMoveKey(keysRef.current, event, false)
      if (moving) rememberPose()
    }
    const onBlur = () => {
      const moving = keysRef.current.forward || keysRef.current.back || keysRef.current.left || keysRef.current.right
      clearMoveKeys(keysRef.current)
      if (moving) rememberPose()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    const observer = new ResizeObserver(resize)
    observer.observe(canvasHost)
    const labels = labelHost.current
    const choose = (id: string) => {
      if (id === PHONE_ID) return
      if (!shownRef.current.spheres.some((sphere) => sphere.id === id)) return
      if (id === viewState.current.selected) return
      remember({ selected: id })
      setSelected(id)
    }
    return () => {
      stopped = true
      window.cancelAnimationFrame(frame)
      rememberPose()
      controls.removeEventListener('change', markPose)
      controls.removeEventListener('end', rememberPose)
      controls.removeEventListener('start', wake)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      renderer.domElement.removeEventListener('wheel', onWheel, { capture: true })
      stageRef.current = null
      controls.dispose()
      graph?.destroy()
      graphHost.current?.replaceChildren()
      labels?.replaceChildren()
      pills.clear()
      disposeLayer(scene, shells.marks)
      clearVolume(scene, content)
      renderer.forceContextLoss()
      renderer.dispose()
      canvasHost.replaceChildren()
    }
  }, [empty])
  const siteAreas = useMemo(() => radioAreas(sites), [sites])
  ringsRef.current = overlayRings(shown, map?.radiusM ?? 0, siteAreas)
  useEffect(() => {
    if (empty) return
    stageRef.current?.repaint()
  }, [shown, empty, siteAreas, map?.radiusM])
  useEffect(() => {
    stageRef.current?.poke()
  }, [hidden, showReach, showSites, kinds, selected, titles])

  function centerDevice() {
    const stage = stageRef.current
    if (!stage) return
    stage.center()
    rememberRangeCamera(stage.camera, stage.orbit, shownRef.current, frameLocalRef.current)
  }

  function toggleKind(kind: SignalKind) {
    setKinds((current) => {
      const next = new Set(current)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  function toggleMotion(kind: MotionFilter) {
    setMotion((current) => {
      const next = new Set(current)
      if (next.has(kind)) next.delete(kind)
      else next.add(kind)
      return next
    })
  }

  function toggleSecurity(label: SecurityLabel) {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  async function saveFloor(event: FormEvent) {
    event.preventDefault()
    if (!site || demo) return
    const level = parseSiteFloor(floorText)
    if (level == null) {
      setFloorError('Enter a whole number from 1 to 200.')
      return
    }
    const draft = asSiteDraft({
      name: site.name,
      boundary: site.boundary,
      claims: site.claims,
      walkEveryDays: site.walkEveryDays,
      floor: level,
    })
    if (!draft) {
      setFloorError('Enter a whole number from 1 to 200.')
      return
    }
    setFloorBusy(true)
    setFloorError('')
    try {
      const saved = await api.updateSite(site.id, draft)
      onSiteSaved?.(saved)
    } catch (reason: unknown) {
      setFloorError(reason instanceof Error ? reason.message : 'The floor could not be saved')
    } finally {
      setFloorBusy(false)
    }
  }

  const floorLevel = parseSiteFloor(floorText)

  return (
    <div className="panel fill-view">
      <ScoreStrip score={score} demo={demo} note={scoreNote} />
      {site && site.floor == null && (
        <form className="floor-ask" onSubmit={(event) => void saveFloor(event)}>
          <label>
            Which floor are you on?
            <input
              aria-label="Floor"
              type="number"
              min={1}
              max={200}
              step={1}
              value={floorText}
              onChange={(event) => setFloorText(event.target.value)}
            />
          </label>
          <button type="submit" disabled={demo || floorBusy || floorLevel == null}>{floorBusy ? 'Saving…' : 'Save floor'}</button>
          {floorError && <p className="warn">{floorError}</p>}
        </form>
      )}
      {!site && <p className="note">Choose the floor when you save the site.</p>}
      <div className="field-toolbar">
        {!empty && <button type="button" onClick={centerDevice}>Center</button>}
        <ViewFilterBar
          kinds={kinds}
          onToggleKind={toggleKind}
          showSites={showSites}
          onToggleSites={() => setShowSites((current) => !current)}
          motion={motion}
          motionCounts={motionCounts}
          onToggleMotion={toggleMotion}
          showQuiet={showQuiet}
          quietCount={motionCounts.quiet}
          onToggleQuiet={() => setShowQuiet((current) => !current)}
          showReach={showReach}
          onToggleReach={() => setShowReach((current) => !current)}
          securities={catalogSecurities.map((label) => ({ label, count: securityCounts.get(label) ?? 0 }))}
          hidden={hidden}
          onToggleSecurity={toggleSecurity}
        />
      </div>
      {empty ? (
        <p className="note">No signals in range yet.</p>
      ) : (
        <>
          <div className="field-stage">
            <div className="field-canvas-host" ref={host} />
            <div className="field-graph" ref={graphHost} />
            <div className="field-labels" ref={labelHost} />
            {!matched && <p className="note field-filter-note">{showQuiet ? 'No radios have left the sweep.' : 'No access points match this filter.'}</p>}
            {picked && (
              <aside className="field-card" data-search-id={picked.id}>
                <h3>{title}</h3>
                <p>{picked.kind === 'bluetooth' ? 'Bluetooth' : picked.kind === 'cell' ? 'Cell' : picked.security} · {picked.rssi} dBm{picked.floor != null && !pickedVenue ? ` · Floor ${picked.floor}` : ''} · {pickedMobility === 'moving' ? 'Moving' : pickedMobility === 'static' ? 'Static' : 'Unclassified'}</p>
                <p>{formatFixedLength(pickedEntry?.reachM ?? picked.radiusM, system)} reach</p>
                {pickedEntry && !pickedEntry.broadcasting && pickedEntry.firstSeen && <p>First seen {new Date(pickedEntry.firstSeen).toLocaleString()}</p>}
                {pickedEntry?.lastSeen && <p>Last seen {new Date(pickedEntry.lastSeen).toLocaleString()}</p>}
                {pickedEntry && !pickedEntry.broadcasting && pickedEntry.seenCount > 0 && <p>Heard {pickedEntry.seenCount} time{pickedEntry.seenCount === 1 ? '' : 's'}</p>}
                {pickedMarks.map((mark) => <p className="warn" key={mark.tag}>{mark.detail}</p>)}
              </aside>
            )}
          </div>
          <RadioDetail
            map={map}
            pinKey={picked?.id ?? null}
            mobility={pickedMobility === 'moving' || pickedMobility === 'static' ? pickedMobility : 'static'}
            sites={sites}
            siteId={siteId}
            onPlaceSaved={onPlaceSaved}
            nameFor={nameFor}
            nameForGroup={nameForGroup}
            draftFor={draftFor}
            rename={rename}
            quietAdvertiserSeen={pickedEntry?.layer === 'bluetooth' ? pickedEntry.lastSeen : null}
            quietFacts={pickedEntry && !pickedEntry.broadcasting ? {
              firstSeen: pickedEntry.firstSeen,
              lastSeen: pickedEntry.lastSeen,
              heard: pickedEntry.seenCount,
              marks: pickedMarks,
            } : null}
          />
        </>
      )}
      <ul className="legend">
        {sensors >= MIN_LOCATING_SENSORS && <li><i style={{ background: TRAVEL_COLOR.walk }} />Walk</li>}
        <li><i style={{ background: TRAVEL_COLOR.drive }} />Drive</li>
        <li><i style={{ background: TRAVEL_COLOR.fly }} />Fly</li>
        {sensors >= MIN_LOCATING_SENSORS && <li><i style={{ background: TRAVEL_COLOR.still }} />Still</li>}
        {sensors >= MIN_LOCATING_SENSORS && <li><i style={{ background: '#f5d76e' }} />Person</li>}
        {sensors >= MIN_LOCATING_SENSORS && <li><i style={{ background: '#989ca3' }} />Object</li>}
      </ul>
      {sensors < MIN_LOCATING_SENSORS && (
        <p className="note">Walk, still, people, and objects need 3 connected sensors. {sensors} connected.</p>
      )}
    </div>
  )
})
