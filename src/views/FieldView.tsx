import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { labelIds } from '../../shared/accessPoints'
import { AWARD_LABEL, titleProgress, type AccountScore } from '../../shared/score'
import type { TrackFix } from '../../shared/replay'
import { SECURITY_LABELS } from '../../shared/sites'
import { layoutVolume, type VolumeLayout, type VolumeRadio, type VolumeSegment, type VolumeSphere } from '../../shared/volume'
import type { TravelKind, TravelSample } from '../../shared/travel'
import type { SecurityLabel, ScenePing } from '../../shared/types'
import { api } from '../api'
import { isDemoMode } from '../demo'
import { sessionToken } from '../session'
import { SECURITY_COLORS, type MapState } from '../types'

const NO_HISTORY: ScenePing[] = []
const CORE_MIN_M = 1.2
const CORE_MAX_M = 2.5
const LABEL_GAP_PX = 8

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
}

function radiosFrom(map: MapState | null): VolumeRadio[] {
  if (!map) return []
  const radios: VolumeRadio[] = []
  for (const ap of map.accessPoints) {
    const located = ap.networks
      .filter((network) => network.bestLat != null && network.bestLon != null)
      .sort((left, right) => right.bestRssi - left.bestRssi)
    const network = located[0]
    if (!network || network.bestLat == null || network.bestLon == null) continue
    radios.push({
      id: ap.id,
      label: ap.label,
      rssi: network.bestRssi,
      security: network.security,
      lat: network.bestLat,
      lon: network.bestLon,
      altitudeM: network.bestAltitudeM,
      verticalAccuracyM: network.bestVerticalAccuracyM,
      relativeM: network.bestRelativeM,
    })
  }
  return radios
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
  for (const segment of layout.path) {
    for (const point of segment.points) include(point.x, point.y, point.z)
  }
  if (layout.phone) include(layout.phone.x, layout.phone.y, layout.phone.z, markerM)
  return box
}

function frameCamera(camera: THREE.PerspectiveCamera, controls: OrbitControls, layout: VolumeLayout, markerM: number) {
  const box = contentBox(layout, markerM)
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
    mesh.setColorAt(index, new THREE.Color(SECURITY_COLORS[sphere.security]))
  })
  mesh.instanceMatrix.needsUpdate = true
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
  mesh.count = layout.spheres.length
}

function addPath(scene: THREE.Scene, segments: VolumeSegment[], bins: { geometry: THREE.BufferGeometry; material: THREE.Material }[]) {
  for (const segment of segments) {
    if (segment.points.length < 2) continue
    const geometry = new THREE.BufferGeometry().setFromPoints(segment.points.map((point) => new THREE.Vector3(point.x, point.y, point.z)))
    const material = new THREE.LineBasicMaterial({ color: TRAVEL_COLOR[segment.kind] })
    bins.push({ geometry, material })
    scene.add(new THREE.Line(geometry, material))
  }
}

function syncLabels(layer: HTMLElement, layout: VolumeLayout, titles: Map<string, string>) {
  const existing = new Map<string, HTMLElement>()
  for (const child of [...layer.children]) {
    if (!(child instanceof HTMLElement) || !child.dataset.id) {
      child.remove()
      continue
    }
    existing.set(child.dataset.id, child)
  }
  const ids = new Set(layout.spheres.map((sphere) => sphere.id))
  for (const [id, el] of existing) {
    if (!ids.has(id)) el.remove()
  }
  for (const sphere of layout.spheres) {
    let el = existing.get(sphere.id)
    if (!el) {
      el = document.createElement('span')
      el.className = 'field-label'
      el.dataset.id = sphere.id
      layer.appendChild(el)
    }
    const name = titles.get(sphere.id) ?? sphere.label
    if (el.textContent !== name) el.textContent = name
  }
}

