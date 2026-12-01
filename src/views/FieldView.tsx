import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import cytoscape, { type Core } from 'cytoscape'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js'
import { labelIds, onlyHeard } from '../../shared/accessPoints'
import { shellStoryM, type BuildingFootprint } from '../../shared/building'
import { eastNorthMeters } from '../../shared/height'
import { AWARD_LABEL, titleProgress, type AccountScore } from '../../shared/score'
import type { TrackFix } from '../../shared/replay'
import { activeDevice, PHONE_ID } from '../../shared/rangeLayout'
import { asSiteDraft, parseSiteFloor, pointInSite, SECURITY_LABELS, siteClaimingBssid, type SiteRecord } from '../../shared/sites'
import { SIGNAL_COLORS } from '../../shared/sources'
import { layoutVolume, radioPoint, type VolumeLayout, type VolumeMarkInput, type VolumeOrigin, type VolumeRadio, type VolumeRoom, type VolumeRoomInput, type VolumeSphere } from '../../shared/volume'
import type { TravelKind, TravelSample } from '../../shared/travel'
import type { DeviceRecord, MotionKind, NetworkRecord, ScenePing, SecurityLabel } from '../../shared/types'
import { api } from '../api'
import { isDemoMode } from '../demo'
import { sessionToken } from '../session'
import { useScrollToSearch } from '../searchFocus'
import { SECURITY_COLORS, type MapState } from '../types'

const NO_HISTORY: ScenePing[] = []
const CORE_MIN_M = 1.2
const CORE_MAX_M = 2.5
const EYE_M = 1.6
const WALK_MPS = 3.2
const AHEAD_DOT = 0.85
const AHEAD_M = 4
const PERSON_MOTION = new Set<MotionKind>(['approaching', 'receding', 'body shadow', 'person or vehicle'])
const PLAY_MS = 600

const TRAVEL_COLOR: Record<TravelKind, string> = {
  still: '#989ca3',
  walk: '#3cbf8f',
  drive: '#3d8bfd',
  fly: '#8b6cf0',
}

interface ViewToggles {
  hidden: Set<SecurityLabel>
  showReach: boolean
  hovered: string | null
  selected: string | null
  walking: boolean
}

interface WalkKeys {
  forward: boolean
  back: boolean
  left: boolean
  right: boolean
}

function heardRadios(input: {
  accessPoints: MapState['accessPoints']
  advertisers: MapState['advertisers']
  heard: NetworkRecord[]
  heardDevices: DeviceRecord[]
  anchor: MapState['anchor']
  fixes: NonNullable<MapState['fixes']>
}): VolumeRadio[] {
  const heardKeys = [
    ...input.heard.map((network) => network.bssid),
    ...Object.keys(input.fixes).flatMap((key) => (key.startsWith('wifi:') ? [key.slice(5)] : [])),
  ]
  const heardAps = onlyHeard(input.accessPoints, heardKeys)
  const joined = input.anchor
    ? input.accessPoints.find((ap) => ap.networks.some((network) => network.bssid.toLowerCase() === input.anchor?.bssid.toLowerCase()))
    : undefined
  const aps = joined && !heardAps.some((ap) => ap.id === joined.id) ? [...heardAps, joined] : heardAps
  const groups = onlyHeard(input.advertisers, input.heardDevices.map((device) => device.address))
  const anchor = input.anchor ? { bssid: input.anchor.bssid, lat: input.anchor.lat, lon: input.anchor.lon } : null
  const radios: VolumeRadio[] = aps.map((ap) => {
    const addresses = ap.networks.map((network) => network.bssid)
    const point = radioPoint({
      kind: 'wifi',
      addresses,
      anchor,
      fixes: input.fixes,
      spots: ap.networks.map((network) => ({ lat: network.bestLat, lon: network.bestLon, rssi: network.bestRssi })),
    })
    const joinedHere = Boolean(anchor && addresses.some((address) => address.toLowerCase() === anchor.bssid.toLowerCase()))
    return {
      id: ap.id,
      label: ap.label,
      rssi: ap.best.bestRssi,
      security: ap.best.security,
      lat: point?.lat ?? null,
      lon: point?.lon ?? null,
      altitudeM: ap.best.bestAltitudeM,
      verticalAccuracyM: ap.best.bestVerticalAccuracyM,
      relativeM: ap.best.bestRelativeM,
      color: joinedHere ? SIGNAL_COLORS.gps : SIGNAL_COLORS.wifi,
      kind: 'wifi',
    }
  })
  if (anchor && !radios.some((radio) => radio.kind === 'wifi' && radio.color === SIGNAL_COLORS.gps)) {
    radios.push({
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
    })
  }
  for (const group of groups) {
    const addresses = group.devices.map((device) => device.address)
    const point = radioPoint({
      kind: 'bluetooth',
      addresses,
      anchor: null,
      fixes: input.fixes,
      spots: group.devices.map((device) => ({ lat: device.bestLat, lon: device.bestLon, rssi: device.bestRssi })),
    })
    radios.push({
      id: `bluetooth:${group.id}`,
      label: group.label,
      rssi: group.best.bestRssi,
      security: 'open',
      lat: point?.lat ?? null,
      lon: point?.lon ?? null,
      altitudeM: group.best.bestAltitudeM,
      verticalAccuracyM: group.best.bestVerticalAccuracyM,
      relativeM: group.best.bestRelativeM,
      color: SIGNAL_COLORS.bluetooth,
      kind: 'bluetooth',
    })
  }
  return radios
}

