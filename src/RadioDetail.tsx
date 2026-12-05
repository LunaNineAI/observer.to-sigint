import { useEffect, useMemo, useRef, useState } from 'react'
import { labelIds } from '../shared/accessPoints'
import type { RadioFix } from '../shared/anchor'
import { floorLabel, gpsGround, plottedHeight } from './height'
import { lastPlace, staticPlace } from '../shared/mobility'
import { channelLoadText } from '../shared/qbss'
import { placeCovers, postalCellKey, postalLabel, samePostalCell, unionPostalCodes } from '../shared/postal'
import { roomSignals, stackFor, stackSignals, type SignalRow } from '../shared/sources'
import { assumeWifi } from '../shared/assumedProduct'
import { accessPointRangeM } from '../shared/pathloss'
import { currentBusinesses, signalOrientation, uniquePlacePin } from '../shared/nearbyBusiness'
import { bssidMayTakePlace, type SiteRecord } from '../shared/sites'
import { formatFixedLength, formatTenthLength, type UnitSystem } from '../shared/units'
import { api } from './api'
import { isDemoMode } from './demo'
import { useUnitSystem } from './unitSystem'
import { SignalStack } from './SignalStack'
import type { MapState, Mobility, NetworkRecord, PlaceInfo, Room } from './types'

export type DeviceFix = {
  lat: number
  lon: number
  estimate: string | null
}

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

export function plotNote(plot: { fix: RadioFix | null; distanceM: number | null; anchored: boolean; moving?: boolean } | null, system: UnitSystem = 'metric'): string | null {
  if (!plot) return null
  if (plot.anchored) return 'Pinned location of the joined network.'
  if (plot.moving) return 'Last place this radio was heard.'
  if (plot.fix) return `Estimate within ${formatTenthLength(plot.fix.radiusM, system)}.`
  if (plot.distanceM != null) return `About ${formatTenthLength(plot.distanceM, system)} from this device.`
  return null
}

export function apPlot(map: MapState, ap: MapState['accessPoints'][number], mobility: Mobility) {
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
  const spot = staticPlace(ap.networks)
  if (!spot) return null
  return { lat: spot.lat, lon: spot.lon, fix, distanceM, anchored: false, moving: false }
}

export function advertiserPlot(map: MapState, advertiser: MapState['advertisers'][number], mobility: Mobility) {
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
  const spot = staticPlace(advertiser.devices)
  if (!spot) return null
  return { lat: spot.lat, lon: spot.lon, fix, distanceM, anchored: false, moving: false }
}

function pinForCard(map: MapState, pinKey: string, mobility: Mobility = 'static', system: UnitSystem = 'metric'): PinTarget | null {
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
    estimate: plotNote(plot, system),
  }
}

function withRooms(signals: SignalRow[], rooms: Room[], system: UnitSystem): SignalRow[] {
  const merged = [...signals]
  for (const signal of rooms.flatMap((room) => roomSignals(room, system))) {
    if (signal.kind === 'gps' && merged.some((row) => row.kind === 'gps')) continue
    if (merged.some((row) => row.kind === signal.kind && row.title === signal.title && row.detail === signal.detail)) continue
    merged.push(signal)
  }
  return merged
}

function sameAdvertiser(id: string, key: string): boolean {
  return id === key || `bluetooth:${id}` === key
}

