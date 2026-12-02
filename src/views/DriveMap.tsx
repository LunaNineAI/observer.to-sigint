import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { activeDevice, blendedDevice, joinedRssi } from '../../shared/rangeLayout'
import { haversineMeters } from '../../shared/geo'
import { bssidMayTakePlace, radioAreas, type RadioArea, type SiteRecord } from '../../shared/sites'
import type { BuildingFootprint } from '../../shared/building'
import { sessionToken } from '../session'
import { labelIds } from '../../shared/accessPoints'
import {
  accessPointMobility,
  advertiserMobility,
  isBroadcasting,
  lastPlace,
  radioVisible,
  sceneLabels,
  type MotionFilter,
} from '../../shared/mobility'
import { estimateLabelSize, labelEdgeTowardAnchor, leaderIsClear, spreadLabels } from '../../shared/labelLayout'
import { channelLoadText } from '../../shared/qbss'
import { placeCovers, postalCellKey, postalLabel, samePostalCell, unionPostalCodes } from '../../shared/postal'
import type { CompactScan } from '../../shared/replay'
import { roomSignals, SIGNAL_COLORS, stackFor, stackSignals, type SignalKind, type SignalRow } from '../../shared/sources'
import { api, type WifiPlace } from '../api'
import { AskBox } from '../AskBox'
import { isDemoMode } from '../demo'
import { onMacApp } from '../native/drive'
import { floorLabel, eastNorthMeters, gpsGround, plottedHeight } from '../height'
import { signalPlace } from '../../shared/stationary'
import { mapBearing, setMapBearing } from '../mapBearing'
import { useScrollToSearch } from '../searchFocus'
import { SignalLegend, SignalStack } from '../SignalStack'
import { streetTiles } from '../tiles'
import { readMapPref, writeMapCamera, writeMapFilters } from '../viewPrefs'
import type { RadioFix } from '../../shared/anchor'
import type { MapState, Mobility, NetworkRecord, PlaceInfo, Room, ScenePing } from '../types'

const SITE_OVERLAY_COLOR = '#e6b15c'
const SITE_OVERLAY_KEY = 'observer.siteOverlay'

function readSiteOverlay(): boolean {
  try {
    return localStorage.getItem(SITE_OVERLAY_KEY) !== '0'
  } catch {
    return true
  }
}

function writeSiteOverlay(shown: boolean): void {
  try {
    localStorage.setItem(SITE_OVERLAY_KEY, shown ? '1' : '0')
  } catch {
    // The toggle still applies for this visit when storage is blocked.
  }
}

function levelLabel(map: MapState, network: NetworkRecord | null): string | null {
  const ground = gpsGround([
    { altitudeM: map.phone.altitudeM ?? null },
    ...map.networks.map((item) => ({ altitudeM: item.bestAltitudeM ?? null })),
  ])
  const point = network
    ? {
        altitudeM: network.bestAltitudeM ?? null,
        verticalAccuracyM: network.bestVerticalAccuracyM ?? null,
        relativeM: network.bestRelativeM ?? null,
      }
    : {
        altitudeM: map.phone.altitudeM ?? null,
        verticalAccuracyM: map.phone.verticalAccuracyM ?? null,
        relativeM: map.phone.relativeM ?? null,
      }
  return floorLabel(plottedHeight(point, ground))
}