function radiosFromHistory(prefix: ScenePing[], map: MapState | null): VolumeRadio[] {
  const wifi = new Map<string, { rssi: number; ssid: string }>()
  const bluetooth = new Map<string, { rssi: number; name: string | null }>()
  for (const ping of prefix) {
    for (const network of ping.networks) wifi.set(network.bssid.toLowerCase(), { rssi: network.rssi, ssid: network.ssid })
    for (const device of ping.devices) bluetooth.set(device.address.toLowerCase(), { rssi: device.rssi, name: device.name })
  }
  const radios: VolumeRadio[] = []
  for (const [bssid, heard] of wifi) {
    const ap = map?.accessPoints.find((item) => item.networks.some((network) => network.bssid.toLowerCase() === bssid))
    radios.push({
      id: ap?.id ?? `wifi:${bssid}`,
      label: ap?.label || heard.ssid || bssid,
      rssi: heard.rssi,
      security: ap?.best.security ?? 'wpa2',
      lat: null,
      lon: null,
      altitudeM: ap?.best.bestAltitudeM ?? null,
      verticalAccuracyM: ap?.best.bestVerticalAccuracyM ?? null,
      relativeM: ap?.best.bestRelativeM ?? null,
      color: SIGNAL_COLORS.wifi,
      kind: 'wifi',
    })
  }
  for (const [address, heard] of bluetooth) {
    radios.push({
      id: `bluetooth:${address}`,
      label: heard.name?.trim() || address,
      rssi: heard.rssi,
      security: 'open',
      lat: null,
      lon: null,
      altitudeM: null,
      verticalAccuracyM: null,
      relativeM: null,
      color: SIGNAL_COLORS.bluetooth,
      kind: 'bluetooth',
    })
  }
  return radios
}

