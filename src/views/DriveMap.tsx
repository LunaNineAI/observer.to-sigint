import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import L from 'leaflet'
import { activeDevice, blendedDevice, joinedRssi } from '../../shared/rangeLayout'
import { haversineMeters } from '../../shared/geo'
import { adoptFix, adoptTrack, type TravelSample } from '../../shared/travel'
import { currentBusinesses, radioBusinessLine, uniquePlacePin } from '../../shared/nearbyBusiness'
import { quietBluetoothMarks, quietWifiMarks, radioAreas, securitiesInCatalog, type QuietMark, type SiteRecord } from '../../shared/sites'
import type { BuildingFootprint } from '../../shared/building'
import { labelIds } from '../../shared/accessPoints'
import {
  accessPointMobility,
  advertiserMobility,
  isBroadcasting,
  layerVisible,
  radioVisible,
  roomLayerVisible,
  sceneLabels,
  type MotionFilter,
} from '../../shared/mobility'
import { estimateLabelSize, labelEdgeTowardAnchor, leaderIsClear, spreadLabels } from '../../shared/labelLayout'
import { earliestSeen, latestSeen, quietLabel } from '../../shared/seen'
import { channelLoadText } from '../../shared/qbss'
import type { CompactScan } from '../../shared/replay'
import { SELECTED_COLOR, SIGNAL_COLORS, type SignalKind } from '../../shared/sources'
import type { SecurityLabel } from '../../shared/types'
import { errorText, logError, logOutput } from '../../shared/outputLog'
import { api, type WifiPlace } from '../api'
import { OutputLog } from '../OutputLog'
import { AskBox } from '../AskBox'
import { isDemoMode } from '../demo'
import { onDesktopApp } from '../native/drive'
import { accessPointReachM, drawPicture, separatePicture } from '../../shared/stationary'
import { advertiserPlot, apPlot, type DeviceFix, RadioDetail } from '../RadioDetail'
import { useScrollToSearch } from '../searchFocus'
import { streetTiles, type StreetTiles } from '../tiles'
import { SITE_FILTER_COLOR, ViewFilterBar } from '../ViewFilterBar'
import { readMapPref, writeMapCamera, writeMapFilters } from '../viewPrefs'
import { tooltipText } from '../tooltipText'
import type { MapState, Mobility, ScenePing } from '../types'

type MapPin = {
  key: string
  text: string
  marker: L.CircleMarker
  leader: L.Polyline
  halo: L.Circle | null
  labelAt: L.LatLng | null
  width: number
  height: number
  style: L.CircleMarkerOptions
}

type LabelElement = HTMLElement & { pinSelect?: (event: Event) => void }

function bindPinClick(marker: L.CircleMarker, onClick: () => void) {
  marker.off('click')
  marker.on('click', onClick)
  const element = marker.getTooltip()?.getElement() as LabelElement | undefined
  if (!element) return
  if (element.pinSelect) {
    element.removeEventListener('mousedown', element.pinSelect)
    element.removeEventListener('click', element.pinSelect)
  }
  const pinSelect = (event: Event) => {
    L.DomEvent.stopPropagation(event)
    if (event.type === 'click') onClick()
  }
  element.pinSelect = pinSelect
  element.addEventListener('mousedown', pinSelect)
  element.addEventListener('click', pinSelect)
}

function paintPin(pin: MapPin, picked: boolean) {
  const style = pin.style
  pin.marker.setStyle({
    ...style,
    color: picked ? SELECTED_COLOR : style.color,
    fillColor: picked ? SELECTED_COLOR : style.fillColor,
  })
  if (typeof style.radius === 'number') pin.marker.setRadius(style.radius)
  const fill = picked ? SELECTED_COLOR : (typeof style.fillColor === 'string' ? style.fillColor : '#8b909a')
  pin.leader.setStyle({ color: fill })
}

type WantedPin = {
  key: string
  lat: number
  lon: number
  text: string
  style: L.CircleMarkerOptions
  halo: { radius: number; color: string } | null
  onClick: () => void
}

const DEVICE_PATH_M = 8
const DEVICE_PATH_POINTS = 720

function asSample(ping: {
  observedAt: string
  lat: number | null
  lon: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  speedMps?: number | null
}): TravelSample {
  return {
    observedAt: ping.observedAt,
    lat: ping.lat,
    lon: ping.lon,
    altitudeM: ping.altitudeM ?? null,
    verticalAccuracyM: ping.verticalAccuracyM ?? null,
    relativeM: ping.relativeM ?? null,
    speedMps: ping.speedMps ?? null,
  }
}

function trustedFrame<T extends { lat: number | null; lon: number | null }>(phone: T, history: ScenePing[]) {
  const kept = adoptTrack(history.map(asSample))
  const trusted = kept.at(-1) ?? null
  const gps = trusted?.lat != null && trusted.lon != null
    ? { lat: trusted.lat, lon: trusted.lon }
    : phone.lat != null && phone.lon != null
      ? { lat: phone.lat, lon: phone.lon }
      : null
  const times = new Set(kept.map((sample) => sample.observedAt))
  return {
    gps,
    phone: gps ? { ...phone, lat: gps.lat, lon: gps.lon } : phone,
    history: history.filter((ping) => times.has(ping.observedAt)),
    trusted,
  }
}

function securityForBssid(map: MapState, bssid: string | null): SecurityLabel | null {
  if (!bssid) return null
  const key = bssid.toLowerCase()
  const ap = map.accessPoints.find((item) => item.networks.some((network) => network.bssid.toLowerCase() === key))
  return ap?.best.security ?? null
}

function pinKind(map: MapState, key: string): SignalKind | null {
  if (key === 'phone') return map.phone.lat != null && map.phone.lon != null ? 'gps' : null
  if (key === 'device') return map.anchor?.deviceLat != null && map.anchor.deviceLon != null ? 'gps' : null
  if (key === 'anchor') return map.anchor ? 'wifi' : null
  if (map.accessPoints.some((item) => item.id === key)) return 'wifi'
  if (map.advertisers.some((item) => item.id === key)) return 'bluetooth'
  if ((map.cells ?? []).some((item) => item.key === key)) return 'cell'
  return map.rooms.find((item) => item.id === key)?.originKind ?? null
}

const PAN_PX_PER_SEC = 480

function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function leadId(ids: string[]): string {
  return ids.map((id) => id.trim().toLowerCase()).filter(Boolean).sort()[0] ?? ''
}

function markCaption(label: string, marks: readonly QuietMark[]): string {
  if (marks.length === 0) return label
  return `${label} · ${marks.map((mark) => mark.tag).join(' · ')}`
}

function leadReading(records: { id: string; rssi: number }[]): { id: string; rssi: number } | null {
  const id = leadId(records.map((record) => record.id))
  if (!id) return null
  const match = records.find((record) => record.id.trim().toLowerCase() === id)
  if (!match || !Number.isFinite(match.rssi)) return null
  return { id, rssi: match.rssi }
}

function markerColor(marker: L.CircleMarker): string {
  const fill = marker.options.fillColor
  return typeof fill === 'string' ? fill : '#8b909a'
}