function placeLabels(
  layer: HTMLElement,
  camera: THREE.Camera,
  layout: VolumeLayout,
  hidden: Set<SecurityLabel>,
  hovered: string | null,
  selected: string | null,
  width: number,
  height: number,
) {
  const byId = new Map<string, HTMLElement>()
  for (const child of layer.children) {
    if (child instanceof HTMLElement && child.dataset.id) byId.set(child.dataset.id, child)
  }
  const projected = new THREE.Vector3()
  const candidates: { x: number; y: number; rssi: number; pinned: boolean; el: HTMLElement }[] = []
  for (const sphere of layout.spheres) {
    const el = byId.get(sphere.id)
    if (!el) continue
    if (hidden.has(sphere.security)) {
      el.classList.remove('is-placed', 'is-hot')
      continue
    }
    projected.set(sphere.x, sphere.y, sphere.z).project(camera)
    const x = (projected.x * 0.5 + 0.5) * width
    const y = (-projected.y * 0.5 + 0.5) * height
    const onScreen = projected.z >= -1 && projected.z <= 1 && x >= 0 && y >= 0 && x <= width && y <= height
    if (!onScreen) {
      el.classList.remove('is-placed', 'is-hot')
      continue
    }
    candidates.push({
      x,
      y,
      rssi: sphere.rssi,
      pinned: sphere.id === hovered || sphere.id === selected,
      el,
    })
  }
  candidates.sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.rssi - left.rssi)
  const kept: { x: number; y: number; w: number; h: number }[] = []
  for (const candidate of candidates) {
    candidate.el.style.transform = `translate(${candidate.x}px, ${candidate.y}px) translate(-50%, calc(-100% - 6px))`
    const w = candidate.el.offsetWidth || 72
    const h = candidate.el.offsetHeight || 20
    const overlaps = kept.some((other) =>
      Math.abs(other.x - candidate.x) < (other.w + w) / 2 + LABEL_GAP_PX
      && Math.abs(other.y - candidate.y) < (other.h + h) / 2 + LABEL_GAP_PX,
    )
    if (overlaps && !candidate.pinned) {
      candidate.el.classList.remove('is-placed', 'is-hot')
      continue
    }
    candidate.el.classList.add('is-placed')
    candidate.el.classList.toggle('is-hot', candidate.pinned)
    kept.push({ x: candidate.x, y: candidate.y, w, h })
  }
}