function siteForRange(
  sites: SiteRecord[],
  anchorBssid: string | null,
  preferredSiteId: string | null,
  lat: number | null,
  lon: number | null,
): SiteRecord | null {
  if (anchorBssid) {
    const claimed = siteClaimingBssid(sites, anchorBssid)
    if (claimed) return claimed
  }
  if (preferredSiteId) {
    const preferred = sites.find((site) => site.id === preferredSiteId)
    if (preferred) return preferred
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
      enclosure: room.enclosure,
      walls: room.walls,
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

function distanceText(meters: number): string {
  const value = Number.isFinite(meters) ? meters : 0
  if (value < 1000) return `${Math.round(value)} m`
  return `${(value / 1000).toFixed(1)} km`
}

function ScoreStrip({ score, demo, note }: { score: AccountScore | null; demo: boolean; note: string }) {
  if (demo) return <p className="score-strip">Demo keeps no score.</p>
  if (note) return <p className="score-strip">{note}</p>
  if (!score) return null
  const remaining = score.nextTitle != null && score.nextPoints != null ? score.nextPoints - score.points : null
  const recent = score.recent ?? []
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
        Walk {distanceText(score.walkM)} · Drive {distanceText(score.driveM)} · Fly {distanceText(score.flyM)}
      </p>
      {recent.length > 0 && (
        <ul className="score-awards">
          {recent.map((event, index) => (
            <li key={`${event.createdAt}:${event.kind}:${index}`}>
              <span>{AWARD_LABEL[event.kind]}</span>
              <span>{event.points}</span>
            </li>
          ))}
        </ul>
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

function contentBox(layout: VolumeLayout, markerM: number): THREE.Box3 {
  const box = new THREE.Box3()
  const include = (x: number, y: number, z: number, radius = 0) => {
    box.expandByPoint(new THREE.Vector3(x - radius, y - radius, z - radius))
    box.expandByPoint(new THREE.Vector3(x + radius, y + radius, z + radius))
  }
  for (const sphere of layout.spheres) include(sphere.x, sphere.y, sphere.z, markerM)
  for (const room of layout.rooms) include(room.x, room.y, room.z, Math.max(room.widthM, room.depthM) / 2)
  for (const plate of layout.plates) include(plate.x, plate.y, plate.z, Math.max(plate.widthM, plate.depthM, plate.heightM) / 2)
  for (const edge of layout.edges) {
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
) {
  const box = contentBox(layout, markerM)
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

function mountGraph(host: HTMLElement | null, layout: VolumeLayout, titles: Map<string, string>): Core | null {
  if (!host) return null
  host.replaceChildren()
  const elements: cytoscape.ElementDefinition[] = []
  if (layout.phone) {
    elements.push({ data: { id: PHONE_ID, label: 'This device', color: SIGNAL_COLORS.gps, size: 16 } })
  }
  for (const sphere of layout.spheres) {
    elements.push({
      data: {
        id: sphere.id,
        label: titles.get(sphere.id) ?? sphere.label,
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
          label: 'data(label)',
          'background-color': 'data(color)',
          color: '#f1f1f2',
          'font-size': 11,
          'text-valign': 'bottom',
          'text-margin-y': 6,
          width: 'data(size)',
          height: 'data(size)',
          'text-outline-width': 2,
          'text-outline-color': '#111214',
        },
      },
      {
        selector: 'node.selected',
        style: {
          'border-width': 3,
          'border-color': '#f1f1f2',
        },
      },
      {
        selector: 'node.hot',
        style: {
          width: 28,
          height: 28,
          'border-width': 3,
          'border-color': '#f5d76e',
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
  hotIds: Set<string>,
  width: number,
  height: number,
) {
  graph.resize()
  graph.zoom(1)
  graph.pan({ x: 0, y: 0 })
  const projected = new THREE.Vector3()
  const shown = (id: string) => {
    if (id === PHONE_ID) return layout.phone != null
    const sphere = layout.spheres.find((item) => item.id === id)
    if (!sphere) return false
    return sphere.kind === 'bluetooth' || !toggles.hidden.has(sphere.security)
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
    node.toggleClass('hot', hotIds.has(id))
  }
  if (layout.phone) placeNode(PHONE_ID, layout.phone)
  for (const sphere of layout.spheres) placeNode(sphere.id, sphere)
  graph.edges().forEach((edge) => {
    const visible = edge.source().style('display') !== 'none' && edge.target().style('display') !== 'none'
    edge.style('display', visible ? 'element' : 'none')
  })
}

interface FieldContent {
  reach: THREE.InstancedMesh | null
  core: THREE.InstancedMesh | null
  signalLines: Map<string, THREE.Line>
  marker: number
  eyeY: number
  bins: { geometry: THREE.BufferGeometry; material: THREE.Material }[]
  objects: THREE.Object3D[]
}

function structureSignature(rooms: VolumeRoomInput[], siteFloor: number | null, storyM: number, bearingDeg: number): string {
  const shells = rooms.map((room) => [
    room.id,
    room.enclosure ?? 'room',
    room.lat ?? '',
    room.lon ?? '',
    room.widthM,
    room.depthM,
    ...(room.walls ?? []).map((wall) => [wall.id, wall.lat, wall.lon, wall.bearingDeg, wall.lengthM].join(':')),
  ].join('|'))
  return [siteFloor ?? '', storyM, bearingDeg, ...shells].join('\n')
}

function originShift(from: VolumeOrigin | null, to: VolumeOrigin | null): THREE.Vector3 {
  if (!from || !to) return new THREE.Vector3()
  const { east, north } = eastNorthMeters(to.lat, to.lon, from.lat, from.lon)
  return new THREE.Vector3(east, 0, -north)
}

interface StructureLayer {
  key: string
  origin: VolumeOrigin | null
  group: THREE.Group
  bins: FieldContent['bins']
}

function disposeLayer(scene: THREE.Scene, layer: { group: THREE.Group; bins: FieldContent['bins'] } | null) {
  if (!layer) return
  scene.remove(layer.group)
  for (const item of layer.bins) {
    item.geometry.dispose()
    item.material.dispose()
  }
}

function fillStructure(rooms: VolumeRoom[]): { group: THREE.Group; bins: FieldContent['bins'] } {
  const group = new THREE.Group()
  const bins: FieldContent['bins'] = []
  for (const room of rooms) {
    const shade = roomShade(room.enclosure)
    const geometry = new THREE.BoxGeometry(room.widthM, room.heightM, room.depthM)
    const fill = new THREE.MeshBasicMaterial({ color: shade.color, transparent: true, opacity: shade.opacity, depthWrite: false, side: THREE.DoubleSide })
    const shell = new THREE.Mesh(geometry, fill)
    shell.position.set(room.x, room.y, room.z)
    shell.rotation.y = ((90 - room.bearingDeg) * Math.PI) / 180
    group.add(shell)
    const edges = new THREE.EdgesGeometry(geometry)
    const wire = new THREE.LineBasicMaterial({ color: shade.color })
    bins.push({ geometry, material: fill }, { geometry: edges, material: wire })
    const lines = new THREE.LineSegments(edges, wire)
    lines.position.copy(shell.position)
    lines.rotation.copy(shell.rotation)
    group.add(lines)
    for (const wall of room.walls) {
      const wallGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(wall.x1, wall.y1, wall.z1),
        new THREE.Vector3(wall.x2, wall.y2, wall.z2),
      ])
      const wallMaterial = new THREE.LineBasicMaterial({ color: 0xf1f1f2 })
      bins.push({ geometry: wallGeometry, material: wallMaterial })
      group.add(new THREE.Line(wallGeometry, wallMaterial))
    }
  }
  return { group, bins }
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

function roomShade(enclosure: string): { color: number; opacity: number } {
  if (enclosure === 'hallway') return { color: 0x8eb4e8, opacity: 0.1 }
  if (enclosure === 'outside') return { color: 0x7dcea0, opacity: 0.22 }
  return { color: 0xc6c8cc, opacity: 0.08 }
}

function eyeHeight(layout: VolumeLayout): number {
  if (layout.plates.length > 0) {
    return (layout.phone?.y ?? layout.spheres[0]?.y ?? layout.storyM / 2) - layout.storyM / 2 + EYE_M
  }
  return layout.phone?.y ?? EYE_M
}

function fillVolume(scene: THREE.Scene, layout: VolumeLayout, shellGroup: THREE.Object3D | null = null): FieldContent {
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
  for (const segment of layout.path) {
    if (segment.points.length < 2) continue
    const geometry = new THREE.BufferGeometry().setFromPoints(segment.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)))
    const material = new THREE.LineBasicMaterial({ color: Number.parseInt(TRAVEL_COLOR[segment.kind].slice(1), 16) })
    bins.push({ geometry, material })
    add(new THREE.Line(geometry, material))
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
  if (layout.phone) {
    const geometry = new THREE.SphereGeometry(Math.max(marker * 0.7, 0.8), 16, 12)
    const material = new THREE.MeshBasicMaterial({ color: 0xf1f1f2 })
    bins.push({ geometry, material })
    const phoneMark = new THREE.Mesh(geometry, material)
    phoneMark.position.set(layout.phone.x, layout.phone.y, layout.phone.z)
    add(phoneMark)
  }
  const box = contentBox(layout, marker)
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
  return { reach, core, signalLines, marker, eyeY: eyeHeight(layout), bins, objects }
}

function clearVolume(scene: THREE.Scene, content: FieldContent) {
  for (const object of content.objects) scene.remove(object)
  content.reach?.dispose()
  content.core?.dispose()
  for (const item of content.bins) {
    item.geometry.dispose()
    item.material.dispose()
  }
}

function setWalkKey(keys: WalkKeys, event: KeyboardEvent, down: boolean) {
  if (event.code === 'KeyW' || event.code === 'ArrowUp') keys.forward = down
  else if (event.code === 'KeyS' || event.code === 'ArrowDown') keys.back = down
  else if (event.code === 'KeyA' || event.code === 'ArrowLeft') keys.left = down
  else if (event.code === 'KeyD' || event.code === 'ArrowRight') keys.right = down
  else return
  if (down) event.preventDefault()
}

export function FieldView({
  focusId = null,
  map,
  history,
  heard = [],
  heardDevices = [],
  sites = [],
  preferredSiteId = null,
  building = null,
  nameForGroup,
  onSiteSaved,
}: {
  focusId?: string | null
  map: MapState | null
  history?: ScenePing[]
  heard?: NetworkRecord[]
  heardDevices?: DeviceRecord[]
  sites?: SiteRecord[]
  preferredSiteId?: string | null
  building?: BuildingFootprint | null
  nameForGroup: (ids: string[], fallback: string) => string
  onSiteSaved?: (site: SiteRecord) => void
}) {
  const samples = history ?? NO_HISTORY
  const demo = isDemoMode()
  const host = useRef<HTMLDivElement>(null)
  const graphHost = useRef<HTMLDivElement>(null)
  const stageRef = useRef<{
    camera: THREE.PerspectiveCamera
    orbit: OrbitControls
    walk: PointerLockControls
    eyeY: number
    center: () => void
    repaint: () => void
  } | null>(null)
  const walkRef = useRef(false)
  const keysRef = useRef<WalkKeys>({ forward: false, back: false, left: false, right: false })
  const viewState = useRef<ViewToggles>({ hidden: new Set(), showReach: false, hovered: null, selected: null, walking: false })
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<SecurityLabel>>(() => new Set())
  const [showReach, setShowReach] = useState(false)
  const [walking, setWalking] = useState(false)
  const [track, setTrack] = useState<TrackFix[]>([])
  const [score, setScore] = useState<AccountScore | null>(null)
  const [scoreNote, setScoreNote] = useState('')
  const [floorText, setFloorText] = useState('')
  const [floorError, setFloorError] = useState('')
  const [floorBusy, setFloorBusy] = useState(false)
  const here = useMemo(
    () => activeDevice(map?.phone ?? null, map?.anchor ?? null, samples),
    [map?.phone, map?.anchor, samples],
  )
  const site = useMemo(
    () => siteForRange(sites, map?.anchor?.bssid ?? null, preferredSiteId, here?.lat ?? map?.phone?.lat ?? null, here?.lon ?? map?.phone?.lon ?? null),
    [sites, map?.anchor?.bssid, preferredSiteId, here, map?.phone?.lat, map?.phone?.lon],
  )
  const radios = useMemo(() => heardRadios({
    accessPoints: map?.accessPoints ?? [],
    advertisers: map?.advertisers ?? [],
    heard,
    heardDevices,
    anchor: map?.anchor,
    fixes: map?.fixes ?? {},
  }), [map, heard, heardDevices])
  const shell = building ? {
    lat: building.lat,
    lon: building.lon,
    widthM: building.widthM,
    depthM: building.depthM,
    bearingDeg: building.bearingDeg,
  } : null
  const liveLayout = useMemo(() => layoutVolume({
    phone: map?.phone ? { ...map.phone, lat: here?.lat ?? null, lon: here?.lon ?? null } : null,
    radios,
    rooms: roomInputs(map),
    track: track.length > 0 ? trackFromFixes(track) : trackFromHistory(samples),
    siteFloor: site?.floor ?? null,
    storyM: building ? shellStoryM(building) : undefined,
    shell,
  }), [map, radios, samples, track, here, site?.floor, building])
  const frames = useMemo(() => {
    if (samples.length === 0) return [liveLayout]
    return samples.map((ping, index) => {
      if (index === samples.length - 1) return liveLayout
      const prefix = samples.slice(0, index + 1)
      return layoutVolume({
        phone: ping.lat != null && ping.lon != null ? {
          lat: ping.lat,
          lon: ping.lon,
          altitudeM: ping.altitudeM ?? null,
          verticalAccuracyM: ping.verticalAccuracyM ?? null,
          relativeM: ping.relativeM ?? null,
        } : null,
        radios: radiosFromHistory(prefix, map),
        rooms: [],
        track: trackFromHistory(prefix),
        siteFloor: site?.floor ?? null,
        storyM: building ? shellStoryM(building) : undefined,
        shell,
      })
    })
  }, [samples, liveLayout, map, site?.floor, building])
  const [heldFrame, setHeldFrame] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const lastFrame = Math.max(frames.length - 1, 0)
  const frame = heldFrame == null ? lastFrame : Math.min(Math.max(heldFrame, 0), lastFrame)
  const frozenFrame = useRef<{ index: number; layout: VolumeLayout } | null>(null)
  let shown: VolumeLayout
  if (heldFrame == null) {
    shown = frames[frame] ?? liveLayout
    frozenFrame.current = null
  } else if (frozenFrame.current?.index === frame) {
    shown = frozenFrame.current.layout
  } else {
    shown = frames[frame] ?? liveLayout
    frozenFrame.current = { index: frame, layout: shown }
  }
  const shownRef = useRef(shown)
  shownRef.current = shown
  const shellRooms = roomInputs(map)
  const heldShell = useRef<{ key: string; origin: VolumeOrigin | null; rooms: VolumeRoom[] }>({ key: '', origin: null, rooms: [] })
  heldShell.current = {
    key: structureSignature(shellRooms, site?.floor ?? null, liveLayout.storyM, shell?.bearingDeg ?? 0),
    origin: liveLayout.origin,
    rooms: liveLayout.rooms,
  }
  useScrollToSearch(focusId)
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => {
      setHeldFrame((current) => {
        const last = Math.max(frames.length - 1, 0)
        const at = current == null ? last : Math.min(current, last)
        if (at >= last) {
          setPlaying(false)
          return null
        }
        return at + 1
      })
    }, PLAY_MS)
    return () => window.clearInterval(timer)
  }, [playing, frames.length])
  useEffect(() => {
    if (!focusId) return
    if (shownRef.current.spheres.some((sphere) => sphere.id === focusId)) setSelected(focusId)
  }, [focusId, shown])
  viewState.current = { hidden, showReach, hovered, selected, walking }
  const titles = useMemo(() => {
    const names = new Map<string, string>()
    for (const sphere of shown.spheres) {
      const ap = map?.accessPoints.find((item) => item.id === sphere.id)
      names.set(sphere.id, ap ? nameForGroup(labelIds(ap), ap.label) : sphere.label)
    }
    return names
  }, [shown, map, nameForGroup])
  const titlesRef = useRef(titles)
  titlesRef.current = titles
  const securityCounts = useMemo(() => {
    const counts = new Map<SecurityLabel, number>()
    for (const sphere of shown.spheres) {
      if (sphere.kind === 'bluetooth') continue
      counts.set(sphere.security, (counts.get(sphere.security) ?? 0) + 1)
    }
    return counts
  }, [shown])
  const presentSecurities = SECURITY_LABELS.filter((label) => (securityCounts.get(label) ?? 0) > 0)
  const matched = shown.spheres.some((sphere) => sphere.kind === 'bluetooth' || !hidden.has(sphere.security))
  const picked = shown.spheres.find((sphere) => sphere.id === selected && (sphere.kind === 'bluetooth' || !hidden.has(sphere.security))) ?? null
  const pickedAp = map?.accessPoints.find((ap) => ap.id === picked?.id) ?? null
  const title = pickedAp ? nameForGroup(labelIds(pickedAp), pickedAp.label) : picked?.label ?? ''

  useEffect(() => {
    if (demo || !sessionToken()) {
      setTrack([])
      setScore(null)
      setScoreNote('')
      return
    }
    let stop = false
    setScoreNote('')
    void api.track().then((fixes) => {
      if (!stop) setTrack(fixes)
    }).catch(() => undefined)
    void api.score().then((next) => {
      if (!stop) setScore(next)
    }).catch(() => {
      if (!stop) setScoreNote('Score unavailable')
    })
    return () => {
      stop = true
    }
  }, [demo, map, samples])

  const liveEmpty = liveLayout.spheres.length === 0 && !liveLayout.phone
  useEffect(() => {
    const canvasHost = host.current
    if (!canvasHost || liveEmpty) return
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
    const dummy = new THREE.Object3D()
    const shells: { structure: StructureLayer | null; marks: { group: THREE.Group; bins: FieldContent['bins'] } | null } = {
      structure: null,
      marks: null,
    }
    const placeShells = () => {
      const shell = heldShell.current
      const shownOrigin = shownRef.current.origin
      if (!shells.structure || shells.structure.key !== shell.key) {
        disposeLayer(scene, shells.structure)
        const built = fillStructure(shell.rooms)
        shells.structure = { key: shell.key, origin: shell.origin, group: built.group, bins: built.bins }
        scene.add(shells.structure.group)
      }
      shells.structure.group.position.copy(originShift(shells.structure.origin, shownOrigin))
      disposeLayer(scene, shells.marks)
      shells.marks = fillMarks(shell.rooms)
      scene.add(shells.marks.group)
      shells.marks.group.position.copy(originShift(shell.origin, shownOrigin))
    }
    let content = fillVolume(scene, shownRef.current)
    let graph: Core | null = null
    const repaint = () => {
      clearVolume(scene, content)
      placeShells()
      content = fillVolume(scene, shownRef.current, shells.structure?.group ?? null)
      graph?.destroy()
      graphHost.current?.replaceChildren()
      graph = mountGraph(graphHost.current, shownRef.current, titlesRef.current)
      if (stageRef.current) stageRef.current.eyeY = content.eyeY
    }
    const resize = () => {
      const width = canvasHost.clientWidth
      const height = canvasHost.clientHeight
      if (width < 1 || height < 1) return
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      renderer.setSize(width, height, false)
    }
    resize()
    const hotIds = new Set<string>()
    const applyVisibility = () => {
      const toggles = viewState.current
      const model = shownRef.current
      if (content.reach) content.reach.visible = toggles.showReach
      model.spheres.forEach((sphere, index) => {
        const visible = sphere.kind === 'bluetooth' || !toggles.hidden.has(sphere.security)
        const line = content.signalLines.get(sphere.id)
        if (line) line.visible = visible
        if (!content.reach || !content.core) return
        const hot = visible && hotIds.has(sphere.id)
        dummy.position.set(sphere.x, sphere.y, sphere.z)
        dummy.scale.setScalar(visible ? Math.max(sphere.radiusM, 0.3) : 0)
        dummy.updateMatrix()
        content.reach.setMatrixAt(index, dummy.matrix)
        dummy.scale.setScalar(visible ? (hot ? content.marker * 1.7 : content.marker) : 0)
        dummy.updateMatrix()
        content.core.setMatrixAt(index, dummy.matrix)
        const color = new THREE.Color(sphere.color)
        if (hot) color.offsetHSL(0, 0, 0.22)
        content.core.setColorAt(index, color)
      })
      if (content.reach && content.core) {
        content.reach.instanceMatrix.needsUpdate = true
        content.core.instanceMatrix.needsUpdate = true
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
        if (sphere && (sphere.kind === 'bluetooth' || !hiddenNow.has(sphere.security))) return sphere.id
      }
      let nearest: { id: string; distance: number } | null = null
      for (const sphere of shownRef.current.spheres) {
        if (sphere.kind !== 'bluetooth' && hiddenNow.has(sphere.security)) continue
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
      setHovered(id)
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
      setHovered(null)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointermove', onMove)
    renderer.domElement.addEventListener('pointerup', onUp)
    renderer.domElement.addEventListener('pointerleave', onLeave)
    const walker = new PointerLockControls(camera, renderer.domElement)
    stageRef.current = {
      camera,
      orbit: controls,
      walk: walker,
      eyeY: content.eyeY,
      center: () => {
        const model = shownRef.current
        frameCamera(camera, controls, model, markerMeters(model), shells.structure?.group ?? null)
      },
      repaint,
    }
    repaint()
    frameCamera(camera, controls, shownRef.current, content.marker, shells.structure?.group ?? null)
    const onUnlock = () => {
      const direction = new THREE.Vector3()
      camera.getWorldDirection(direction)
      controls.target.copy(camera.position).addScaledVector(direction, 4)
      controls.enabled = true
      walkRef.current = false
      setWalking(false)
    }
    walker.addEventListener('unlock', onUnlock)
    const onLock = () => {
      walkRef.current = true
      setWalking(true)
    }
    const onLockError = () => {
      controls.enabled = true
      walkRef.current = false
      setWalking(false)
    }
    walker.addEventListener('lock', onLock)
    document.addEventListener('pointerlockerror', onLockError)
    const onKeyDown = (event: KeyboardEvent) => setWalkKey(keysRef.current, event, true)
    const onKeyUp = (event: KeyboardEvent) => setWalkKey(keysRef.current, event, false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    const observer = new ResizeObserver(resize)
    observer.observe(canvasHost)
    let frame = 0
    let stopped = false
    let last = performance.now()
    const look = new THREE.Vector3()
    const tick = () => {
      if (stopped) return
      const now = performance.now()
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      hotIds.clear()
      if (walker.isLocked) {
        const keys = keysRef.current
        const step = WALK_MPS * dt
        if (keys.forward) walker.moveForward(step)
        if (keys.back) walker.moveForward(-step)
        if (keys.right) walker.moveRight(step)
        if (keys.left) walker.moveRight(-step)
        camera.position.y = content.eyeY
        camera.getWorldDirection(look)
        const hiddenNow = viewState.current.hidden
        for (const sphere of shownRef.current.spheres) {
          if (sphere.kind !== 'wifi' || hiddenNow.has(sphere.security)) continue
          const offset = look.clone().set(sphere.x - camera.position.x, sphere.y - camera.position.y, sphere.z - camera.position.z)
          const distance = offset.length()
          if (distance < AHEAD_M || (distance > 0.05 && offset.normalize().dot(look) > AHEAD_DOT)) hotIds.add(sphere.id)
        }
      } else {
        controls.update()
      }
      const rect = renderer.domElement.getBoundingClientRect()
      if (graph && rect.width > 1 && rect.height > 1) paintGraph(graph, camera, shownRef.current, viewState.current, hotIds, rect.width, rect.height)
      applyVisibility()
      renderer.render(scene, camera)
      frame = window.requestAnimationFrame(tick)
    }
    tick()
    return () => {
      stopped = true
      window.cancelAnimationFrame(frame)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      walker.removeEventListener('unlock', onUnlock)
      walker.removeEventListener('lock', onLock)
      document.removeEventListener('pointerlockerror', onLockError)
      if (walker.isLocked) walker.unlock()
      walker.dispose()
      stageRef.current = null
      controls.dispose()
      graph?.destroy()
      graphHost.current?.replaceChildren()
      disposeLayer(scene, shells.structure)
      disposeLayer(scene, shells.marks)
      clearVolume(scene, content)
      renderer.dispose()
      canvasHost.replaceChildren()
    }
  }, [liveEmpty])
  useEffect(() => {
    if (liveEmpty) return
    stageRef.current?.repaint()
  }, [shown, liveEmpty])

  function toggleWalk() {
    const stage = stageRef.current
    if (!stage) return
    if (stage.walk.isLocked) {
      stage.walk.unlock()
      return
    }
    const here = shownRef.current.phone
    stage.camera.position.set(here?.x ?? 0, stage.eyeY, (here?.z ?? 0) + 0.4)
    stage.camera.lookAt(here?.x ?? 0, stage.eyeY, (here?.z ?? 0) - 4)
    stage.orbit.enabled = false
    stage.walk.lock()
    window.setTimeout(() => {
      if (stageRef.current !== stage || stage.walk.isLocked) return
      stage.orbit.enabled = true
      walkRef.current = false
      setWalking(false)
    }, 400)
  }

  function chooseFrame(next: number) {
    const last = Math.max(frames.length - 1, 0)
    const clamped = Math.min(Math.max(next, 0), last)
    setHeldFrame(clamped >= last ? null : clamped)
  }

  function togglePlay() {
    if (playing) {
      setPlaying(false)
      return
    }
    if (frame >= lastFrame) setHeldFrame(frames.length > 1 ? 0 : null)
    setPlaying(true)
  }

  function centerDevice() {
    stageRef.current?.center()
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

  const empty = liveEmpty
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
      {empty ? (
        <p className="note">No signals in range yet.</p>
      ) : (
        <>
          <div className="field-toolbar">
            <button type="button" className={walking ? 'active' : ''} aria-pressed={walking} onClick={toggleWalk}>Walk</button>
            <button type="button" onClick={centerDevice}>Center</button>
            <button type="button" className={playing ? 'active' : ''} aria-pressed={playing} onClick={togglePlay}>{playing ? 'Pause' : 'Play'}</button>
            <label className="field-dvr">
              Frame {frame + 1} / {frames.length}
              <input
                aria-label="Signal history"
                type="range"
                min={0}
                max={lastFrame}
                value={frame}
                onChange={(event) => {
                  setPlaying(false)
                  chooseFrame(Number(event.target.value))
                }}
              />
            </label>
            <button type="button" className={showReach ? 'active' : ''} aria-pressed={showReach} onClick={() => setShowReach((current) => !current)}>Reach</button>
            {presentSecurities.map((label) => {
              const on = !hidden.has(label)
              return (
                <button
                  key={label}
                  type="button"
                  className={on ? 'filter-chip active' : 'filter-chip'}
                  aria-pressed={on}
                  onClick={() => toggleSecurity(label)}
                >
                  <i style={{ background: SECURITY_COLORS[label] }} />
                  {label}
                  <span>{securityCounts.get(label)}</span>
                </button>
              )
            })}
          </div>
          <div className="field-stage">
            <div className="field-canvas-host" ref={host} />
            <div className="field-graph" ref={graphHost} />
            {!matched && <p className="note field-filter-note">No access points match this filter.</p>}
            {picked && (
              <aside className="field-card" data-search-id={picked.id}>
                <h3>{title}</h3>
                <p>{picked.kind === 'bluetooth' ? 'Bluetooth' : picked.security} · {picked.rssi} dBm{picked.floor != null ? ` · Floor ${picked.floor}` : ''}</p>
                <p>{picked.radiusM.toFixed(1)} m reach</p>
              </aside>
            )}
          </div>
        </>
      )}
      <ul className="legend">
        <li><i style={{ background: TRAVEL_COLOR.walk }} />Walk</li>
        <li><i style={{ background: TRAVEL_COLOR.drive }} />Drive</li>
        <li><i style={{ background: TRAVEL_COLOR.fly }} />Fly</li>
        <li><i style={{ background: TRAVEL_COLOR.still }} />Still</li>
        <li><i style={{ background: '#f5d76e' }} />Person</li>
        <li><i style={{ background: '#989ca3' }} />Object</li>
        <li><i style={{ background: '#c6c8cc' }} />Room</li>
        <li><i style={{ background: '#8eb4e8' }} />Hallway</li>
        <li><i style={{ background: '#7dcea0' }} />Outside</li>
        <li><i style={{ background: '#9aa0a6' }} />Wall</li>
      </ul>
    </div>
  )
}