function layoutPins(mapView: L.Map, pins: MapPin[], pickedKey: string | null) {
  if (pins.length === 0) return
  const size = mapView.getSize()
  const anchors = pins.map((pin, index) => {
    const point = mapView.latLngToContainerPoint(pin.marker.getLatLng())
    const element = pin.marker.getTooltip()?.getElement()
    const color = markerColor(pin.marker)
    if (element) {
      element.style.borderLeftColor = color
      element.style.borderLeftWidth = '3px'
      element.classList.toggle('is-picked', pin.key === pickedKey)
    }
    const estimated = estimateLabelSize(pin.text)
    return {
      id: String(index),
      text: pin.text,
      x: point.x,
      y: point.y,
      width: element && element.offsetWidth > 0 ? element.offsetWidth : estimated.width,
      height: element && element.offsetHeight > 0 ? element.offsetHeight : estimated.height,
    }
  })
  const frame = size.x >= 40 && size.y >= 40
    ? { width: size.x, height: size.y, margin: 8, topMargin: 70, bottomMargin: 24 }
    : undefined
  const placed = spreadLabels(anchors, frame)
  const boxes = placed.map((spot, index) => {
    const anchor = anchors[index]
    const cx = anchor.x + spot.dx
    const cy = anchor.y + spot.dy
    return {
      left: cx - anchor.width / 2,
      top: cy - anchor.height / 2,
      right: cx + anchor.width / 2,
      bottom: cy + anchor.height / 2,
    }
  })
  placed.forEach((spot, index) => {
    const pin = pins[index]
    const anchor = anchors[index]
    const tip = pin.marker.getTooltip()
    if (tip) {
      tip.options.direction = 'center'
      tip.options.offset = L.point(spot.dx, spot.dy)
      const at = tip.getLatLng()
      if (at) tip.setLatLng(at)
      if (pin.key === pickedKey) tip.bringToFront()
    }
    if (!spot.spread) {
      pin.leader.setStyle({ opacity: 0 })
      return
    }
    const edge = labelEdgeTowardAnchor(spot.dx, spot.dy, anchor.width, anchor.height)
    const start = mapView.latLngToContainerPoint(pin.marker.getLatLng())
    const end = edge ? L.point(start.x + edge.x, start.y + edge.y) : null
    const obstacles = boxes
      .filter((_, boxIndex) => boxIndex !== index)
      .map((box) => ({
        left: box.left + 1,
        top: box.top + 1,
        right: box.right - 1,
        bottom: box.bottom - 1,
      }))
    if (!end || !leaderIsClear(start.x, start.y, end.x, end.y, obstacles)) {
      pin.leader.setStyle({ opacity: 0 })
      return
    }
    pin.leader.setLatLngs([
      pin.marker.getLatLng(),
      mapView.containerPointToLatLng(end),
    ])
    pin.leader.setStyle({ opacity: 0.95, color: markerColor(pin.marker) })
  })
}

function attachLabel(marker: L.CircleMarker, text: string, key: string, style: L.CircleMarkerOptions, group: L.LayerGroup): MapPin {
  marker.bindTooltip(tooltipText(text), {
    permanent: true,
    direction: 'center',
    className: 'map-label',
    offset: [0, -16],
    interactive: true,
    opacity: 1,
  })
  const here = marker.getLatLng()
  const leader = L.polyline([here, here], {
    pane: 'label-leaders',
    color: markerColor(marker),
    weight: 1.5,
    opacity: 0,
    interactive: false,
    lineCap: 'round',
  }).addTo(group)
  const size = estimateLabelSize(text)
  return { key, text, marker, leader, halo: null, labelAt: null, width: size.width, height: size.height, style }
}

function offsetPixels(offset: L.PointExpression | undefined): { x: number; y: number } {
  if (!offset) return { x: 0, y: 0 }
  if (Array.isArray(offset)) return { x: offset[0], y: offset[1] }
  return { x: offset.x, y: offset.y }
}

function rememberLabel(mapView: L.Map, pin: MapPin) {
  const tip = pin.marker.getTooltip()
  const offset = offsetPixels(tip?.options.offset)
  const markerPoint = mapView.latLngToContainerPoint(pin.marker.getLatLng())
  pin.labelAt = mapView.containerPointToLatLng(L.point(markerPoint.x + offset.x, markerPoint.y + offset.y))
  const element = tip?.getElement()
  const estimated = estimateLabelSize(pin.text)
  pin.width = element && element.offsetWidth > 0 ? element.offsetWidth : estimated.width
  pin.height = element && element.offsetHeight > 0 ? element.offsetHeight : estimated.height
}

function labelBox(mapView: L.Map, pin: MapPin): { left: number; top: number; right: number; bottom: number } | null {
  if (!pin.labelAt) return null
  const center = mapView.latLngToContainerPoint(pin.labelAt)
  return {
    left: center.x - pin.width / 2,
    top: center.y - pin.height / 2,
    right: center.x + pin.width / 2,
    bottom: center.y + pin.height / 2,
  }
}

function retargetLeader(mapView: L.Map, pin: MapPin, pins: MapPin[]) {
  if (!pin.labelAt) {
    pin.leader.setStyle({ opacity: 0 })
    return
  }
  const markerPoint = mapView.latLngToContainerPoint(pin.marker.getLatLng())
  const labelPoint = mapView.latLngToContainerPoint(pin.labelAt)
  const dx = labelPoint.x - markerPoint.x
  const dy = labelPoint.y - markerPoint.y
  const tip = pin.marker.getTooltip()
  if (tip) {
    tip.options.direction = 'center'
    tip.options.offset = L.point(dx, dy)
    const at = tip.getLatLng()
    if (at) tip.setLatLng(at)
    if (pin.key === pickedKeyOf(pins)) tip.bringToFront()
  }
  const edge = labelEdgeTowardAnchor(dx, dy, pin.width, pin.height)
  const end = edge ? L.point(markerPoint.x + edge.x, markerPoint.y + edge.y) : null
  const obstacles = pins.flatMap((other) => {
    if (other.key === pin.key) return []
    const box = labelBox(mapView, other)
    if (!box) return []
    return [{ left: box.left + 1, top: box.top + 1, right: box.right - 1, bottom: box.bottom - 1 }]
  })
  if (!end || !leaderIsClear(markerPoint.x, markerPoint.y, end.x, end.y, obstacles)) {
    pin.leader.setStyle({ opacity: 0 })
    return
  }
  pin.leader.setLatLngs([
    pin.marker.getLatLng(),
    mapView.containerPointToLatLng(end),
  ])
  pin.leader.setStyle({ opacity: 0.95, color: markerColor(pin.marker) })
}

function pickedKeyOf(pins: MapPin[]): string | null {
  return pins.find((pin) => pin.marker.getTooltip()?.getElement()?.classList.contains('is-picked'))?.key ?? null
}

function placeFreshLabels(mapView: L.Map, pins: MapPin[], pickedKey: string | null) {
  const fresh = pins.filter((pin) => pin.labelAt == null)
  if (fresh.length === 0) return
  layoutPins(mapView, fresh, pickedKey)
  for (const pin of fresh) rememberLabel(mapView, pin)
}

function rangeHalo(lat: number, lon: number, radius: number, color: string, dashed: boolean): L.Circle {
  return L.circle([lat, lon], {
    radius,
    color,
    weight: 1,
    fillOpacity: 0.08,
    dashArray: dashed ? '4 6' : undefined,
    interactive: false,
  })
}

function optionSame(left: L.CircleMarkerOptions, right: L.CircleMarkerOptions): boolean {
  return left.radius === right.radius
    && left.color === right.color
    && left.fillColor === right.fillColor
    && left.fillOpacity === right.fillOpacity
    && left.weight === right.weight
}

function haloMatches(pin: MapPin, halo: WantedPin['halo']): boolean {
  if (!halo) return pin.halo == null
  if (!pin.halo) return false
  return pin.halo.getRadius() === halo.radius && pin.halo.options.color === halo.color
}

function pinMatches(pin: MapPin, item: WantedPin): boolean {
  const at = pin.marker.getLatLng()
  return Math.abs(at.lat - item.lat) < 1e-6
    && Math.abs(at.lng - item.lon) < 1e-6
    && pin.text === item.text
    && optionSame(pin.style, item.style)
    && haloMatches(pin, item.halo)
}

function pinDrift(stable: Map<string, MapPin>, wanted: WantedPin[]): { same: boolean; dirty: Set<string> } {
  const dirty = new Set<string>()
  const wantedKeys = new Set<string>()
  for (const item of wanted) {
    wantedKeys.add(item.key)
    const pin = stable.get(item.key)
    if (!pin || !pinMatches(pin, item)) dirty.add(item.key)
  }
  for (const key of stable.keys()) {
    if (!wantedKeys.has(key)) dirty.add(key)
  }
  return { same: dirty.size === 0, dirty }
}

function deviceIsQuiet(
  marker: L.CircleMarker | null,
  halo: L.Circle | null,
  shown: { lat: number; lon: number },
  title: string,
  radiusM: number,
  showGps: boolean,
): boolean {
  if (!marker) return false
  if (marker.getLatLng().distanceTo(L.latLng(shown.lat, shown.lon)) >= 1) return false
  const content = marker.getTooltip()?.getContent()
  const shownTitle = typeof content === 'string'
    ? content
    : content instanceof HTMLElement ? content.textContent ?? '' : ''
  if (shownTitle !== title) return false
  if (!showGps) return halo == null
  return halo != null && halo.getRadius() === radiusM
}