export function RadioDetail({
  map,
  pinKey,
  mobility = 'static',
  sites = [],
  siteId = null,
  onPlaceSaved,
  nameFor,
  nameForGroup,
  draftFor,
  rename,
  deviceFix = null,
  quietAdvertiserSeen = null,
  quietFacts = null,
}: {
  map: MapState | null
  pinKey: string | null
  mobility?: Mobility
  sites?: SiteRecord[]
  siteId?: string | null
  onPlaceSaved?: () => void
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
  deviceFix?: DeviceFix | null
  quietAdvertiserSeen?: string | null
  quietFacts?: { firstSeen: string | null; lastSeen: string | null; heard: number; marks: { tag: string; detail: string }[] } | null
}) {
  const demo = isDemoMode()
  const system = useUnitSystem()
  const [card, setCard] = useState<PlaceCard | null>(null)
  const [busy, setBusy] = useState(false)
  const remembered = useRef(new Map<string, PlaceInfo>())
  const lookupGeneration = useRef(0)
  const refreshKey = useRef<string | null>(null)
  const openedFor = useRef<string | null>(null)
  const cardRef = useRef(card)
  cardRef.current = card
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
        system,
      })
      : []),
    [map, system],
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

  function targetFor(key: string): PinTarget | null {
    if (!map) return null
    const target = pinForCard(map, key, mobility, system)
    const ap = map.accessPoints.find((item) => item.id === key)
    if (target && ap) {
      const names = ap.networks.flatMap((network) => (network.hidden || !network.ssid ? [] : [network.ssid]))
      const venue = uniquePlacePin(names, currentBusinesses(sites.find((site) => site.id === siteId) ?? {}))
      const lead = ap.networks.reduce((best, network) => network.lastRssi > best.lastRssi ? network : best)
      const assumed = assumeWifi({ bssid: lead.bssid, ssid: lead.ssid, hidden: lead.hidden, vendorOuis: lead.vendorOuis })
      const reach = assumed?.category === 'Access Point' ? accessPointRangeM(lead.lastRssi, lead.band) : null
      const anchored = Boolean(map.anchor && ap.networks.some((network) => network.bssid.toLowerCase() === map.anchor?.bssid.toLowerCase()))
      if (!anchored && (venue || reach != null)) {
        return {
          ...target,
          lat: venue?.lat ?? target.lat,
          lon: venue?.lon ?? target.lon,
          level: venue ? null : target.level,
          estimate: reach != null ? `About ${formatTenthLength(reach, system)} from this device.` : target.estimate,
        }
      }
    }
    if (key !== 'phone' || !deviceFix) return target
    const base = target ?? {
      pinKey: 'phone',
      lat: deviceFix.lat,
      lon: deviceFix.lon,
      place: null,
      level: null,
      codes: map.postalCodes ?? [],
      ssids: [],
      bestRssi: null,
      lastSeen: null,
      estimate: null,
    }
    return { ...base, lat: deviceFix.lat, lon: deviceFix.lon, estimate: deviceFix.estimate ?? base.estimate }
  }

  function titleFor(key: string): string {
    if (!map) return 'Selection'
    if (key === 'phone' || key === 'device') return 'This device'
    if (key === 'anchor') return map.anchor?.ssid || 'Joined network'
    const ap = map.accessPoints.find((item) => item.id === key)
    if (ap) return nameForGroup(labelIds(ap), ap.label)
    const advertiser = map.advertisers.find((item) => sameAdvertiser(item.id, key))
    if (advertiser) return nameForGroup(labelIds(advertiser), advertiser.label)
    return map.rooms.find((item) => item.id === key)?.originLabel ?? 'Selection'
  }

  async function openCard(title: string, target: PinTarget) {
    const generation = ++lookupGeneration.current
    const { pinKey: key, lat, lon, bssid, level, codes } = target
    const known = [target.place, remembered.current.get(key)].find((place) => place && placeCovers(place, lat, lon)) ?? null
    const ready = known && 'elevationM' in known ? known : null
    const facts = {
      ssids: target.ssids,
      bestRssi: target.bestRssi,
      lastSeen: target.lastSeen,
      postalCodes: codes,
      pinKey: key,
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
      remembered.current.set(key, result.place)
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
    if (!pinKey) {
      openedFor.current = null
      setCard(null)
      return
    }
    const target = targetFor(pinKey)
    if (!target) {
      setCard(null)
      return
    }
    if (openedFor.current === pinKey && cardRef.current?.pinKey === pinKey) return
    openedFor.current = pinKey
    void openCard(titleFor(pinKey), target)
  }, [pinKey, map, deviceFix, mobility, sites])

  useEffect(() => {
    if (!map || !card || !pinKey || card.pinKey !== pinKey) return
    const pin = targetFor(pinKey)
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
  }, [map, card, pinKey, deviceFix, mobility])

  const pickedRoom = map?.rooms.find((room) => room.id === pinKey) ?? null
  const pickedStack = pinKey ? stackFor(stacks, pinKey) : null
  const pickedSignals: SignalRow[] = pickedRoom
    ? roomSignals(pickedRoom, system)
    : withRooms(pickedStack?.signals ?? [], pickedStack?.keys.flatMap((key) => roomsByAp.get(key) ?? []) ?? [], system)
  const pickedId = pickedRoom?.id ?? pickedStack?.id ?? pinKey ?? ''
  const pickedFallback = pickedRoom?.originLabel
    ?? (pickedStack ? nameForGroup(pickedStack.labelIds, pickedStack.label) : null)
    ?? card?.title
    ?? 'Selection'
  const pickedAdvertiser = map?.advertisers.find((item) => pinKey != null && sameAdvertiser(item.id, pinKey)) ?? null
  const advertiserNote = map && pickedAdvertiser ? plotNote(advertiserPlot(map, pickedAdvertiser, mobility), system) : null
  const pickedLoad = channelLoadText(map?.networks.find((network) => pickedStack?.keys.includes(network.bssid)))
  const placeLine = [card?.place?.country, card?.place?.region, card?.place?.locality, card?.place?.postal].filter(Boolean).join(' · ')
  const orientation = signalOrientation({
    wifi: map?.accessPoints.find((item) => item.id === pinKey)?.networks,
    bluetooth: pickedAdvertiser?.devices,
    enrichments: pickedStack?.enrichments,
    businesses: currentBusinesses(sites.find((site) => site.id === siteId) ?? {}),
  })
  if (!pinKey || (pickedSignals.length === 0 && !card)) return null

  return (
    <>
      {pickedSignals.length > 0 && (
        <article className="card" data-search-id={pinKey}>
          <SignalStack
            id={pickedId}
            fallback={pickedFallback}
            signals={pickedSignals}
            assumed={orientation.assumed}
            business={orientation.business}
            draftFor={draftFor}
            rename={rename}
          />
          {pickedSignals.some((signal) => signal.kind === 'wifi') && <p>{pickedLoad ?? 'Not reported by this radio.'}</p>}
          {advertiserNote && <p>{advertiserNote}</p>}
          {pickedAdvertiser && quietAdvertiserSeen && !quietFacts?.lastSeen && <p>Last seen {new Date(quietAdvertiserSeen).toLocaleString()}</p>}
          {quietFacts?.firstSeen && <p>First seen {new Date(quietFacts.firstSeen).toLocaleString()}</p>}
          {quietFacts?.lastSeen && !card?.lastSeen && <p>Last seen {new Date(quietFacts.lastSeen).toLocaleString()}</p>}
          {quietFacts && quietFacts.heard > 0 && <p>Heard {quietFacts.heard} time{quietFacts.heard === 1 ? '' : 's'}</p>}
          {quietFacts?.marks.map((mark) => <p className="warn" key={mark.tag}>{mark.detail}</p>)}
        </article>
      )}
      {card && (
        <article className="card">
          <h2>{nameFor(pickedId || 'place', card.title)}</h2>
          {orientation.assumed && <p className="orientation-note">{orientation.assumed}</p>}
          {orientation.business && <p className="orientation-note">{orientation.business}</p>}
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
              {card.place.elevationM != null && <p>Ground elevation {formatFixedLength(card.place.elevationM, system)} (Open-Meteo)</p>}
            </>
          )}
          {postalLabel(card.postalCodes) && <p>{postalLabel(card.postalCodes)}</p>}
          {card.error && <p className="warn">{card.error}</p>}
        </article>
      )}
    </>
  )
}