type MapPin = {
  key: string
  text: string
  marker: L.CircleMarker
  leader: L.Polyline
  halo: L.Circle | null
  labelAt: L.LatLng | null
  width: number
  height: number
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

type PlaceCard = {
  title: string
  place: PlaceInfo | null
  postalCodes: string[]
  error: string
  floor: string | null
  ssids: string[]
  bestRssi: number | null
  lastSeen: string | null
  pinKey: string
  lat: number
  lon: number
  estimate: string | null
}

type PinTarget = {
  pinKey: string
  lat: number
  lon: number
  bssid?: string
  place: PlaceInfo | null
  level: string | null
  codes: string[]
  ssids: string[]
  bestRssi: number | null
  lastSeen: string | null
  estimate: string | null
}

type Located<T> = T & { bestLat: number; bestLon: number }

function located<T extends { bestLat: number | null; bestLon: number | null }>(items: T[]): Located<T> | undefined {
  return items.find((item): item is Located<T> => item.bestLat != null && item.bestLon != null)
}

function formatMeters(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

function plotNote(plot: { fix: RadioFix | null; distanceM: number | null; anchored: boolean; moving?: boolean } | null): string | null {
  if (!plot) return null
  if (plot.anchored) return 'Pinned location of the joined network.'
  if (plot.moving) return 'Last place this radio was heard.'
  if (plot.fix) return `Estimate within ${formatMeters(plot.fix.radiusM)} m.`
  if (plot.distanceM != null) return `About ${formatMeters(plot.distanceM)} m from this device.`
  return null
}

function apPlot(map: MapState, ap: MapState['accessPoints'][number], mobility: Mobility) {
  const anchor = map.anchor
  const anchored = Boolean(anchor && ap.networks.some((network) => network.bssid.toLowerCase() === anchor.bssid.toLowerCase()))
  if (anchored && anchor) return { lat: anchor.lat, lon: anchor.lon, fix: null as RadioFix | null, distanceM: null as number | null, anchored: true, moving: false }
  const lead = ap.networks[0]
  const distanceM = lead ? map.distances?.[`wifi:${lead.bssid.toLowerCase()}`] ?? null : null
  if (mobility === 'moving') {
    const place = lastPlace(ap.networks)
    if (place) return { lat: place.lat, lon: place.lon, fix: null as RadioFix | null, distanceM, anchored: false, moving: true }
  }
  let fix: RadioFix | null = null
  for (const network of ap.networks) {
    const next = map.fixes?.[`wifi:${network.bssid.toLowerCase()}`]
    if (next && (!fix || next.radiusM < fix.radiusM)) fix = next
  }
  if (fix) return { lat: fix.lat, lon: fix.lon, fix, distanceM, anchored: false, moving: false }
  const spot = located(ap.networks)
  if (!spot) return null
  return { lat: spot.bestLat, lon: spot.bestLon, fix, distanceM, anchored: false, moving: false }
}

function advertiserPlot(map: MapState, advertiser: MapState['advertisers'][number], mobility: Mobility) {
  const lead = advertiser.devices[0]
  const distanceM = lead ? map.distances?.[`bluetooth:${lead.address.toLowerCase()}`] ?? null : null
  if (mobility === 'moving') {
    const place = lastPlace(advertiser.devices)
    if (place) return { lat: place.lat, lon: place.lon, fix: null as RadioFix | null, distanceM, anchored: false, moving: true }
  }
  let fix: RadioFix | null = null
  for (const device of advertiser.devices) {
    const next = map.fixes?.[`bluetooth:${device.address.toLowerCase()}`]
    if (next && (!fix || next.radiusM < fix.radiusM)) fix = next
  }
  if (fix) return { lat: fix.lat, lon: fix.lon, fix, distanceM, anchored: false, moving: false }
  const spot = located(advertiser.devices)
  if (!spot) return null
  return { lat: spot.bestLat, lon: spot.bestLon, fix, distanceM, anchored: false, moving: false }
}

function pinForCard(map: MapState, pinKey: string, mobility: Mobility = 'static'): PinTarget | null {
  if (pinKey === 'phone') {
    if (map.phone.lat == null || map.phone.lon == null) return null
    return {
      pinKey,
      lat: map.phone.lat,
      lon: map.phone.lon,
      place: null,
      level: levelLabel(map, null),
      codes: map.postalCodes ?? [],
      ssids: [],
      bestRssi: null,
      lastSeen: null,
      estimate: null,
    }
  }
  if (pinKey === 'device' && map.anchor?.deviceLat != null && map.anchor.deviceLon != null) {
    return {
      pinKey,
      lat: map.anchor.deviceLat,
      lon: map.anchor.deviceLon,
      place: null,
      level: null,
      codes: [],
      ssids: [],
      bestRssi: null,
      lastSeen: null,
      estimate: 'Pinned location of this device.',
    }
  }
  if (pinKey === 'anchor' && map.anchor) {
    return {
      pinKey,
      lat: map.anchor.lat,
      lon: map.anchor.lon,
      bssid: map.anchor.bssid,
      place: null,
      level: null,
      codes: [],
      ssids: [map.anchor.ssid || 'Hidden network'],
      bestRssi: null,
      lastSeen: null,
      estimate: 'Pinned location of the joined network.',
    }
  }
  const ap = map.accessPoints.find((item) => item.id === pinKey)
  const plot = ap ? apPlot(map, ap, mobility) : null
  const radio = ap ? located(ap.networks) ?? ap.networks[0] : undefined
  if (!ap || !plot || !radio) return null
  return {
    pinKey,
    lat: plot.lat,
    lon: plot.lon,
    bssid: radio.bssid,
    place: radio.place,
    level: levelLabel(map, radio),
    codes: unionPostalCodes(ap.networks.map((network) => network.postalCodes)),
    ssids: ap.ssids.length > 0 ? ap.ssids : ['Hidden'],
    bestRssi: ap.best.bestRssi,
    lastSeen: ap.networks.map((network) => network.lastSeen).sort().at(-1) ?? null,
    estimate: plotNote(plot),
  }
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

function withRooms(signals: SignalRow[], rooms: Room[]): SignalRow[] {
  const merged = [...signals]
  for (const signal of rooms.flatMap(roomSignals)) {
    if (signal.kind === 'gps' && merged.some((row) => row.kind === 'gps')) continue
    if (merged.some((row) => row.kind === signal.kind && row.title === signal.title && row.detail === signal.detail)) continue
    merged.push(signal)
  }
  return merged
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

function leadReading(records: { id: string; rssi: number }[]): { id: string; rssi: number } | null {
  const id = leadId(records.map((record) => record.id))
  if (!id) return null
  const match = records.find((record) => record.id.trim().toLowerCase() === id)
  if (!match || !Number.isFinite(match.rssi)) return null
  return { id, rssi: match.rssi }
}

function screenPan(bearingDeg: number, x: number, y: number): { x: number; y: number } {
  const radians = (bearingDeg * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

type DrawnPlot = {
  lat: number
  lon: number
  fix: RadioFix | null
  distanceM: number | null
  anchored: boolean
  moving: boolean
}

function placeAround<T extends DrawnPlot>(
  plot: T | null,
  origin: { lat: number; lon: number } | null,
  id: string,
  rssi: number | null,
): T | null {
  if (!plot || plot.anchored || !origin || rssi == null) return plot
  const place = signalPlace(origin, id, rssi)
  if (!place) return plot
  return { ...plot, lat: place.lat, lon: place.lon, fix: null, distanceM: place.radiusM }
}

function deviceBearing(from: { lat: number; lon: number }, to: { lat: number; lon: number }): number {
  const { east, north } = eastNorthMeters(from.lat, from.lon, to.lat, to.lon)
  if (Math.hypot(east, north) < 1) return 0
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360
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
      const element = tip.getElement()
      if (element) {
        const turn = mapBearing(mapView)
        const base = element.style.transform.replace(/\s*rotate\([^)]*\)/g, '').trim()
        element.style.transform = turn ? `${base} rotate(${turn}deg)`.trim() : base
        element.style.transformOrigin = 'center center'
      }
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

function attachLabel(marker: L.CircleMarker, text: string, key: string, group: L.LayerGroup): MapPin {
  marker.bindTooltip(text, {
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
  return { key, text, marker, leader, halo: null, labelAt: null, width: size.width, height: size.height }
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
    const element = tip.getElement()
    if (element) {
      const turn = mapBearing(mapView)
      const base = element.style.transform.replace(/\s*rotate\([^)]*\)/g, '').trim()
      element.style.transform = turn ? `${base} rotate(${turn}deg)`.trim() : base
      element.style.transformOrigin = 'center center'
    }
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
    fillOpacity: dashed ? 0.08 : 0.08,
    dashArray: dashed ? '4 6' : undefined,
  })
}

function syncRadioPins(
  mapView: L.Map,
  group: L.LayerGroup,
  stable: Map<string, MapPin>,
  wanted: WantedPin[],
  pickedKey: string | null,
) {
  const keep = new Set(wanted.map((item) => item.key))
  for (const [key, pin] of stable) {
    if (keep.has(key)) continue
    pin.marker.remove()
    pin.leader.remove()
    pin.halo?.remove()
    stable.delete(key)
  }
  for (const item of wanted) {
    const existing = stable.get(item.key)
    if (!existing) {
      const halo = item.halo ? rangeHalo(item.lat, item.lon, item.halo.radius, item.halo.color, true).addTo(group) : null
      const marker = L.circleMarker([item.lat, item.lon], item.style).addTo(group)
      const pin = attachLabel(marker, item.text, item.key, group)
      pin.halo = halo
      marker.on('click', item.onClick)
      stable.set(item.key, pin)
      continue
    }
    existing.marker.setLatLng([item.lat, item.lon])
    existing.marker.setStyle(item.style)
    if (item.style.radius != null) existing.marker.setRadius(item.style.radius)
    if (existing.text !== item.text) {
      existing.marker.setTooltipContent(item.text)
      existing.text = item.text
      const size = estimateLabelSize(item.text)
      existing.width = size.width
      existing.height = size.height
    }
    existing.marker.off('click')
    existing.marker.on('click', item.onClick)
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
  }
  const list = [...stable.values()]
  placeFreshLabels(mapView, list, pickedKey)
  for (const pin of list) {
    if (pin.labelAt) retargetLeader(mapView, pin, list)
  }
}

export function DriveMap({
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
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
}) {
  const demo = isDemoMode()
  const [areas, setAreas] = useState<{ label: string; area: RadioArea }[]>([])
  const [showSites, setShowSites] = useState(readSiteOverlay)
  const [kinds, setKinds] = useState<Set<SignalKind>>(() => new Set(readMapPref().kinds))
  const [motion, setMotion] = useState<Set<MotionFilter>>(() => new Set(readMapPref().motion))
  const [showQuiet, setShowQuiet] = useState(() => readMapPref().showQuiet)
  const host = useRef<HTMLDivElement>(null)
  const leaflet = useRef<L.Map | null>(null)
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
  const deviceLayer = useRef<L.LayerGroup | null>(null)
  const contextLayer = useRef<L.LayerGroup | null>(null)
  const deviceMark = useRef<L.CircleMarker | null>(null)
  const deviceHalo = useRef<L.Circle | null>(null)
  const devicePath = useRef<L.Polyline | null>(null)
  const deviceJoin = useRef<L.Polyline | null>(null)
  const pathCursor = useRef<L.LatLng | null>(null)
  const followDevice = useRef(readMapPref().camera == null)
  const sawDevice = useRef(false)
  const programmaticMove = useRef(false)
  const refreshPins = useRef<() => void>(() => {})
  const [card, setCard] = useState<PlaceCard | null>(null)
  const refreshKey = useRef<string | null>(null)
  const lookupGeneration = useRef(0)
  const [busy, setBusy] = useState(false)
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const pickedRef = useRef(pickedKey)
  pickedRef.current = pickedKey
  const remembered = useRef(new Map<string, PlaceInfo>())
  const stacks = useMemo(
    () => (map
      ? stackSignals({
        networks: map.networks,
        devices: map.devices,
        cells: map.cells,
        movers: map.movers,
        phone: map.phone,
        accessPoints: map.accessPoints,
        advertisers: map.advertisers,
      })
      : []),
    [map],
  )
  const roomsByAp = useMemo(() => {
    const byAp = new Map<string, Room[]>()
    if (!map) return byAp
    const apByBssid = new Map(map.accessPoints.flatMap((ap) => ap.networks.map((network) => [network.bssid, ap.id] as const)))
    for (const room of map.rooms) {
      const apId = room.originBssid ? apByBssid.get(room.originBssid) : undefined
      if (apId) byAp.set(apId, [...(byAp.get(apId) ?? []), room])
    }
    return byAp
  }, [map])
  const labels = useMemo(() => sceneLabels(history), [history])
  const liveWifi = useMemo(() => {
    const latest = history.at(-1)
    if (!latest) return null
    return new Set(latest.networks.map((network) => network.bssid.toLowerCase()))
  }, [history])
  const liveBle = useMemo(() => {
    const latest = history.at(-1)
    if (!latest) return null
    return new Set(latest.devices.map((device) => device.address.toLowerCase()))
  }, [history])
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

  useLayoutEffect(() => {
    if (!host.current || leaflet.current) return
    const container = host.current
    const next = L.map(container, { zoomControl: true })
    const leaders = next.createPane('label-leaders')
    leaders.style.zIndex = '640'
    leaders.style.pointerEvents = 'none'
    streetTiles().addTo(next)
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
    next.on('zoomend', retarget)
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
        const pan = screenPan(mapBearing(next), strafe * step, -forward * step)
        next.panBy([pan.x, pan.y], { animate: false })
      }
      frame = window.requestAnimationFrame(tick)
    }
    frame = window.requestAnimationFrame(tick)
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
      next.remove()
      leaflet.current = null
    }
  }, [])

  useEffect(() => {
    writeMapFilters({
      kinds: [...kinds],
      motion: [...motion],
      showQuiet,
    })
  }, [kinds, motion, showQuiet])

  useLayoutEffect(() => {
    const mapView = leaflet.current
    const group = layer.current
    const devices = deviceLayer.current
    const context = contextLayer.current
    if (!mapView || !group || !devices || !context || !map) return
    const circleBssids = new Set(map.circle.map((network) => network.bssid))
    const anchor = map.anchor ?? null
    const rssi = anchor ? joinedRssi(
      [...map.accessPoints.flatMap((ap) => ap.networks), ...map.networks],
      anchor.bssid,
    ) : null
    const gps = map.phone.lat != null && map.phone.lon != null ? { lat: map.phone.lat, lon: map.phone.lon } : null
    const blendOrigin = anchor && rssi != null ? blendedDevice({ lat: anchor.lat, lon: anchor.lon }, gps, rssi) : null
    const shown = blendOrigin ?? activeDevice(map.phone, anchor, history)
    const relative = anchor?.deviceLat != null && anchor.deviceLon != null
    const wanted: WantedPin[] = []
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
        onClick: () => {
          setPickedKey('device')
          const target = pinForCard(map, 'device')
          if (target) void openCard('This device', target)
        },
      })
    }
    let anchorDrawn = false
    if (kinds.has('wifi')) {
      for (const ap of map.accessPoints) {
        const mobility = mobilityById.wifi.get(ap.id) ?? 'unknown'
        if (!radioVisible({
          mobility,
          broadcasting: isBroadcasting(ap.networks.map((network) => network.bssid), liveWifi),
          motion,
          showQuiet,
        })) continue
        const lead = leadReading(ap.networks.map((network) => ({ id: network.bssid, rssi: network.lastRssi })))
        const plot = placeAround(apPlot(map, ap, mobility), blendOrigin, lead?.id ?? '', lead?.rssi ?? null)
        if (!plot) continue
        if (plot.anchored) anchorDrawn = true
        const title = nameForGroup(labelIds(ap), ap.label)
        const caption = plot.anchored ? `${title} · joined` : plot.moving ? `${title} · moving` : title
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
          halo: plot.fix ? { radius: plot.fix.radiusM, color: SIGNAL_COLORS.wifi } : null,
          onClick: () => {
            setPickedKey(ap.id)
            const target = pinForCard(map, ap.id, mobility)
            if (target) void openCard(title, target)
          },
        })
      }
    }
    if (map.anchor && !anchorDrawn) {
      const title = map.anchor.ssid || 'Joined network'
      wanted.push({
        key: 'anchor',
        lat: map.anchor.lat,
        lon: map.anchor.lon,
        text: `${title} · joined`,
        style: { radius: 9, color: '#f5d76e', fillColor: '#f5d76e', fillOpacity: 1, weight: 1 },
        halo: null,
        onClick: () => {
          setPickedKey('anchor')
          const target = pinForCard(map, 'anchor')
          if (target) void openCard(title, target)
        },
      })
    }
    if (kinds.has('bluetooth')) for (const advertiser of map.advertisers) {
      const mobility = mobilityById.ble.get(advertiser.id) ?? 'unknown'
      if (!radioVisible({
        mobility,
        broadcasting: isBroadcasting(advertiser.devices.map((device) => device.address), liveBle),
        motion,
        showQuiet,
      })) continue
      const lead = leadReading(advertiser.devices.map((device) => ({ id: device.address, rssi: device.lastRssi })))
      const plot = placeAround(advertiserPlot(map, advertiser, mobility), blendOrigin, lead?.id ?? '', lead?.rssi ?? null)
      if (!plot) continue
      const name = nameForGroup(labelIds(advertiser), advertiser.label)
      const caption = plot.moving
        ? `${name} · moving`
        : advertiser.named ? name : `${name} · ${advertiser.devices.length}`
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
        halo: plot.fix ? { radius: plot.fix.radiusM, color: SIGNAL_COLORS.bluetooth } : null,
        onClick: () => setPickedKey(advertiser.id),
      })
    }
    const folded = new Set([...roomsByAp.values()].flat())
    for (const room of map.rooms) {
      if (room.lat == null || room.lon == null || folded.has(room) || !kinds.has(room.originKind)) continue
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
        halo: { radius, color },
        onClick: () => setPickedKey(cell.key),
      })
    }
    syncRadioPins(mapView, group, stablePins.current, wanted, pickedRef.current)
    pins.current = [...stablePins.current.values()]
    refreshPins.current = () => {
      const view = leaflet.current
      if (!view) return
      const list = [...stablePins.current.values()]
      for (const pin of list) {
        if (pin.labelAt) retargetLeader(view, pin, list)
      }
    }
    const title = nameFor('phone', 'This device')
    if (shown) {
      const here = L.latLng(shown.lat, shown.lon)
      if (!deviceMark.current) {
        deviceMark.current = L.circleMarker(here, {
          radius: 8,
          color: '#f1f1f2',
          fillColor: SIGNAL_COLORS.gps,
          fillOpacity: 1,
        }).addTo(devices)
        deviceMark.current.bindTooltip(title, {
          permanent: true,
          direction: 'center',
          className: 'map-label',
          offset: [0, -16],
          interactive: true,
          opacity: 1,
        })
      } else {
        deviceMark.current.setLatLng(here)
        deviceMark.current.setTooltipContent(title)
      }
      deviceMark.current.off('click')
      deviceMark.current.on('click', () => {
        setPickedKey('phone')
        const target = pinForCard(map, 'phone') ?? {
          pinKey: 'phone',
          lat: shown.lat,
          lon: shown.lon,
          place: null,
          level: null,
          codes: [],
          ssids: [],
          bestRssi: null,
          lastSeen: null,
          estimate: null,
        }
        void openCard(title, {
          ...target,
          lat: shown.lat,
          lon: shown.lon,
          estimate: blendOrigin
            ? 'Placed from the joined access point.'
            : relative
              ? 'Placed relative to the access point.'
              : target.estimate,
        })
      })
      if (kinds.has('gps')) {
        if (!deviceHalo.current) {
          deviceHalo.current = L.circle(here, {
            radius: map.radiusM,
            color: '#7dcea0',
            weight: 1,
            fillOpacity: 0.08,
          }).addTo(devices)
        } else {
          deviceHalo.current.setLatLng(here)
          deviceHalo.current.setRadius(map.radiusM)
        }
      } else if (deviceHalo.current) {
        deviceHalo.current.remove()
        deviceHalo.current = null
      }
      if (!devicePath.current) {
        devicePath.current = L.polyline([here], { color: '#7dcea0', weight: 3, opacity: 0.85 }).addTo(devices)
        pathCursor.current = here
      }
      const first = !sawDevice.current
      const stepped = pathCursor.current != null && pathCursor.current.distanceTo(here) >= DEVICE_PATH_M
      if (stepped) {
        devicePath.current.addLatLng(here)
        pathCursor.current = here
      }
      if (first) sawDevice.current = true
      if ((first || stepped) && followDevice.current) {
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
    context.clearLayers()
    if (showSites) for (const item of areas) {
      const circle = L.circle([item.area.lat, item.area.lon], {
        radius: item.area.radiusM,
        color: SITE_OVERLAY_COLOR,
        weight: 1,
        fillOpacity: 0.06,
      }).addTo(context)
      circle.bindTooltip(`${item.label}. Approximate area from the walks. Transmit power is unknown.`, { sticky: true })
    }
    if (building && building.ring.length > 2) {
      L.polygon(building.ring.map((point) => [point.lat, point.lon]), {
        color: '#c6c8cc',
        weight: 1,
        fillOpacity: 0.06,
      }).addTo(context)
    }
    const bearing = building
      ? building.bearingDeg
      : shown && map.anchor
        ? deviceBearing(shown, map.anchor)
        : 0
    setMapBearing(mapView, bearing)
    mapView.invalidateSize()
  }, [map, roomsByAp, nameFor, nameForGroup, areas, showSites, kinds, history, building, mobilityById, liveWifi, liveBle, motion, showQuiet])

  useEffect(() => {
    if (demo || !sessionToken()) {
      setAreas([])
      return
    }
    let stop = false
    void api.sites().then((sites) => {
      if (!stop) setAreas(radioAreas(sites))
    }).catch(() => undefined)
    return () => {
      stop = true
    }
  }, [demo, map])

  useEffect(() => {
    for (const pin of pins.current) {
      const element = pin.marker.getTooltip()?.getElement()
      element?.classList.toggle('is-picked', pin.key === pickedKey)
      if (pin.key === pickedKey) pin.marker.getTooltip()?.bringToFront()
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
      if (!broadcasting) setShowQuiet(true)
    }
    setPickedKey(focusId)
    const ap = map.accessPoints.find((item) => item.id === focusId)
    if (!ap) return
    const title = nameForGroup(labelIds(ap), ap.label)
    const target = pinForCard(map, focusId, mobilityById.wifi.get(focusId) ?? 'static')
    if (target) void openCard(title, target)
  }, [focusId, map, nameForGroup, mobilityById, liveWifi, liveBle])

  useEffect(() => {
    if (!map || !pickedKey) return
    const kind = pinKind(map, pickedKey)
    if (kind && !kinds.has(kind)) {
      setPickedKey(null)
      setCard(null)
      return
    }
    const mobility = mobilityById.wifi.get(pickedKey) ?? mobilityById.ble.get(pickedKey)
    if (!mobility) return
    const ap = map.accessPoints.find((item) => item.id === pickedKey)
    const advertiser = map.advertisers.find((item) => item.id === pickedKey)
    const ids = ap
      ? ap.networks.map((network) => network.bssid)
      : advertiser?.devices.map((device) => device.address) ?? []
    const heard = ap ? liveWifi : liveBle
    if (ids.length > 0 && !radioVisible({
      mobility,
      broadcasting: isBroadcasting(ids, heard),
      motion,
      showQuiet,
    })) {
      setPickedKey(null)
      setCard(null)
    }
  }, [map, pickedKey, kinds, mobilityById, liveWifi, liveBle, motion, showQuiet])

  useScrollToSearch(focusId)

  async function openCard(title: string, target: PinTarget) {
    const generation = ++lookupGeneration.current
    const { pinKey, lat, lon, bssid, level, codes } = target
    const known = [target.place, remembered.current.get(pinKey)].find((place) => place && placeCovers(place, lat, lon)) ?? null
    const ready = known && 'elevationM' in known ? known : null
    const facts = {
      ssids: target.ssids,
      bestRssi: target.bestRssi,
      lastSeen: target.lastSeen,
      postalCodes: codes,
      pinKey,
      lat,
      lon,
      estimate: target.estimate,
    }
    const claimedAp = !bssid || bssidMayTakePlace(bssid, sites.flatMap((site) => site.claims), map?.anchor?.bssid ?? null)
    if (demo || !claimedAp) {
      setCard({ title, place: null, floor: level, ...facts, error: '' })
      return
    }
    if (ready) {
      setCard({ title, place: ready, floor: level, ...facts, error: ready.crossStreets.length === 0 ? 'Cross streets were not available.' : '' })
      return
    }
    if (!navigator.onLine) {
      setCard({
        title,
        place: null,
        floor: level,
        ...facts,
        error: 'The address will be looked up when the device is online.',
      })
      return
    }
    setBusy(true)
    setCard({ title, place: null, floor: level, ...facts, error: '' })
    try {
      const result = await api.place({ bssid, lat, lon })
      if (generation !== lookupGeneration.current) return
      if (!result.place) {
        setCard({ title, place: null, floor: level, ...facts, error: '' })
        return
      }
      remembered.current.set(pinKey, result.place)
      const postalCodes = unionPostalCodes([codes, result.postalCodes, result.network?.postalCodes])
      setCard({ title, place: result.place, floor: level, ...facts, postalCodes, error: result.place.crossStreets.length === 0 ? 'Cross streets were not available.' : '' })
      onPlaceSaved?.()
    } catch (error) {
      if (generation !== lookupGeneration.current) return
      const offline = !navigator.onLine || error instanceof TypeError
      setCard({
        title,
        place: null,
        floor: level,
        ...facts,
        error: offline ? 'The address will be looked up when the device is online.' : error instanceof Error ? error.message : 'Lookup failed',
      })
    } finally {
      if (generation === lookupGeneration.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!map || !card) return
    const pin = pinForCard(map, card.pinKey, mobilityById.wifi.get(card.pinKey) ?? mobilityById.ble.get(card.pinKey) ?? 'static')
    if (!pin) return
    if (!samePostalCell(card.lat, card.lon, pin.lat, pin.lon)) {
      const key = `${card.pinKey}:${postalCellKey(pin.lat, pin.lon)}`
      if (refreshKey.current === key) return
      refreshKey.current = key
      void openCard(card.title, pin)
      return
    }
    refreshKey.current = null
    const postalCodes = unionPostalCodes([card.postalCodes, pin.codes])
    if (postalCodes.join('\n') === card.postalCodes.join('\n')) return
    setCard({ ...card, postalCodes })
  }, [map, card, mobilityById])

  const pickedRoom = map?.rooms.find((room) => room.id === pickedKey) ?? null
  const pickedStack = pickedKey ? stackFor(stacks, pickedKey) : null
  const pickedSignals: SignalRow[] = pickedRoom
    ? roomSignals(pickedRoom)
    : withRooms(pickedStack?.signals ?? [], pickedStack?.keys.flatMap((key) => roomsByAp.get(key) ?? []) ?? [])
  const pickedId = pickedRoom?.id ?? pickedStack?.id ?? pickedKey ?? ''
  const pickedFallback = pickedRoom?.originLabel
    ?? (pickedStack ? nameForGroup(pickedStack.labelIds, pickedStack.label) : null)
    ?? card?.title
    ?? 'Selection'
  const pickedAdvertiser = map?.advertisers.find((item) => item.id === pickedKey) ?? null
  const advertiserNote = map && pickedAdvertiser
    ? plotNote(advertiserPlot(map, pickedAdvertiser, mobilityById.ble.get(pickedAdvertiser.id) ?? 'unknown'))
    : null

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
      }).addTo(group).bindTooltip([row.ssid, row.country, row.region ?? row.state, row.locality ?? row.city, row.postal ?? row.zip].filter(Boolean).join(' '))
    }
    if (spots.length > 0) mapView.fitBounds(L.latLngBounds(spots.map((row) => [row.lat, row.lon])), { maxZoom: 14, padding: [24, 24] })
  }, [results])

  async function searchPlace(event: { preventDefault: () => void }) {
    event.preventDefault()
    setSearchNote('')
    try {
      const networks = await api.wifiSearch({ country, region, locality, postal })
      setResults(networks)
      setSearchNote(networks.length === 0 ? 'No networks in this account match that place.' : `${networks.length} network${networks.length === 1 ? '' : 's'} in this account.`)
    } catch (reason: unknown) {
      setResults([])
      setSearchNote(reason instanceof Error ? reason.message : 'The search failed')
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
    const path = replay.slice(0, replayFrame + 1).flatMap((scan) => (
      scan.lat == null || scan.lon == null ? [] : [[scan.lat, scan.lon] as [number, number]]
    ))
    if (path.length > 1) L.polyline(path, { color: '#7dcea0', weight: 3 }).addTo(group)
    const current = replay[replayFrame]
    if (!current || current.lat == null || current.lon == null) return
    for (const network of current.wifi) {
      L.circleMarker([current.lat, current.lon], { radius: 5, color: '#3d8bfd', fillOpacity: 0.8 })
        .addTo(group)
        .bindTooltip([network.ssid || network.bssid, channelLoadText(network)].filter(Boolean).join(' · '))
    }
    for (const device of current.bluetooth) {
      L.circleMarker([current.lat, current.lon], { radius: 4, color: '#c9a0dc', fillOpacity: 0.8 })
        .addTo(group)
        .bindTooltip([device.name, device.address].filter(Boolean).join(' · '))
    }
  }, [replay, replayFrame])

  async function loadReplay(event: { preventDefault: () => void }) {
    event.preventDefault()
    setReplayNote('')
    try {
      const scans = await api.replay(new Date(replayFrom).toISOString(), new Date(replayTo).toISOString())
      setReplay(scans)
      setReplayFrame(0)
      setReplayPlaying(scans.length > 1)
      setReplayNote(scans.length === 0 ? 'No scans in that range.' : `${scans.length} scan${scans.length === 1 ? '' : 's'}.`)
    } catch (reason: unknown) {
      setReplay([])
      setReplayNote(reason instanceof Error ? reason.message : 'Replay failed')
    }
  }

  async function removeReplayDrive() {
    const driveId = replay[replayFrame]?.driveId
    if (!driveId) return
    await api.deleteDrive(driveId)
    setReplay((current) => current.filter((scan) => scan.driveId !== driveId))
  }

  const replayScan = replay[replayFrame] ?? null
  const pickedLoad = channelLoadText(map?.networks.find((network) => pickedStack?.keys.includes(network.bssid)))
  const placeLine = [card?.place?.country, card?.place?.region, card?.place?.locality, card?.place?.postal].filter(Boolean).join(' · ')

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
      {!demo && !onMacApp() && <AskBox dataset="account" subscribed={subscribed} />}
      {onEditAnchor && (
        <div className="actions">
          <button type="button" onClick={onEditAnchor}>Joined network</button>
        </div>
      )}
      <SignalLegend
        ariaLabel="Map layers"
        selected={kinds}
        onToggle={(kind) => {
          setKinds((current) => {
            const next = new Set(current)
            if (next.has(kind)) next.delete(kind)
            else next.add(kind)
            return next
          })
        }}
      >
        {areas.length > 0 && (
          <button
            type="button"
            className={showSites ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={showSites}
            onClick={() => setShowSites((current) => {
              const next = !current
              writeSiteOverlay(next)
              return next
            })}
          >
            <i style={{ background: SITE_OVERLAY_COLOR }} />
            Sites
          </button>
        )}
        {(['static', 'moving'] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            className={motion.has(kind) ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={motion.has(kind)}
            onClick={() => setMotion((current) => {
              const next = new Set(current)
              if (next.has(kind)) next.delete(kind)
              else next.add(kind)
              return next
            })}
          >
            {kind === 'static' ? 'Static' : 'Moving'}
          </button>
        ))}
        <button
          type="button"
          className={showQuiet ? 'filter-chip active' : 'filter-chip'}
          aria-pressed={showQuiet}
          onClick={() => setShowQuiet((current) => !current)}
        >
          Not broadcasting
        </button>
      </SignalLegend>
      {kinds.size === 0 && <p className="empty">No signal types selected.</p>}
      <div className="map-frame">
        <div ref={host} className="map" />
      </div>
      {pickedSignals.length > 0 && (
        <article className="card" data-search-id={pickedKey ?? undefined}>
          <SignalStack id={pickedId} fallback={pickedFallback} signals={pickedSignals} draftFor={draftFor} rename={rename} />
          {pickedSignals.some((signal) => signal.kind === 'wifi') && <p>{pickedLoad ?? 'Not reported by this radio.'}</p>}
          {advertiserNote && <p>{advertiserNote}</p>}
        </article>
      )}
      {card && (
        <article className="card">
          <h2>{nameFor(pickedId || 'place', card.title)}</h2>
          {card.ssids.length > 0 && <p>{card.ssids.length === 1 ? 'SSID' : 'SSIDs'} {card.ssids.join(', ')}</p>}
          {card.bestRssi != null && <p>Best signal {card.bestRssi} dBm</p>}
          {card.estimate && <p>{card.estimate}</p>}
          {card.lastSeen && <p>Last seen {new Date(card.lastSeen).toLocaleString()}</p>}
          {busy && <p>Looking up the address.</p>}
          {card.floor && <p>{card.floor}</p>}
          {card.place && (
            <>
              {placeLine && <p>{placeLine}</p>}
              <p>{card.place.address}</p>
              <p>Cross streets: {card.place.crossStreets.length > 0 ? card.place.crossStreets.join(' and ') : 'None found'}</p>
              {card.place.elevationM != null && <p>Ground elevation {card.place.elevationM.toFixed(1)} m (Open-Meteo)</p>}
            </>
          )}
          {postalLabel(card.postalCodes) && <p>{postalLabel(card.postalCodes)}</p>}
          {card.error && <p className="warn">{card.error}</p>}
        </article>
      )}
    </div>
  )
}