function syncRadioPins(
  mapView: L.Map,
  group: L.LayerGroup,
  stable: Map<string, MapPin>,
  wanted: WantedPin[],
  pickedKey: string | null,
  dirty: Set<string>,
) {
  const keep = new Set(wanted.map((item) => item.key))
  for (const [key, pin] of stable) {
    if (keep.has(key)) continue
    pin.marker.remove()
    pin.leader.remove()
    pin.halo?.remove()
    stable.delete(key)
  }
  const paint = new Set<string>()
  const retarget = new Set<string>()
  for (const item of wanted) {
    if (!dirty.has(item.key)) continue
    const existing = stable.get(item.key)
    if (!existing) {
      const halo = item.halo ? rangeHalo(item.lat, item.lon, item.halo.radius, item.halo.color, true).addTo(group) : null
      const marker = L.circleMarker([item.lat, item.lon], item.style).addTo(group)
      const pin = attachLabel(marker, item.text, item.key, item.style, group)
      pin.halo = halo
      bindPinClick(marker, item.onClick)
      stable.set(item.key, pin)
      paint.add(item.key)
      retarget.add(item.key)
      continue
    }
    const at = existing.marker.getLatLng()
    const moved = Math.abs(at.lat - item.lat) > 1e-6 || Math.abs(at.lng - item.lon) > 1e-6
    existing.marker.setLatLng([item.lat, item.lon])
    existing.style = item.style
    if (existing.text !== item.text) {
      existing.marker.setTooltipContent(tooltipText(item.text))
      existing.text = item.text
      const size = estimateLabelSize(item.text)
      existing.width = size.width
      existing.height = size.height
      existing.labelAt = null
    }
    bindPinClick(existing.marker, item.onClick)
    if (item.halo) {
      if (!existing.halo) existing.halo = rangeHalo(item.lat, item.lon, item.halo.radius, item.halo.color, true).addTo(group)
      else {
        existing.halo.setLatLng([item.lat, item.lon])
        existing.halo.setRadius(item.halo.radius)
        existing.halo.setStyle({ color: item.halo.color })
      }
    } else if (existing.halo) {
      existing.halo.remove()
      existing.halo = null
    }
    paint.add(item.key)
    if (moved || existing.labelAt == null) retarget.add(item.key)
  }
  const list = [...stable.values()]
  placeFreshLabels(mapView, list, pickedKey)
  for (const pin of list) {
    if (paint.has(pin.key)) paintPin(pin, pin.key === pickedKey)
    if (retarget.has(pin.key) && pin.labelAt) retargetLeader(mapView, pin, list)
  }
}