export function FieldView({
  map,
  history,
  nameForGroup,
}: {
  map: MapState | null
  history?: ScenePing[]
  nameForGroup: (ids: string[], fallback: string) => string
}) {
  const samples = history ?? NO_HISTORY
  const demo = isDemoMode()
  const host = useRef<HTMLDivElement>(null)
  const labelLayer = useRef<HTMLDivElement>(null)
  const viewState = useRef<ViewToggles>({ hidden: new Set(), showReach: true, hovered: null, selected: null })
  const [selected, setSelected] = useState<string | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)
  const [hidden, setHidden] = useState<Set<SecurityLabel>>(() => new Set())
  const [showReach, setShowReach] = useState(true)
  const [track, setTrack] = useState<TrackFix[]>([])
  const [score, setScore] = useState<AccountScore | null>(null)
  const [scoreNote, setScoreNote] = useState('')
  const layout = useMemo(() => layoutVolume({
    phone: map?.phone ?? null,
    radios: radiosFrom(map),
    rooms: (map?.rooms ?? []).map((room) => ({
      id: room.id,
      label: room.originLabel,
      lat: room.lat,
      lon: room.lon,
      widthM: room.widthM,
      depthM: room.depthM,
    })),
    track: track.length > 0 ? trackFromFixes(track) : trackFromHistory(samples),
  }), [map, samples, track])
  viewState.current = { hidden, showReach, hovered, selected }
  const titles = useMemo(() => {
    const names = new Map<string, string>()
    for (const sphere of layout.spheres) {
      const ap = map?.accessPoints.find((item) => item.id === sphere.id)
      names.set(sphere.id, ap ? nameForGroup(labelIds(ap), ap.label) : sphere.label)
    }
    return names
  }, [layout, map, nameForGroup])
  const titlesRef = useRef(titles)
  titlesRef.current = titles
  const securityCounts = useMemo(() => {
    const counts = new Map<SecurityLabel, number>()
    for (const sphere of layout.spheres) counts.set(sphere.security, (counts.get(sphere.security) ?? 0) + 1)
    return counts
  }, [layout])
  const presentSecurities = SECURITY_LABELS.filter((label) => (securityCounts.get(label) ?? 0) > 0)
  const matched = layout.spheres.some((sphere) => !hidden.has(sphere.security))
  const picked = layout.spheres.find((sphere) => sphere.id === selected && !hidden.has(sphere.security)) ?? null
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

  useEffect(() => {
    const canvasHost = host.current
    if (!canvasHost || layout.spheres.length === 0) return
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
    const disposed: { geometry: THREE.BufferGeometry; material: THREE.Material }[] = []
    const sphereGeometry = new THREE.SphereGeometry(1, 20, 16)
    const reachMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.08, depthWrite: false })
    const coreMaterial = new THREE.MeshBasicMaterial()
    disposed.push({ geometry: sphereGeometry, material: reachMaterial }, { geometry: sphereGeometry, material: coreMaterial })
    const reach = new THREE.InstancedMesh(sphereGeometry, reachMaterial, layout.spheres.length)
    const core = new THREE.InstancedMesh(sphereGeometry, coreMaterial, layout.spheres.length)
    reach.frustumCulled = false
    core.frustumCulled = false
    const marker = markerMeters(layout)
    const dummy = new THREE.Object3D()
    paintSpheres(reach, layout, (sphere) => Math.max(sphere.radiusM, 0.3))
    paintSpheres(core, layout, () => marker)
    scene.add(reach)
    scene.add(core)
    addPath(scene, layout.path, disposed)
    for (const room of layout.rooms) {
      const geometry = new THREE.BoxGeometry(room.widthM, room.heightM, room.depthM)
      const edges = new THREE.EdgesGeometry(geometry)
      const material = new THREE.LineBasicMaterial({ color: 0xc6c8cc })
      disposed.push({ geometry, material }, { geometry: edges, material })
      const lines = new THREE.LineSegments(edges, material)
      lines.position.set(room.x, room.y, room.z)
      scene.add(lines)
    }
    if (layout.phone) {
      const geometry = new THREE.SphereGeometry(Math.max(marker * 0.7, 0.8), 16, 12)
      const material = new THREE.MeshBasicMaterial({ color: 0xf1f1f2 })
      disposed.push({ geometry, material })
      const phoneMark = new THREE.Mesh(geometry, material)
      phoneMark.position.set(layout.phone.x, layout.phone.y, layout.phone.z)
      scene.add(phoneMark)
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
    frameCamera(camera, controls, layout, marker)
    const box = contentBox(layout, marker)
    const span = box.getSize(new THREE.Vector3())
    const gridSize = Math.max(40, Math.ceil(Math.max(span.x, span.z, 20) / 10) * 10)
    const grid = new THREE.GridHelper(gridSize, Math.min(40, Math.max(4, Math.round(gridSize / 10))), 0x3d4046, 0x25272b)
    const center = box.getCenter(new THREE.Vector3())
    grid.position.set(center.x, 0, center.z)
    scene.add(grid)
    const applyVisibility = () => {
      const toggles = viewState.current
      reach.visible = toggles.showReach
      layout.spheres.forEach((sphere, index) => {
        const visible = !toggles.hidden.has(sphere.security)
        dummy.position.set(sphere.x, sphere.y, sphere.z)
        dummy.scale.setScalar(visible ? Math.max(sphere.radiusM, 0.3) : 0)
        dummy.updateMatrix()
        reach.setMatrixAt(index, dummy.matrix)
        dummy.scale.setScalar(visible ? marker : 0)
        dummy.updateMatrix()
        core.setMatrixAt(index, dummy.matrix)
      })
      reach.instanceMatrix.needsUpdate = true
      core.instanceMatrix.needsUpdate = true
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
      const hits = raycaster.intersectObjects([core, reach], false)
      for (const hit of hits) {
        if (hit.instanceId == null) continue
        const sphere = layout.spheres[hit.instanceId]
        if (sphere && !hiddenNow.has(sphere.security)) return sphere.id
      }
      let nearest: { id: string; distance: number } | null = null
      for (const sphere of layout.spheres) {
        if (hiddenNow.has(sphere.security)) continue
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
    const observer = new ResizeObserver(resize)
    observer.observe(canvasHost)
    let frame = 0
    let stopped = false
    const tick = () => {
      if (stopped) return
      applyVisibility()
      controls.update()
      const layer = labelLayer.current
      const rect = renderer.domElement.getBoundingClientRect()
      if (layer && rect.width > 1 && rect.height > 1) {
        const toggles = viewState.current
        syncLabels(layer, layout, titlesRef.current)
        placeLabels(layer, camera, layout, toggles.hidden, toggles.hovered, toggles.selected, rect.width, rect.height)
      }
      renderer.render(scene, camera)
      frame = window.requestAnimationFrame(tick)
    }
    tick()
    return () => {
      stopped = true
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointermove', onMove)
      renderer.domElement.removeEventListener('pointerup', onUp)
      renderer.domElement.removeEventListener('pointerleave', onLeave)
      controls.dispose()
      reach.dispose()
      core.dispose()
      grid.dispose()
      for (const item of disposed) {
        item.geometry.dispose()
        item.material.dispose()
      }
      renderer.dispose()
      canvasHost.replaceChildren()
      labelLayer.current?.replaceChildren()
    }
  }, [layout])

  function toggleSecurity(label: SecurityLabel) {
    setHidden((current) => {
      const next = new Set(current)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  return (
    <div className="panel fill-view">
      <ScoreStrip score={score} demo={demo} note={scoreNote} />
      {layout.spheres.length === 0 ? (
        <p className="note">No located access points yet.</p>
      ) : (
        <>
          <div className="field-toolbar">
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
            <div className="field-labels" ref={labelLayer} aria-hidden="true" />
            {!matched && <p className="note field-filter-note">No access points match this filter.</p>}
            {picked && (
              <aside className="field-card">
                <h3>{title}</h3>
                <p>{picked.security} · {picked.rssi} dBm</p>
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
      </ul>
      <p className="note">Sphere size is how far the signal reached from where the phone heard it.</p>
    </div>
  )
}