export const DriveMap = memo(function DriveMap({
  map,
  focus,
  focusId = null,
  history = [],
  onPlaceSaved,
  onEditAnchor,
  subscribed,
  nameFor,
  nameForGroup,
  draftFor,
  rename,
  building = null,
  sites = [],
  siteId = null,
  showOutputLog = false,
  outputPin = null,
}: {
  map: MapState | null
  focus: { lat: number; lon: number; label: string } | null
  focusId?: string | null
  history?: ScenePing[]
  onPlaceSaved?: () => void
  onEditAnchor?: () => void
  subscribed: boolean
  building?: BuildingFootprint | null
  sites?: SiteRecord[]
  siteId?: string | null
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
  showOutputLog?: boolean
  outputPin?: ReactNode
}) {
  const demo = isDemoMode()
  const areas = useMemo(() => radioAreas(sites), [sites])
  const businesses = useMemo(
    () => currentBusinesses(sites.find((site) => site.id === siteId) ?? {}),
    [sites, siteId],
  )
  const [showSites, setShowSites] = useState(() => readMapPref().showSites)
  const [kinds, setKinds] = useState<Set<SignalKind>>(() => new Set(readMapPref().kinds))
  const [hidden, setHidden] = useState<Set<SecurityLabel>>(() => new Set(readMapPref().hidden))
  const [motion, setMotion] = useState<Set<MotionFilter>>(() => new Set(readMapPref().motion))
  const [showQuiet, setShowQuiet] = useState(() => readMapPref().showQuiet)
  const [showReach, setShowReach] = useState(() => readMapPref().showReach)
  const host = useRef<HTMLDivElement>(null)
  const leaflet = useRef<L.Map | null>(null)
  const tiles = useRef<StreetTiles | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const searchLayer = useRef<L.LayerGroup | null>(null)
  const replayLayer = useRef<L.LayerGroup | null>(null)
  const [country, setCountry] = useState('')
  const [region, setRegion] = useState('')
  const [locality, setLocality] = useState('')
  const [postal, setPostal] = useState('')
  const [results, setResults] = useState<WifiPlace[]>([])
  const [searchNote, setSearchNote] = useState('')
  const [replayFrom, setReplayFrom] = useState('')
  const [replayTo, setReplayTo] = useState('')
  const [replay, setReplay] = useState<CompactScan[]>([])
  const [replayFrame, setReplayFrame] = useState(0)
  const [replayPlaying, setReplayPlaying] = useState(false)
  const [replayNote, setReplayNote] = useState('')
  const pins = useRef<MapPin[]>([])
  const stablePins = useRef(new Map<string, MapPin>())
  const spreadCache = useRef<{ key: string; spots: { id: string; lat: number; lon: number }[] } | null>(null)
  const pinCache = useRef<{
    key: string
    map: object
    roomsByAp: object
    businesses: object
    sites: object
    nameFor: typeof nameFor
    nameForGroup: typeof nameForGroup
    mobilityById: object
    pins: WantedPin[]
  } | null>(null)
  const deviceLayer = useRef<L.LayerGroup | null>(null)
  const contextLayer = useRef<L.LayerGroup | null>(null)
  const deviceMark = useRef<L.CircleMarker | null>(null)
  const deviceHalo = useRef<L.Circle | null>(null)
  const devicePath = useRef<L.Polyline | null>(null)
  const deviceJoin = useRef<L.Polyline | null>(null)
  const pathCursor = useRef<L.LatLng | null>(null)
  const pathSample = useRef<TravelSample | null>(null)
  const followDevice = useRef(readMapPref().camera == null)
  const sawDevice = useRef(false)
  const programmaticMove = useRef(false)
  const refreshPins = useRef<(relayout?: boolean) => void>(() => {})
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const pickedRef = useRef(pickedKey)
  pickedRef.current = pickedKey
  const deviceFix = useMemo((): DeviceFix | null => {
    if (!map) return null
    const anchor = map.anchor ?? null
    const rssi = anchor ? joinedRssi(
      [...map.accessPoints.flatMap((ap) => ap.networks), ...map.networks],
      anchor.bssid,
    ) : null
    const frame = trustedFrame(map.phone, history)
    const gps = frame.gps
    const blendOrigin = anchor && rssi != null ? blendedDevice({ lat: anchor.lat, lon: anchor.lon }, gps, rssi) : null
    const shown = blendOrigin ?? activeDevice(frame.phone, anchor, frame.history)
    if (!shown) return null
    const relative = anchor?.deviceLat != null && anchor.deviceLon != null
    return {
      lat: shown.lat,
      lon: shown.lon,
      estimate: blendOrigin
        ? 'Placed from the joined access point.'
        : relative
          ? 'Placed relative to the access point.'
          : null,
    }
  }, [map, history])
  const originKey = deviceFix ? `${Math.round(deviceFix.lat * 1e5)}:${Math.round(deviceFix.lon * 1e5)}` : ''
  const originRef = useRef(deviceFix)
  originRef.current = deviceFix
  const roomsByAp = useMemo(() => {
    const byAp = new Map<string, MapState['rooms']>()
    if (!map) return byAp
    const apByBssid = new Map(map.accessPoints.flatMap((ap) => ap.networks.map((network) => [network.bssid, ap.id] as const)))
    for (const room of map.rooms) {
      const apId = room.originBssid ? apByBssid.get(room.originBssid) : undefined
      if (apId) byAp.set(apId, [...(byAp.get(apId) ?? []), room])
    }
    return byAp
  }, [map])
  const labels = useMemo(() => sceneLabels(history), [history])
  const liveWifiKey = useMemo(() => {
    const latest = history.at(-1)
    if (!latest) return null
    return latest.networks.map((network) => network.bssid.toLowerCase()).sort().join('\0')
  }, [history])
  const liveBleKey = useMemo(() => {
    const latest = history.at(-1)
    if (!latest) return null
    return latest.devices.map((device) => device.address.toLowerCase()).sort().join('\0')
  }, [history])
  const liveWifi = useMemo(() => (liveWifiKey == null ? null : new Set(liveWifiKey ? liveWifiKey.split('\0') : [])), [liveWifiKey])
  const liveBle = useMemo(() => (liveBleKey == null ? null : new Set(liveBleKey ? liveBleKey.split('\0') : [])), [liveBleKey])
  const mobilityById = useMemo(() => {
    const wifi = new Map<string, Mobility>()
    const ble = new Map<string, Mobility>()
    if (!map) return { wifi, ble }
    const anchor = map.anchor?.bssid.toLowerCase() ?? null
    for (const ap of map.accessPoints) {
      const anchored = Boolean(anchor && ap.networks.some((network) => network.bssid.toLowerCase() === anchor))
      wifi.set(ap.id, accessPointMobility(ap.networks, labels, anchored))
    }
    for (const group of map.advertisers) ble.set(group.id, advertiserMobility(group.devices, labels))
    return { wifi, ble }
  }, [map, labels])
  const motionCounts = useMemo(() => {
    const counts = { static: 0, moving: 0, quiet: 0 }
    if (!map) return counts
    const tally = (mobility: Mobility, broadcasting: boolean) => {
      if (mobility === 'static' || mobility === 'moving') counts[mobility] += 1
      if (!broadcasting) counts.quiet += 1
    }
    for (const ap of map.accessPoints) {
      tally(
        mobilityById.wifi.get(ap.id) ?? 'unknown',
        isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi),
      )
    }
    for (const group of map.advertisers) {
      tally(
        mobilityById.ble.get(group.id) ?? 'unknown',
        isBroadcasting(group.devices.map((device) => device.address), liveBle),
      )
    }
    return counts
  }, [map, mobilityById, liveWifi, liveBle])
  const securityCounts = useMemo(() => {
    const counts = new Map<SecurityLabel, number>()
    if (!map) return counts
    for (const ap of map.accessPoints) {
      if (!radioVisible({
        mobility: mobilityById.wifi.get(ap.id) ?? 'unknown',
        broadcasting: isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi),
        motion,
        showQuiet,
      })) continue
      counts.set(ap.best.security, (counts.get(ap.best.security) ?? 0) + 1)
    }
    return counts
  }, [map, mobilityById, liveWifi, motion, showQuiet])
  const catalogSecurities = useMemo(
    () => securitiesInCatalog((map?.accessPoints ?? []).map((ap) => ap.best.security)),
    [map?.accessPoints],
  )

  useLayoutEffect(() => {
    if (!host.current || leaflet.current) return
    const container = host.current
    const next = L.map(container, { zoomControl: true })
    const leaders = next.createPane('label-leaders')
    leaders.style.zIndex = '640'
    leaders.style.pointerEvents = 'none'
    const base = streetTiles()
    base.setSite(siteId ?? null)
    base.addTo(next)
    tiles.current = base
    const savedView = readMapPref().camera
    followDevice.current = savedView == null
    programmaticMove.current = true
    if (savedView) next.setView([savedView.lat, savedView.lon], savedView.zoom)
    else next.setView([47.62, -122.35], 15)
    programmaticMove.current = false
    layer.current = L.layerGroup().addTo(next)
    deviceLayer.current = L.layerGroup().addTo(next)
    contextLayer.current = L.layerGroup().addTo(next)
    searchLayer.current = L.layerGroup().addTo(next)
    replayLayer.current = L.layerGroup().addTo(next)
    leaflet.current = next
    next.on('dragstart', () => { followDevice.current = false })
    next.on('zoomstart', () => {
      if (!programmaticMove.current) followDevice.current = false
      for (const pin of stablePins.current.values()) pin.leader.setStyle({ opacity: 0 })
    })
    const retarget = () => refreshPins.current()
    const relayout = () => refreshPins.current(true)
    let saveTimer = 0
    const snapshotView = () => {
      if (followDevice.current) {
        writeMapCamera(null)
        return
      }
      const center = next.getCenter()
      writeMapCamera({ lat: center.lat, lon: center.lng, zoom: next.getZoom() })
    }
    const rememberView = () => {
      if (programmaticMove.current) return
      window.clearTimeout(saveTimer)
      saveTimer = window.setTimeout(snapshotView, 200)
    }
    next.on('zoomend', relayout)
    next.on('moveend', retarget)
    next.on('moveend', rememberView)
    next.on('zoomend', rememberView)
    next.on('resize', retarget)
    const focus = container.focus.bind(container)
    container.focus = (options?: FocusOptions) => {
      focus({ ...options, preventScroll: true })
    }
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return
      event.stopImmediatePropagation()
    }
    container.addEventListener('wheel', onWheel, { capture: true, passive: true })
    const keys = { up: false, down: false, left: false, right: false, fast: false }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        keys.fast = true
        return
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return
      if (typingTarget(event.target)) return
      if (event.code === 'KeyW') keys.up = true
      else if (event.code === 'KeyS') keys.down = true
      else if (event.code === 'KeyA') keys.left = true
      else if (event.code === 'KeyD') keys.right = true
      else return
      keys.fast = event.shiftKey
      event.preventDefault()
      wakePan()
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        keys.fast = false
        return
      }
      if (event.code === 'KeyW') keys.up = false
      else if (event.code === 'KeyS') keys.down = false
      else if (event.code === 'KeyA') keys.left = false
      else if (event.code === 'KeyD') keys.right = false
    }
    const onBlur = () => {
      keys.up = false
      keys.down = false
      keys.left = false
      keys.right = false
      keys.fast = false
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    const observer = new ResizeObserver(() => next.invalidateSize())
    observer.observe(container)
    let frame = 0
    let stopped = false
    let last = performance.now()
    const tick = () => {
      if (stopped) return
      const now = performance.now()
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const forward = (keys.up ? 1 : 0) - (keys.down ? 1 : 0)
      const strafe = (keys.right ? 1 : 0) - (keys.left ? 1 : 0)
      if (forward !== 0 || strafe !== 0) {
        followDevice.current = false
        const step = PAN_PX_PER_SEC * (keys.fast ? 3 : 1) * dt
        next.panBy([strafe * step, -forward * step], { animate: false })
        frame = window.requestAnimationFrame(tick)
        return
      }
      frame = 0
    }
    function wakePan() {
      if (stopped || frame) return
      last = performance.now()
      frame = window.requestAnimationFrame(tick)
    }
    return () => {
      stopped = true
      window.cancelAnimationFrame(frame)
      window.clearTimeout(saveTimer)
      snapshotView()
      container.removeEventListener('wheel', onWheel, { capture: true })
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      observer.disconnect()
      deviceMark.current = null
      deviceHalo.current = null
      devicePath.current = null
      deviceJoin.current = null
      pathCursor.current = null
      pathSample.current = null
      sawDevice.current = false
      stablePins.current.clear()
      pins.current = []
      layer.current = null
      deviceLayer.current = null
      contextLayer.current = null
      searchLayer.current = null
      replayLayer.current = null
      leaflet.current = null
      tiles.current = null
      next.remove()
    }
  }, [])

  useLayoutEffect(() => {
    tiles.current?.setSite(siteId ?? null)
  }, [siteId])

  useEffect(() => {
    const context = contextLayer.current
    if (!context) return
    context.clearLayers()
    if (showSites) {
      for (const item of areas) {
        const circle = L.circle([item.area.lat, item.area.lon], {
          radius: item.area.radiusM,
          color: SITE_FILTER_COLOR,
          weight: 1,
          fillOpacity: 0.06,
          interactive: false,
        }).addTo(context)
        circle.bindTooltip(tooltipText(`${item.label}. Approximate area from the walks. Transmit power is unknown.`), { sticky: true })
      }
    }
    if (building && building.ring.length > 2) {
      L.polygon(building.ring.map((point) => [point.lat, point.lon]), {
        color: '#c6c8cc',
        weight: 1,
        fillOpacity: 0.06,
        interactive: false,
      }).addTo(context)
    }
  }, [areas, building, showSites])

  useEffect(() => {
    writeMapFilters({
      kinds: [...kinds],
      hidden: [...hidden],
      motion: [...motion],
      showQuiet,
      showReach,
      showSites,
    })
  }, [kinds, hidden, motion, showQuiet, showReach, showSites])

  useLayoutEffect(() => {
    const mapView = leaflet.current
    const group = layer.current
    const devices = deviceLayer.current
    if (!mapView || !group || !devices || !map) return
    const circleBssids = new Set(map.circle.map((network) => network.bssid))
    const anchor = map.anchor ?? null
    const rssi = anchor ? joinedRssi(
      [...map.accessPoints.flatMap((ap) => ap.networks), ...map.networks],
      anchor.bssid,
    ) : null
    const frame = trustedFrame(map.phone, history)
    const gps = frame.gps
    const blendOrigin = anchor && rssi != null ? blendedDevice({ lat: anchor.lat, lon: anchor.lon }, gps, rssi) : null
    const shown = blendOrigin ?? activeDevice(frame.phone, anchor, frame.history)
    const pinKey = [
      originKey,
      liveWifiKey ?? '',
      liveBleKey ?? '',
      [...kinds].sort().join(','),
      [...hidden].sort().join(','),
      [...motion].sort().join(','),
      showQuiet ? '1' : '0',
      showReach ? '1' : '0',
      siteId ?? '',
    ].join('|')
    const cachedPins = pinCache.current
    const pinHit = cachedPins != null
      && cachedPins.key === pinKey
      && cachedPins.map === map
      && cachedPins.roomsByAp === roomsByAp
      && cachedPins.businesses === businesses
      && cachedPins.sites === sites
      && cachedPins.nameFor === nameFor
      && cachedPins.nameForGroup === nameForGroup
      && cachedPins.mobilityById === mobilityById
    let wanted: WantedPin[]
    if (pinHit) {
      wanted = cachedPins.pins
    } else {
    const roomKeys = new Set<string>()
    wanted = []
    if (map.anchor?.deviceLat != null && map.anchor.deviceLon != null && (!shown || haversineMeters(shown.lat, shown.lon, map.anchor.deviceLat, map.anchor.deviceLon) > 3)) {
      const lat = map.anchor.deviceLat
      const lon = map.anchor.deviceLon
      wanted.push({
        key: 'device',
        lat,
        lon,
        text: 'Pinned device',
        style: { radius: 7, color: '#f1f1f2', fillColor: '#7dcea0', fillOpacity: 1, weight: 1 },
        halo: null,
        onClick: () => setPickedKey('device'),
      })
    }
    const activeSite = sites.find((item) => item.id === siteId) ?? null
    const wifiClaims = activeSite?.claims ?? []
    const bleClaims = activeSite?.advertiserClaims ?? []
    const anchorAp = map.anchor
      ? map.accessPoints.find((ap) => ap.networks.some((network) => network.bssid.toLowerCase() === map.anchor?.bssid.toLowerCase()))
      : undefined
    const anchorBroadcasting = anchorAp ? isBroadcasting(anchorAp.networks.map((network) => network.bssid), liveWifi) : true
    const anchorAllowed = layerVisible({
      layer: 'wifi',
      security: anchorAp?.best.security ?? null,
      mobility: anchorAp ? mobilityById.wifi.get(anchorAp.id) ?? 'unknown' : 'unknown',
      broadcasting: anchorBroadcasting,
      kinds,
      motion,
      showQuiet,
      hidden,
    })
    let anchorDrawn = false
    if (kinds.has('wifi')) {
      for (const ap of map.accessPoints) {
        const mobility = mobilityById.wifi.get(ap.id) ?? 'unknown'
        const broadcasting = isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi)
        if (!layerVisible({
          layer: 'wifi',
          security: ap.best.security,
          mobility,
          broadcasting,
          kinds,
          motion,
          showQuiet,
          hidden,
        })) continue
        const lead = leadReading(ap.networks.map((network) => ({ id: network.bssid, rssi: network.lastRssi })))
        const leadNetwork = lead ? ap.networks.find((network) => network.bssid.trim().toLowerCase() === lead.id.trim().toLowerCase()) : undefined
        const names = ap.networks.flatMap((network) => (network.hidden || !network.ssid ? [] : [network.ssid]))
        const reach = lead && leadNetwork ? accessPointReachM({
          bssid: lead.id,
          ssid: leadNetwork.ssid,
          hidden: leadNetwork.hidden,
          vendorOuis: leadNetwork.vendorOuis,
          rssi: lead.rssi,
          band: leadNetwork.band,
        }) : null
        const venue = uniquePlacePin(names, businesses)
        const plot = drawPicture({
          plot: apPlot(map, ap, mobility),
          origin: shown,
          id: lead?.id ?? '',
          rssi: lead?.rssi ?? null,
          reachM: reach,
          pin: venue,
        })
        if (!plot) continue
        if (!plot.anchored && !venue && reach == null) roomKeys.add(ap.id)
        if (plot.anchored) anchorDrawn = true
        const title = nameForGroup(labelIds(ap), ap.label)
        const business = radioBusinessLine(names, businesses)
        const marks = broadcasting ? [] : quietWifiMarks({
          ssids: ap.ssids,
          bssids: ap.networks.map((network) => network.bssid),
          security: ap.best.security,
          claims: wifiClaims,
        })
        const caption = markCaption(quietLabel(
          [plot.anchored ? `${title} · joined` : plot.moving ? `${title} · moving` : title, business].filter(Boolean).join(' · '),
          broadcasting,
          latestSeen(ap.networks.map((network) => network.lastSeen)),
        ), marks)
        wanted.push({
          key: ap.id,
          lat: plot.lat,
          lon: plot.lon,
          text: caption,
          style: {
            radius: plot.moving ? 6 : plot.anchored ? 9 : ap.networks.some((network) => circleBssids.has(network.bssid)) ? 7 : 5,
            color: plot.moving ? SIGNAL_COLORS.wifi : plot.anchored ? '#f5d76e' : '#f1f1f2',
            fillColor: plot.anchored ? '#f5d76e' : SIGNAL_COLORS.wifi,
            fillOpacity: plot.moving ? 0 : 0.95,
            weight: plot.moving ? 2 : 1,
          },
          halo: showReach && plot.fix ? { radius: plot.fix.radiusM, color: SIGNAL_COLORS.wifi } : null,
          onClick: () => setPickedKey(ap.id),
        })
      }
    }
    if (map.anchor && !anchorDrawn && anchorAllowed) {
      const title = map.anchor.ssid || 'Joined network'
      wanted.push({
        key: 'anchor',
        lat: map.anchor.lat,
        lon: map.anchor.lon,
        text: markCaption(quietLabel(
          `${title} · joined`,
          anchorBroadcasting,
          anchorAp ? latestSeen(anchorAp.networks.map((network) => network.lastSeen)) : null,
        ), anchorBroadcasting || !anchorAp ? [] : quietWifiMarks({
          ssids: anchorAp.ssids,
          bssids: anchorAp.networks.map((network) => network.bssid),
          security: anchorAp.best.security,
          claims: wifiClaims,
        })),
        style: { radius: 9, color: '#f5d76e', fillColor: '#f5d76e', fillOpacity: 1, weight: 1 },
        halo: null,
        onClick: () => setPickedKey('anchor'),
      })
    }
    if (kinds.has('bluetooth')) for (const advertiser of map.advertisers) {
      const mobility = mobilityById.ble.get(advertiser.id) ?? 'unknown'
      const broadcasting = isBroadcasting(advertiser.devices.map((device) => device.address), liveBle)
      if (!layerVisible({
        layer: 'bluetooth',
        mobility,
        broadcasting,
        kinds,
        motion,
        showQuiet,
        hidden,
      })) continue
      const lead = leadReading(advertiser.devices.map((device) => ({ id: device.address, rssi: device.lastRssi })))
      const plot = drawPicture({
        plot: advertiserPlot(map, advertiser, mobility),
        origin: shown,
        id: lead?.id ?? '',
        rssi: lead?.rssi ?? null,
        reachM: null,
        pin: null,
      })
      if (!plot) continue
      roomKeys.add(advertiser.id)
      const name = nameForGroup(labelIds(advertiser), advertiser.label)
      const business = radioBusinessLine(advertiser.devices.flatMap((device) => (
        device.name?.trim() ? [device.name] : []
      )), businesses)
      const marks = broadcasting ? [] : quietBluetoothMarks({
        names: advertiser.devices.flatMap((device) => device.name?.trim() ? [device.name] : []),
        addresses: advertiser.devices.map((device) => device.address),
        claims: bleClaims,
      })
      const caption = markCaption(quietLabel(
        [plot.moving
          ? `${name} · moving`
          : advertiser.named ? name : `${name} · ${advertiser.devices.length}`, business].filter(Boolean).join(' · '),
        broadcasting,
        latestSeen(advertiser.devices.map((device) => device.lastSeen)),
      ), marks)
      wanted.push({
        key: advertiser.id,
        lat: plot.lat,
        lon: plot.lon,
        text: caption,
        style: {
          radius: plot.moving ? 6 : 5,
          color: SIGNAL_COLORS.bluetooth,
          fillColor: SIGNAL_COLORS.bluetooth,
          fillOpacity: plot.moving ? 0 : 0.95,
          weight: plot.moving ? 2 : 1,
        },
        halo: showReach && plot.fix ? { radius: plot.fix.radiusM, color: SIGNAL_COLORS.bluetooth } : null,
        onClick: () => setPickedKey(advertiser.id),
      })
    }
    const folded = new Set([...roomsByAp.values()].flat())
    for (const room of map.rooms) {
      if (room.lat == null || room.lon == null || folded.has(room) || !roomLayerVisible({
        originKind: room.originKind,
        security: room.originKind === 'wifi' ? securityForBssid(map, room.originBssid) : null,
        kinds,
        hidden,
      })) continue
      const lat = room.lat
      const lon = room.lon
      wanted.push({
        key: room.id,
        lat,
        lon,
        text: nameFor(room.id, room.originLabel),
        style: {
          radius: 6,
          color: SIGNAL_COLORS[room.originKind],
          fillColor: SIGNAL_COLORS[room.originKind],
          fillOpacity: 0.85,
          weight: 1,
        },
        halo: null,
        onClick: () => setPickedKey(room.id),
      })
    }
    if (kinds.has('cell')) for (const cell of map.cells ?? []) {
      const serving = cell.role === 'serving'
      const color = SIGNAL_COLORS.cell
      const label = serving ? 'Serving tower' : 'Remote tower'
      if (cell.siteLat != null && cell.siteLon != null) {
        const lat = cell.siteLat
        const lon = cell.siteLon
        wanted.push({
          key: cell.key,
          lat,
          lon,
          text: nameFor(cell.key, label),
          style: { radius: 8, color, fillColor: color, fillOpacity: 0.95, weight: 1 },
          halo: null,
          onClick: () => setPickedKey(cell.key),
        })
        continue
      }
      if (cell.bestLat == null || cell.bestLon == null) continue
      const heard = [...cell.observations].reverse().find((item) => item.distanceM != null)
      const radius = Math.min(cell.timingAdvanceM ?? heard?.distanceM ?? 800, 2000)
      const lat = cell.bestLat
      const lon = cell.bestLon
      wanted.push({
        key: cell.key,
        lat,
        lon,
        text: nameFor(cell.key, `${label}, heard here`),
        style: { radius: 5, color, fillColor: color, fillOpacity: 0.75, weight: 1 },
        halo: showReach ? { radius, color } : null,
        onClick: () => setPickedKey(cell.key),
      })
    }
    const roomSpots = wanted.filter((pin) => roomKeys.has(pin.key)).map((pin) => ({ id: pin.key, lat: pin.lat, lon: pin.lon }))
    const spreadKey = [
      shown ? `${Math.round(shown.lat * 1e5)}:${Math.round(shown.lon * 1e5)}` : '',
      [...roomKeys].sort().join('\0'),
      roomSpots.map((spot) => `${spot.id}:${Math.round(spot.lat * 1e5)}:${Math.round(spot.lon * 1e5)}`).join('\0'),
    ].join('|')
    let separated: { id: string; lat: number; lon: number }[]
    if (spreadCache.current?.key === spreadKey) {
      separated = spreadCache.current.spots
    } else {
      separated = separatePicture(roomSpots, shown, roomKeys)
      spreadCache.current = { key: spreadKey, spots: separated }
    }
    const moved = new Map(separated.map((spot) => [spot.id, spot]))
    for (const pin of wanted) {
      const spot = moved.get(pin.key)
      if (!spot) continue
      pin.lat = spot.lat
      pin.lon = spot.lon
    }
    pinCache.current = {
      key: pinKey,
      map,
      roomsByAp,
      businesses,
      sites,
      nameFor,
      nameForGroup,
      mobilityById,
      pins: wanted,
    }
    }
    const drift = pinDrift(stablePins.current, wanted)
    if (!drift.same) syncRadioPins(mapView, group, stablePins.current, wanted, pickedRef.current, drift.dirty)
    pins.current = [...stablePins.current.values()]
    refreshPins.current = (relayout = false) => {
      const view = leaflet.current
      if (!view) return
      const list = [...stablePins.current.values()]
      if (relayout) {
        for (const pin of list) pin.labelAt = null
        placeFreshLabels(view, list, pickedRef.current)
      }
      for (const pin of list) {
        if (pin.labelAt) retargetLeader(view, pin, list)
      }
    }
    const title = nameFor('phone', 'This device')
    if (shown && drift.same && deviceIsQuiet(deviceMark.current, deviceHalo.current, shown, title, map.radiusM, kinds.has('gps'))) return
    if (shown) {
      const here = L.latLng(shown.lat, shown.lon)
      if (!deviceMark.current) {
        deviceMark.current = L.circleMarker(here, {
          radius: 8,
          color: '#f1f1f2',
          fillColor: SIGNAL_COLORS.gps,
          fillOpacity: 1,
        }).addTo(devices)
        deviceMark.current.bindTooltip(tooltipText(title), {
          permanent: true,
          direction: 'center',
          className: 'map-label',
          offset: [0, -16],
          interactive: true,
          opacity: 1,
        })
      } else {
        deviceMark.current.setLatLng(here)
        deviceMark.current.setTooltipContent(tooltipText(title))
      }
      bindPinClick(deviceMark.current, () => setPickedKey('phone'))
      const phonePicked = pickedRef.current === 'phone'
      deviceMark.current.setStyle({
        color: phonePicked ? SELECTED_COLOR : '#f1f1f2',
        fillColor: phonePicked ? SELECTED_COLOR : SIGNAL_COLORS.gps,
      })
      deviceMark.current.getTooltip()?.getElement()?.classList.toggle('is-picked', phonePicked)
      if (kinds.has('gps')) {
        if (!deviceHalo.current) {
          deviceHalo.current = L.circle(here, {
            radius: map.radiusM,
            color: '#7dcea0',
            weight: 1,
            fillOpacity: 0.08,
            interactive: false,
          }).addTo(devices)
        } else {
          deviceHalo.current.setLatLng(here)
          deviceHalo.current.setRadius(map.radiusM)
        }
      } else if (deviceHalo.current) {
        deviceHalo.current.remove()
        deviceHalo.current = null
      }
      const hereSample: TravelSample = {
        observedAt: frame.trusted?.observedAt ?? '',
        lat: here.lat,
        lon: here.lng,
        altitudeM: frame.trusted?.altitudeM ?? null,
        verticalAccuracyM: frame.trusted?.verticalAccuracyM ?? null,
        relativeM: frame.trusted?.relativeM ?? null,
        speedMps: frame.trusted?.speedMps ?? null,
      }
      const stepOk = pathSample.current == null || adoptFix(pathSample.current, hereSample)
      if (!devicePath.current) {
        devicePath.current = L.polyline([here], { color: '#7dcea0', weight: 3, opacity: 0.85 }).addTo(devices)
        pathCursor.current = here
        pathSample.current = hereSample
      } else if (!stepOk) {
        devicePath.current.setLatLngs([here])
        pathCursor.current = here
        pathSample.current = hereSample
      }
      const first = !sawDevice.current
      const stepped = stepOk && pathCursor.current != null && pathCursor.current.distanceTo(here) >= DEVICE_PATH_M
      if (stepped && devicePath.current) {
        devicePath.current.addLatLng(here)
        const latlngs = devicePath.current.getLatLngs() as L.LatLng[]
        if (latlngs.length > DEVICE_PATH_POINTS) devicePath.current.setLatLngs(latlngs.slice(-DEVICE_PATH_POINTS))
        pathCursor.current = here
        pathSample.current = hereSample
      }
      if (first) sawDevice.current = true
      if ((first || stepped || !stepOk) && followDevice.current) {
        programmaticMove.current = true
        if (first) mapView.setView(here, 17)
        else mapView.panTo(here)
        programmaticMove.current = false
      }
      if (map.anchor) {
        const join: L.LatLngExpression[] = [here, [map.anchor.lat, map.anchor.lon]]
        if (!deviceJoin.current) {
          deviceJoin.current = L.polyline(join, { color: '#f5d76e', weight: 2, opacity: 0.85 }).addTo(devices)
        } else {
          deviceJoin.current.setLatLngs(join)
        }
      } else if (deviceJoin.current) {
        deviceJoin.current.remove()
        deviceJoin.current = null
      }
    } else {
      deviceMark.current?.remove()
      deviceMark.current = null
      deviceHalo.current?.remove()
      deviceHalo.current = null
      deviceJoin.current?.remove()
      deviceJoin.current = null
    }
  }, [map, roomsByAp, nameFor, nameForGroup, kinds, hidden, showReach, history, mobilityById, liveWifi, liveBle, motion, showQuiet, businesses, sites, siteId])

  useEffect(() => {
    for (const pin of pins.current) {
      const picked = pin.key === pickedKey
      const element = pin.marker.getTooltip()?.getElement()
      element?.classList.toggle('is-picked', picked)
      if (picked) pin.marker.getTooltip()?.bringToFront()
      paintPin(pin, picked)
    }
    const phone = deviceMark.current
    if (phone) {
      const picked = pickedKey === 'phone'
      phone.setStyle({
        color: picked ? SELECTED_COLOR : '#f1f1f2',
        fillColor: picked ? SELECTED_COLOR : SIGNAL_COLORS.gps,
      })
      phone.getTooltip()?.getElement()?.classList.toggle('is-picked', picked)
      if (picked) phone.getTooltip()?.bringToFront()
    }
  }, [pickedKey])

  useEffect(() => {
    if (!focus || !leaflet.current) return
    followDevice.current = false
    leaflet.current.flyTo([focus.lat, focus.lon], 17)
  }, [focus])

  const revealedFocus = useRef<string | null>(null)
  useEffect(() => {
    if (!focusId || !map) return
    const kind = pinKind(map, focusId)
    if (revealedFocus.current !== focusId) {
      revealedFocus.current = focusId
      if (kind) setKinds((current) => current.has(kind) ? current : new Set([...current, kind]))
      const focusedAp = map.accessPoints.find((item) => item.id === focusId)
      if (focusedAp) {
        const security = focusedAp.best.security
        setHidden((current) => current.has(security) ? new Set([...current].filter((label) => label !== security)) : current)
      }
      const mobility = mobilityById.wifi.get(focusId) ?? mobilityById.ble.get(focusId)
      if (mobility === 'static' || mobility === 'moving') {
        const kind = mobility
        setMotion((current) => current.has(kind) ? current : new Set<MotionFilter>([...current, kind]))
      }
      const ap = map.accessPoints.find((item) => item.id === focusId)
      const advertiser = map.advertisers.find((item) => item.id === focusId)
      const broadcasting = ap
        ? isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi)
        : advertiser
          ? isBroadcasting(advertiser.devices.map((device) => device.address), liveBle)
          : true
      setShowQuiet(!broadcasting)
    }
    setPickedKey(focusId)
  }, [focusId, map, mobilityById, liveWifi, liveBle])

  useEffect(() => {
    if (!map || !pickedKey) return
    const kind = pinKind(map, pickedKey)
    if (kind && !kinds.has(kind)) {
      setPickedKey(null)
      return
    }
    const mobility = mobilityById.wifi.get(pickedKey) ?? mobilityById.ble.get(pickedKey)
    if (!mobility) {
      if (pickedKey === 'anchor' && map.anchor && !layerVisible({
        layer: 'wifi',
        security: securityForBssid(map, map.anchor.bssid),
        mobility: 'unknown',
        broadcasting: true,
        kinds,
        motion,
        showQuiet,
        hidden,
      })) setPickedKey(null)
      return
    }
    const ap = map.accessPoints.find((item) => item.id === pickedKey)
    const advertiser = map.advertisers.find((item) => item.id === pickedKey)
    const ids = ap
      ? ap.networks.map((network) => network.bssid)
      : advertiser?.devices.map((device) => device.address) ?? []
    const heard = ap ? liveWifi : liveBle
    if (ids.length > 0 && !layerVisible({
      layer: ap ? 'wifi' : 'bluetooth',
      security: ap?.best.security ?? null,
      mobility,
      broadcasting: isBroadcasting(ids, heard),
      kinds,
      motion,
      showQuiet,
      hidden,
    })) {
      setPickedKey(null)
    }
  }, [map, pickedKey, kinds, hidden, mobilityById, liveWifi, liveBle, motion, showQuiet])

  useScrollToSearch(focusId)

  useEffect(() => {
    const group = searchLayer.current
    const mapView = leaflet.current
    if (!group || !mapView) return
    group.clearLayers()
    const spots = results.filter((row): row is WifiPlace & { lat: number; lon: number } => row.lat != null && row.lon != null)
    for (const row of spots) {
      L.circleMarker([row.lat, row.lon], {
        radius: 8,
        color: '#f5d76e',
        fillColor: '#f5d76e',
        fillOpacity: 0.95,
      }).addTo(group).bindTooltip(tooltipText([row.ssid, row.country, row.region ?? row.state, row.locality ?? row.city, row.postal ?? row.zip].filter(Boolean).join(' ')))
    }
    if (spots.length > 0) mapView.fitBounds(L.latLngBounds(spots.map((row) => [row.lat, row.lon])), { maxZoom: 14, padding: [24, 24] })
  }, [results])

  async function searchPlace(event: { preventDefault: () => void }) {
    event.preventDefault()
    setSearchNote('')
    try {
      const networks = await api.wifiSearch({ country, region, locality, postal })
      setResults(networks)
      const note = networks.length === 0 ? 'No networks in this account match that place.' : `${networks.length} network${networks.length === 1 ? '' : 's'} in this account.`
      setSearchNote(note)
      logOutput(note)
    } catch (reason: unknown) {
      setResults([])
      const note = errorText(reason, 'The search failed')
      setSearchNote(note)
      logError(note)
    }
  }

  useEffect(() => {
    if (!replayPlaying || replay.length < 2) return
    const timer = window.setInterval(() => {
      setReplayFrame((current) => {
        if (current + 1 >= replay.length) {
          setReplayPlaying(false)
          return current
        }
        return current + 1
      })
    }, 700)
    return () => window.clearInterval(timer)
  }, [replayPlaying, replay.length])

  useEffect(() => {
    const group = replayLayer.current
    if (!group) return
    group.clearLayers()
    const kept = adoptTrack(replay.slice(0, replayFrame + 1).map(asSample))
    const path = kept.flatMap((sample) => (
      sample.lat == null || sample.lon == null ? [] : [[sample.lat, sample.lon] as [number, number]]
    ))
    if (path.length > 1) L.polyline(path, { color: '#7dcea0', weight: 3 }).addTo(group)
    const current = replay[replayFrame]
    const place = kept.at(-1)
    if (!current || place?.lat == null || place.lon == null) return
    for (const network of current.wifi) {
      L.circleMarker([place.lat, place.lon], { radius: 5, color: '#3d8bfd', fillOpacity: 0.8 })
        .addTo(group)
        .bindTooltip(tooltipText([
          network.ssid || network.bssid,
          channelLoadText(network),
          radioBusinessLine(network.ssid ? [network.ssid] : [], businesses),
        ].filter(Boolean).join(' · ')))
    }
    for (const device of current.bluetooth) {
      L.circleMarker([place.lat, place.lon], { radius: 4, color: '#c9a0dc', fillOpacity: 0.8 })
        .addTo(group)
        .bindTooltip(tooltipText([
          device.name,
          device.address,
          radioBusinessLine(device.name ? [device.name] : [], businesses),
        ].filter(Boolean).join(' · ')))
    }
  }, [replay, replayFrame, businesses])

  async function loadReplay(event: { preventDefault: () => void }) {
    event.preventDefault()
    setReplayNote('')
    try {
      if (!siteId) throw new Error('Choose a site before replaying it')
      const scans = await api.replay(siteId, new Date(replayFrom).toISOString(), new Date(replayTo).toISOString())
      setReplay(scans)
      setReplayFrame(0)
      setReplayPlaying(scans.length > 1)
      const note = scans.length === 0 ? 'No scans in that range.' : `${scans.length} scan${scans.length === 1 ? '' : 's'}.`
      setReplayNote(note)
      logOutput(note)
    } catch (reason: unknown) {
      setReplay([])
      const note = errorText(reason, 'Replay failed')
      setReplayNote(note)
      logError(note)
    }
  }

  async function removeReplayDrive() {
    const driveId = replay[replayFrame]?.driveId
    if (!driveId) return
    await api.deleteDrive(driveId)
    setReplay((current) => current.filter((scan) => scan.driveId !== driveId))
  }

  const replayScan = replay[replayFrame] ?? null
  const pickedMobility = pickedKey
    ? mobilityById.wifi.get(pickedKey) ?? mobilityById.ble.get(pickedKey) ?? 'static'
    : 'static'
  const quietAdvertiserSeen = (() => {
    if (!map || !pickedKey) return null
    const advertiser = map.advertisers.find((item) => item.id === pickedKey)
    if (!advertiser || isBroadcasting(advertiser.devices.map((device) => device.address), liveBle)) return null
    return latestSeen(advertiser.devices.map((device) => device.lastSeen))
  })()
  const quietFacts = (() => {
    if (!map || !pickedKey) return null
    const activeSite = sites.find((item) => item.id === siteId) ?? null
    const ap = map.accessPoints.find((item) => item.id === pickedKey)
    if (ap) {
      if (isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi)) return null
      return {
        firstSeen: earliestSeen(ap.networks.map((network) => network.firstSeen)),
        lastSeen: latestSeen(ap.networks.map((network) => network.lastSeen)),
        heard: ap.networks.reduce((sum, network) => sum + (Number.isFinite(network.seenCount) ? network.seenCount : 0), 0),
        marks: quietWifiMarks({
          ssids: ap.ssids,
          bssids: ap.networks.map((network) => network.bssid),
          security: ap.best.security,
          claims: activeSite?.claims ?? [],
        }),
      }
    }
    const advertiser = map.advertisers.find((item) => item.id === pickedKey)
    if (!advertiser || isBroadcasting(advertiser.devices.map((device) => device.address), liveBle)) return null
    return {
      firstSeen: earliestSeen(advertiser.devices.map((device) => device.firstSeen)),
      lastSeen: latestSeen(advertiser.devices.map((device) => device.lastSeen)),
      heard: advertiser.devices.reduce((sum, device) => sum + (Number.isFinite(device.seenCount) ? device.seenCount : 0), 0),
      marks: quietBluetoothMarks({
        names: advertiser.devices.flatMap((device) => device.name?.trim() ? [device.name] : []),
        addresses: advertiser.devices.map((device) => device.address),
        claims: activeSite?.advertiserClaims ?? [],
      }),
    }
  })()

  return (
    <div className="panel fill-view">
      {!demo && <form className="signin" onSubmit={(event) => void searchPlace(event)}>
        <label>
          Country
          <input value={country} onChange={(event) => setCountry(event.target.value)} placeholder="US" maxLength={2} />
        </label>
        <label>
          Region
          <input value={region} onChange={(event) => setRegion(event.target.value)} placeholder="WA" />
        </label>
        <label>
          Locality
          <input value={locality} onChange={(event) => setLocality(event.target.value)} placeholder="Seattle" />
        </label>
        <label>
          Postal code
          <input value={postal} onChange={(event) => setPostal(event.target.value)} placeholder="98109" />
        </label>
        <button type="submit">Search my networks</button>
      </form>}
      {!demo && searchNote && <p className="note">{searchNote}</p>}
      {!demo && <form className="signin" onSubmit={(event) => void loadReplay(event)}>
        <label>
          Replay from
          <input type="datetime-local" value={replayFrom} onChange={(event) => setReplayFrom(event.target.value)} />
        </label>
        <label>
          Replay to
          <input type="datetime-local" value={replayTo} onChange={(event) => setReplayTo(event.target.value)} />
        </label>
        <button type="submit">Load replay</button>
        {replay.length > 1 && (
          <button type="button" onClick={() => setReplayPlaying((current) => !current)}>{replayPlaying ? 'Pause' : 'Play'}</button>
        )}
        {replayScan?.driveId && (
          <button type="button" className="danger" onClick={() => void removeReplayDrive()}>Delete this drive</button>
        )}
      </form>}
      {!demo && replayNote && <p className="note">{replayNote}{replayScan ? ` ${new Date(replayScan.observedAt).toLocaleString()}${replayScan.scannerLabel ? ` · ${replayScan.scannerLabel}` : ''}` : ''}</p>}
      {replay.length > 1 && (
        <input
          aria-label="Replay position"
          type="range"
          min={0}
          max={replay.length - 1}
          value={replayFrame}
          onChange={(event) => {
            setReplayPlaying(false)
            setReplayFrame(Number(event.target.value))
          }}
        />
      )}
      {!demo && !onDesktopApp() && <AskBox dataset="account" subscribed={subscribed} />}
      {onEditAnchor && (
        <div className="actions">
          <button type="button" onClick={onEditAnchor}>Joined network</button>
        </div>
      )}
      <ViewFilterBar
        kinds={kinds}
        onToggleKind={(kind) => setKinds((current) => {
          const next = new Set(current)
          if (next.has(kind)) next.delete(kind)
          else next.add(kind)
          return next
        })}
        showSites={showSites}
        onToggleSites={() => setShowSites((current) => !current)}
        motion={motion}
        motionCounts={motionCounts}
        onToggleMotion={(kind) => setMotion((current) => {
          const next = new Set(current)
          if (next.has(kind)) next.delete(kind)
          else next.add(kind)
          return next
        })}
        showQuiet={showQuiet}
        quietCount={motionCounts.quiet}
        onToggleQuiet={() => setShowQuiet((current) => !current)}
        showReach={showReach}
        onToggleReach={() => setShowReach((current) => !current)}
        securities={catalogSecurities.map((label) => ({ label, count: securityCounts.get(label) ?? 0 }))}
        hidden={hidden}
        onToggleSecurity={(label) => setHidden((current) => {
          const next = new Set(current)
          if (next.has(label)) next.delete(label)
          else next.add(label)
          return next
        })}
      />
      {kinds.size === 0 && <p className="empty">No signal types selected.</p>}
      <div className="map-frame">
        <div ref={host} className="map" />
      </div>
      {showOutputLog && <OutputLog pin={outputPin} />}
      <RadioDetail
        map={map}
        pinKey={pickedKey}
        mobility={pickedMobility}
        sites={sites}
        siteId={siteId}
        onPlaceSaved={onPlaceSaved}
        nameFor={nameFor}
        nameForGroup={nameForGroup}
        draftFor={draftFor}
        rename={rename}
        deviceFix={deviceFix}
        quietAdvertiserSeen={quietAdvertiserSeen}
        quietFacts={quietFacts}
      />
    </div>
  )
})
