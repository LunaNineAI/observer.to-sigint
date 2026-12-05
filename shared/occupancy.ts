import { listedDrone, type AirSweep, type HeardRadio, type RemoteId } from './channel.js'
import { classifyBody, splitTracks, trackCount } from './csi.js'
import { pointInSite, type SiteBoundary } from './sites.js'

export type OccupantClass = 'human' | 'pet' | 'robot' | 'drone' | 'unknown'
export type BodyClass = Exclude<OccupantClass, 'drone'>

export interface ClassRoster {
  human: number
  pet: number
  robot: number
  drone: number
}

export interface RosterHours {
  startMinute: number
  endMinute: number
}

export interface OccupantRoom {
  id: string
  siteId: string
  name: string
  nodeIds: number[]
  roster: ClassRoster
  alertOnUnknown: boolean
  hours: RosterHours | null
}

export interface SiteAlarmHours extends RosterHours {
  timeZone: string
}

export interface OccupantSettings {
  ouis: string[]
  names: string[]
  siteCaps: Record<string, ClassRoster>
  orgCap: ClassRoster | null
  siteHours: Record<string, SiteAlarmHours>
}

export interface BodySnapshot {
  roomId: string
  class: BodyClass
  count: number
  confidence: 'low' | 'medium'
  nodeIds: number[]
  calibrated: boolean
  interference: boolean
}

export interface DroneSnapshot {
  siteId: string | null
  roomId: string | null
  aircraftId: string | null
  lat: number | null
  lon: number | null
  altitudeM: number | null
  speedMps: number | null
  channel: number | null
  widthMhz: number | null
  confidence: 'low' | 'medium'
  heardAtMac: boolean
  id: RemoteId | null
}

export interface OccupantPlace {
  orgId: string
  orgName: string
  siteId: string
  siteName: string
  boundary: SiteBoundary
}

export interface OccupantAlert {
  eventId: string
  orgId: string
  orgName: string
  siteId: string
  siteName: string
  roomId: string | null
  roomName: string | null
  class: OccupantClass
  count: number
  expected: number
  confidence: 'low' | 'medium'
  nodeIds: number[]
  evidence: 'MEASURED'
  observedAt: string
  detail: string
  channel: number | null
  widthMhz: number | null
  aircraftId: string | null
  lat: number | null
  lon: number | null
  heardAtMac: boolean
}

const CLASSES: OccupantClass[] = ['human', 'pet', 'robot', 'drone', 'unknown']
const ROSTER_KEYS = ['human', 'pet', 'robot', 'drone'] as const
const BODY_KEYS = ['human', 'pet', 'robot'] as const

export function emptyRoster(): ClassRoster {
  return { human: 0, pet: 0, robot: 0, drone: 0 }
}

export function emptySettings(): OccupantSettings {
  return { ouis: [], names: [], siteCaps: {}, orgCap: null, siteHours: {} }
}

export interface NodeMotion {
  nodeId: number
  scores: readonly number[]
  rateHz: number
  presence: boolean
  moving: boolean
  calibrated: boolean
  interference: boolean
}

export function bodiesFromNodes(rooms: readonly OccupantRoom[], nodes: readonly NodeMotion[], emitter: boolean): BodySnapshot[] {
  return rooms.flatMap((room) => {
    const mine = nodes.filter((node) => room.nodeIds.includes(node.nodeId))
    if (mine.length === 0) return []
    const labels = mine.map((node) => ({
      node,
      label: classifyBody(node.scores, node.rateHz, emitter),
    }))
    const active = labels.filter((row) => row.node.presence && row.node.calibrated && !row.node.interference)
    const split = splitTracks(active.map((row) => ({ active: true, cadenceHz: row.label.cadenceHz })))
    const count = trackCount(split)
    if (count < 1) return []
    const classes = new Set(active.map((row) => row.label.class))
    const kind: BodyClass = classes.size === 1 ? [...classes][0] : 'unknown'
    return [{
      roomId: room.id,
      class: kind,
      count,
      confidence: classes.size === 1 && active.every((row) => row.label.confidence === 'medium') ? 'medium' : 'low',
      nodeIds: active.map((row) => row.node.nodeId),
      calibrated: mine.every((node) => node.calibrated),
      interference: mine.some((node) => node.interference),
    }]
  })
}

export function persistentEmitter(
  radios: readonly HeardRadio[],
  history: Readonly<Record<string, readonly number[]>>,
  settings: OccupantSettings = emptySettings(),
  macInsideSite = false,
): boolean {
  return radios.some((radio) => {
    const rssi = history[radio.address] ?? []
    if (rssi.length < 3) return false
    if (Math.max(...rssi) - Math.min(...rssi) < 4) return false
    return !listedDrone({
      address: radio.address,
      name: radio.name,
      rssi,
      ouis: settings.ouis,
      names: settings.names,
      macInsideSite,
    })
  })
}

export function dronesFromSweep(input: {
  sweep: AirSweep
  radios: readonly HeardRadio[]
  history: Readonly<Record<string, readonly number[]>>
  names: Readonly<Record<string, string | null>>
  settings: OccupantSettings
  macSiteId: string | null
}): DroneSnapshot[] {
  const drones: DroneSnapshot[] = []
  const remoteChannels = new Set(input.sweep.remoteIds.flatMap((hit) => hit.channel == null ? [] : [hit.channel]))
  for (const hit of input.sweep.remoteIds) {
    const positioned = hit.id.lat != null && hit.id.lon != null
    drones.push({
      siteId: positioned ? null : input.macSiteId,
      roomId: null,
      aircraftId: hit.id.aircraftId,
      lat: hit.id.lat,
      lon: hit.id.lon,
      altitudeM: hit.id.altitudeM,
      speedMps: hit.id.speedMps,
      channel: hit.channel,
      widthMhz: hit.widthMhz,
      confidence: 'medium',
      heardAtMac: !positioned,
      id: hit.id,
    })
  }
  for (const radio of input.radios) {
    if (radio.channel != null && remoteChannels.has(radio.channel)) continue
    const rssi = input.history[radio.address] ?? []
    if (!listedDrone({
      address: radio.address,
      name: input.names[radio.address] ?? radio.name,
      rssi,
      ouis: input.settings.ouis,
      names: input.settings.names,
      macInsideSite: input.macSiteId != null,
    })) continue
    drones.push({
      siteId: input.macSiteId,
      roomId: null,
      aircraftId: null,
      lat: null,
      lon: null,
      altitudeM: null,
      speedMps: null,
      channel: radio.channel,
      widthMhz: radio.widthMhz,
      confidence: 'low',
      heardAtMac: true,
      id: null,
    })
  }
  return drones
}

export function hoursOpen(hours: RosterHours | null, now: Date): boolean {
  if (!hours) return true
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes()
  if (hours.startMinute === hours.endMinute) return true
  if (hours.startMinute < hours.endMinute) return minute >= hours.startMinute && minute < hours.endMinute
  return minute >= hours.startMinute || minute < hours.endMinute
}

const ZONE_NAME = /^[A-Za-z0-9_+-]{1,64}(?:\/[A-Za-z0-9_+-]{1,64}){0,2}$/

export function validTimeZone(zone: string): boolean {
  if (!ZONE_NAME.test(zone)) return false
  try {
    Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0)
    return true
  } catch {
    return false
  }
}

export function localMinute(now: Date, timeZone: string): number | null {
  if (!validTimeZone(timeZone)) return null
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now)
  const hour = Number(parts.find((part) => part.type === 'hour')?.value)
  const minute = Number(parts.find((part) => part.type === 'minute')?.value)
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null
  const normalized = hour === 24 ? 0 : hour
  if (normalized < 0 || normalized > 23) return null
  return normalized * 60 + minute
}

export function alarmArmed(hours: SiteAlarmHours | null | undefined, now: Date): boolean {
  if (!hours || hours.startMinute === hours.endMinute) return false
  const minute = localMinute(now, hours.timeZone)
  if (minute == null) return false
  if (hours.startMinute < hours.endMinute) return minute < hours.startMinute || minute >= hours.endMinute
  return minute < hours.startMinute && minute >= hours.endMinute
}

export function movementDetail(roomName: string): string {
  const name = roomName.replace(/\s+/g, ' ').trim().slice(0, 80) || 'room'
  return `Movement in the ${name} outside normal hours.`
}

export function motionEventId(siteId: string, roomId: string, observedAt: string): string {
  return `${siteId}:${roomId}:motion:${observedAt.slice(0, 16)}`
}

export function judgeMotionAlarm(input: {
  observedAt: string
  now: Date
  places: readonly OccupantPlace[]
  rooms: readonly OccupantRoom[]
  bodies: readonly BodySnapshot[]
  settings: OccupantSettings
  macSiteId: string | null
  presence: Readonly<Record<string, boolean>>
}): { alerts: OccupantAlert[]; presence: Record<string, boolean> } {
  if (!input.macSiteId) return { alerts: [], presence: { ...input.presence } }
  const place = input.places.find((item) => item.siteId === input.macSiteId)
  const armed = place != null && alarmArmed(input.settings.siteHours[input.macSiteId], input.now)
  const presence = { ...input.presence }
  const alerts: OccupantAlert[] = []
  for (const room of input.rooms) {
    if (room.siteId !== input.macSiteId) continue
    const state = roomAlarmState(input.bodies, room.id)
    if (state === 'hold') continue
    if (state === 'clear') {
      presence[room.id] = false
      continue
    }
    const was = input.presence[room.id] === true
    presence[room.id] = true
    if (was || !armed || !place) continue
    const body = input.bodies.find((item) => item.roomId === room.id && item.calibrated && !item.interference && item.count >= 1 && item.class !== 'pet')
    if (!body) continue
    alerts.push(motionAlert(place, room, body, input.observedAt))
  }
  return { alerts, presence }
}

export function acceptOccupantAlert(
  alert: OccupantAlert,
  rooms: readonly OccupantRoom[],
  siteNames: ReadonlyMap<string, string>,
): OccupantAlert | null {
  const siteName = siteNames.get(alert.siteId)?.replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!siteName) return null
  const named = { ...alert, siteName }
  const motion = named.roomId != null && named.eventId === motionEventId(named.siteId, named.roomId, named.observedAt)
  if (motion) {
    if (named.class === 'pet' || named.class === 'drone') return null
    const room = rooms.find((item) => item.id === named.roomId && item.siteId === named.siteId)
    if (!room) return null
    return { ...named, roomName: room.name, detail: movementDetail(room.name) }
  }
  if (named.roomId && !rooms.some((item) => item.id === named.roomId && item.siteId === named.siteId)) return null
  const detail = named.detail.replace(/\s+/g, ' ').trim()
  if (!detail) return null
  return { ...named, detail }
}

function roomAlarmState(bodies: readonly BodySnapshot[], roomId: string): 'alarm' | 'clear' | 'hold' {
  const mine = bodies.filter((body) => body.roomId === roomId)
  const usable = mine.filter((body) => body.calibrated && !body.interference)
  if (usable.some((body) => body.count >= 1 && body.class !== 'pet')) return 'alarm'
  if (usable.length > 0 || mine.length === 0) return 'clear'
  return 'hold'
}

function motionAlert(place: OccupantPlace, room: OccupantRoom, body: BodySnapshot, observedAt: string): OccupantAlert {
  return {
    eventId: motionEventId(place.siteId, room.id, observedAt),
    orgId: place.orgId,
    orgName: place.orgName,
    siteId: place.siteId,
    siteName: place.siteName,
    roomId: room.id,
    roomName: room.name,
    class: body.class,
    count: body.count,
    expected: 0,
    confidence: body.confidence,
    nodeIds: body.nodeIds.slice(0, 16),
    evidence: 'MEASURED',
    observedAt,
    detail: movementDetail(room.name),
    channel: null,
    widthMhz: null,
    aircraftId: null,
    lat: null,
    lon: null,
    heardAtMac: false,
  }
}

export function judgeOccupancy(input: {
  observedAt: string
  now: Date
  places: readonly OccupantPlace[]
  rooms: readonly OccupantRoom[]
  bodies: readonly BodySnapshot[]
  drones: readonly DroneSnapshot[]
  settings: OccupantSettings
}): OccupantAlert[] {
  const alerts: OccupantAlert[] = []
  const placeBySite = new Map(input.places.map((place) => [place.siteId, place]))
  for (const room of input.rooms) {
    const place = placeBySite.get(room.siteId)
    if (!place) continue
    const expected = expectedRoster(room, input.now)
    const counts = new Map<BodyClass, { count: number; confidence: 'low' | 'medium'; nodeIds: number[] }>()
    for (const body of input.bodies) {
      if (body.roomId !== room.id || !body.calibrated || body.interference || body.count < 1) continue
      const current = counts.get(body.class) ?? { count: 0, confidence: body.confidence, nodeIds: [] }
      current.count += body.count
      current.nodeIds = [...current.nodeIds, ...body.nodeIds]
      if (body.confidence === 'low') current.confidence = 'low'
      counts.set(body.class, current)
    }
    for (const [kind, row] of counts) {
      const allowed = kind === 'unknown' ? (room.alertOnUnknown ? 0 : Number.POSITIVE_INFINITY) : expected[kind]
      if (row.count <= allowed) continue
      alerts.push(bodyAlert(place, room, kind, row.count, Number.isFinite(allowed) ? allowed : 0, row.confidence, row.nodeIds, input.observedAt))
    }
  }
  for (const place of input.places) {
    const cap = input.settings.siteCaps[place.siteId]
    if (!cap) continue
    const siteRooms = input.rooms.filter((room) => room.siteId === place.siteId)
    const totals = observedBodies(siteRooms, input.bodies)
    for (const kind of BODY_KEYS) {
      const row = totals[kind]
      if (row.count <= cap[kind]) continue
      const only = row.rooms.length === 1 ? siteRooms.find((room) => room.id === row.rooms[0]) ?? null : null
      alerts.push(capAlert(place, only, kind, row, cap[kind], 'building', input.observedAt))
    }
  }
  const orgCap = input.settings.orgCap
  const orgPlace = input.places[0]
  if (orgCap && orgPlace) {
    const totals = observedBodies(input.rooms, input.bodies)
    for (const kind of BODY_KEYS) {
      const row = totals[kind]
      if (row.count <= orgCap[kind]) continue
      alerts.push(capAlert(orgPlace, null, kind, row, orgCap[kind], 'organization', input.observedAt))
    }
  }
  const dronesBySite = new Map<string, DroneSnapshot[]>()
  for (const drone of input.drones) {
    const siteId = droneSite(drone, input.places)
    if (!siteId) continue
    const list = dronesBySite.get(siteId) ?? []
    list.push(drone)
    dronesBySite.set(siteId, list)
  }
  let orgDrones = 0
  const orgExpected = capped(orgRoster(input.places, input.rooms, input.now, input.settings), input.settings.orgCap)
  for (const place of input.places) {
    const heard = dronesBySite.get(place.siteId) ?? []
    orgDrones += heard.length
    const buildingExpected = capped(sumRooms(input.rooms.filter((room) => room.siteId === place.siteId), input.now), input.settings.siteCaps[place.siteId] ?? null).drone
    if (heard.length <= buildingExpected && orgDrones <= orgExpected.drone) continue
    for (const drone of heard) {
      alerts.push(droneAlert(place, drone, heard.length, buildingExpected, input.observedAt))
    }
  }
  return alerts
}

export function asOccupantRoom(value: unknown): OccupantRoom | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<OccupantRoom>
  if (typeof row.id !== 'string' || typeof row.siteId !== 'string' || typeof row.name !== 'string') return null
  const name = row.name.trim()
  if (!name || name.length > 80) return null
  const roster = asRoster(row.roster)
  if (!roster) return null
  const nodeIds = Array.isArray(row.nodeIds) ? row.nodeIds.filter((item): item is number => Number.isInteger(item) && item >= 0 && item < 256).slice(0, 16) : []
  return {
    id: row.id,
    siteId: row.siteId,
    name,
    nodeIds,
    roster,
    alertOnUnknown: row.alertOnUnknown === true,
    hours: asHours(row.hours),
  }
}

export function asOccupantAlert(value: unknown): OccupantAlert | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<OccupantAlert>
  if (typeof row.eventId !== 'string' || row.eventId.length < 8 || row.eventId.length > 180) return null
  if (typeof row.orgId !== 'string' || typeof row.siteId !== 'string') return null
  if (typeof row.detail !== 'string' || !row.detail.trim() || row.detail.length > 240) return null
  if (row.evidence !== 'MEASURED') return null
  if (typeof row.class !== 'string' || !CLASSES.includes(row.class)) return null
  if (typeof row.observedAt !== 'string' || Number.isNaN(Date.parse(row.observedAt))) return null
  if (typeof row.count !== 'number' || row.count < 1 || row.count > 100) return null
  return {
    eventId: row.eventId,
    orgId: row.orgId,
    orgName: text(row.orgName, 80) || 'Workspace',
    siteId: row.siteId,
    siteName: text(row.siteName, 80) || 'Site',
    roomId: typeof row.roomId === 'string' ? row.roomId : null,
    roomName: typeof row.roomName === 'string' ? text(row.roomName, 80) : null,
    class: row.class,
    count: row.count,
    expected: typeof row.expected === 'number' && row.expected >= 0 ? Math.min(100, row.expected) : 0,
    confidence: row.confidence === 'medium' ? 'medium' : 'low',
    nodeIds: Array.isArray(row.nodeIds) ? row.nodeIds.filter((item): item is number => Number.isInteger(item)).slice(0, 16) : [],
    evidence: 'MEASURED',
    observedAt: new Date(row.observedAt).toISOString(),
    detail: row.detail.trim(),
    channel: finiteInt(row.channel),
    widthMhz: row.widthMhz === 20 || row.widthMhz === 40 || row.widthMhz === 80 ? row.widthMhz : null,
    aircraftId: typeof row.aircraftId === 'string' ? text(row.aircraftId, 24) : null,
    lat: finite(row.lat),
    lon: finite(row.lon),
    heardAtMac: row.heardAtMac === true,
  }
}

export function asOccupantSettings(value: unknown): OccupantSettings {
  if (!value || typeof value !== 'object') return emptySettings()
  const row = value as Partial<OccupantSettings>
  const siteCaps: Record<string, ClassRoster> = {}
  if (row.siteCaps && typeof row.siteCaps === 'object') {
    for (const [siteId, roster] of Object.entries(row.siteCaps)) {
      const parsed = asRoster(roster)
      if (parsed) siteCaps[siteId] = parsed
    }
  }
  return {
    ouis: stringList(row.ouis, 32, 8).filter((item) => /^[0-9a-f]{2}(:[0-9a-f]{2}){2}$/.test(item)),
    names: stringList(row.names, 32, 40),
    siteCaps,
    orgCap: asRoster(row.orgCap),
    siteHours: asSiteHours(row.siteHours),
  }
}

function observedBodies(rooms: readonly OccupantRoom[], bodies: readonly BodySnapshot[]): Record<BodyClass, { count: number; confidence: 'low' | 'medium'; nodeIds: number[]; rooms: string[] }> {
  const totals = {
    human: emptyTotal(),
    pet: emptyTotal(),
    robot: emptyTotal(),
    unknown: emptyTotal(),
  }
  const roomIds = new Set(rooms.map((room) => room.id))
  for (const body of bodies) {
    if (!roomIds.has(body.roomId) || !body.calibrated || body.interference || body.count < 1) continue
    const row = totals[body.class]
    row.count += body.count
    row.nodeIds.push(...body.nodeIds)
    if (!row.rooms.includes(body.roomId)) row.rooms.push(body.roomId)
    if (body.confidence === 'low') row.confidence = 'low'
  }
  return totals
}

function emptyTotal(): { count: number; confidence: 'low' | 'medium'; nodeIds: number[]; rooms: string[] } {
  return { count: 0, confidence: 'medium', nodeIds: [], rooms: [] }
}

function capAlert(
  place: OccupantPlace,
  room: OccupantRoom | null,
  kind: BodyClass,
  row: { count: number; confidence: 'low' | 'medium'; nodeIds: number[] },
  expected: number,
  scope: 'building' | 'organization',
  observedAt: string,
): OccupantAlert {
  const noun = kind === 'human' ? 'human-like mover' : kind === 'pet' ? 'pet-like mover' : kind === 'robot' ? 'robot-like mover' : 'unknown mover'
  const where = room ? `the ${room.name}` : scope === 'building' ? place.siteName : place.orgName
  const detail = row.count === 1
    ? `a ${noun} in ${where} is over the ${scope} roster`
    : `${row.count} ${noun}s in ${where} are over the ${scope} roster`
  return {
    eventId: scope === 'building'
      ? `${place.siteId}:building:${kind}:${observedAt.slice(0, 16)}`
      : `${place.orgId}:org:${kind}:${observedAt.slice(0, 16)}`,
    orgId: place.orgId,
    orgName: place.orgName,
    siteId: place.siteId,
    siteName: place.siteName,
    roomId: room?.id ?? null,
    roomName: room?.name ?? null,
    class: kind,
    count: row.count,
    expected,
    confidence: row.confidence,
    nodeIds: row.nodeIds.slice(0, 16),
    evidence: 'MEASURED',
    observedAt,
    detail,
    channel: null,
    widthMhz: null,
    aircraftId: null,
    lat: null,
    lon: null,
    heardAtMac: false,
  }
}

function bodyAlert(
  place: OccupantPlace,
  room: OccupantRoom,
  kind: BodyClass,
  count: number,
  expected: number,
  confidence: 'low' | 'medium',
  nodeIds: number[],
  observedAt: string,
): OccupantAlert {
  const noun = kind === 'human' ? 'human-like mover' : kind === 'pet' ? 'pet-like mover' : kind === 'robot' ? 'robot-like mover' : 'unknown mover'
  const detail = count === 1 ? `a ${noun} in the ${room.name}` : `${count} ${noun}s in the ${room.name}`
  return {
    eventId: `${place.siteId}:${room.id}:${kind}:${observedAt.slice(0, 16)}`,
    orgId: place.orgId,
    orgName: place.orgName,
    siteId: place.siteId,
    siteName: place.siteName,
    roomId: room.id,
    roomName: room.name,
    class: kind,
    count,
    expected,
    confidence,
    nodeIds,
    evidence: 'MEASURED',
    observedAt,
    detail,
    channel: null,
    widthMhz: null,
    aircraftId: null,
    lat: null,
    lon: null,
    heardAtMac: false,
  }
}

function droneAlert(place: OccupantPlace, drone: DroneSnapshot, count: number, expected: number, observedAt: string): OccupantAlert {
  const detail = drone.heardAtMac && drone.lat == null ? 'a drone radio heard at this Mac' : 'a drone broadcast at this position'
  const key = drone.aircraftId ?? (drone.lat != null ? `${drone.lat.toFixed(5)},${drone.lon?.toFixed(5)}` : 'mac')
  return {
    eventId: `${place.siteId}:drone:${key}:${observedAt.slice(0, 16)}`,
    orgId: place.orgId,
    orgName: place.orgName,
    siteId: place.siteId,
    siteName: place.siteName,
    roomId: null,
    roomName: null,
    class: 'drone',
    count,
    expected,
    confidence: drone.confidence,
    nodeIds: [],
    evidence: 'MEASURED',
    observedAt,
    detail,
    channel: drone.channel,
    widthMhz: drone.widthMhz,
    aircraftId: drone.aircraftId,
    lat: drone.lat,
    lon: drone.lon,
    heardAtMac: drone.heardAtMac,
  }
}

function droneSite(drone: DroneSnapshot, places: readonly OccupantPlace[]): string | null {
  if (drone.lat != null && drone.lon != null) {
    const inside = places.find((place) => pointInSite(drone.lat as number, drone.lon as number, place.boundary))
    return inside?.siteId ?? null
  }
  if (drone.heardAtMac && drone.siteId && places.some((place) => place.siteId === drone.siteId)) return drone.siteId
  return null
}

function expectedRoster(room: OccupantRoom, now: Date): ClassRoster {
  const open = hoursOpen(room.hours, now)
  return {
    human: open ? room.roster.human : 0,
    pet: open ? room.roster.pet : 0,
    robot: open ? room.roster.robot : 0,
    drone: room.roster.drone,
  }
}

function sumRooms(rooms: readonly OccupantRoom[], now: Date): ClassRoster {
  return rooms.reduce((sum, room) => {
    const roster = expectedRoster(room, now)
    return {
      human: sum.human + roster.human,
      pet: sum.pet + roster.pet,
      robot: sum.robot + roster.robot,
      drone: sum.drone + roster.drone,
    }
  }, emptyRoster())
}

function orgRoster(places: readonly OccupantPlace[], rooms: readonly OccupantRoom[], now: Date, settings: OccupantSettings): ClassRoster {
  return places.reduce((sum, place) => {
    const building = capped(sumRooms(rooms.filter((room) => room.siteId === place.siteId), now), settings.siteCaps[place.siteId] ?? null)
    return {
      human: sum.human + building.human,
      pet: sum.pet + building.pet,
      robot: sum.robot + building.robot,
      drone: sum.drone + building.drone,
    }
  }, emptyRoster())
}

function capped(sum: ClassRoster, cap: ClassRoster | null): ClassRoster {
  if (!cap) return sum
  return {
    human: Math.min(sum.human, cap.human),
    pet: Math.min(sum.pet, cap.pet),
    robot: Math.min(sum.robot, cap.robot),
    drone: Math.min(sum.drone, cap.drone),
  }
}

function asRoster(value: unknown): ClassRoster | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<ClassRoster>
  const roster = emptyRoster()
  for (const key of ROSTER_KEYS) {
    const count = row[key]
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > 100) return null
    roster[key] = count
  }
  return roster
}

function asSiteHours(value: unknown): Record<string, SiteAlarmHours> {
  if (!value || typeof value !== 'object') return {}
  const hours: Record<string, SiteAlarmHours> = {}
  for (const [siteId, row] of Object.entries(value).slice(0, 32)) {
    if (!/^[0-9a-f-]{36}$/i.test(siteId)) continue
    if (!row || typeof row !== 'object') continue
    const parsed = asHours(row)
    const zone = (row as { timeZone?: unknown }).timeZone
    if (!parsed || typeof zone !== 'string' || !validTimeZone(zone)) continue
    hours[siteId] = { startMinute: parsed.startMinute, endMinute: parsed.endMinute, timeZone: zone }
  }
  return hours
}

function asHours(value: unknown): RosterHours | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<RosterHours>
  if (!Number.isInteger(row.startMinute) || !Number.isInteger(row.endMinute)) return null
  if ((row.startMinute ?? -1) < 0 || (row.startMinute ?? 0) > 1439) return null
  if ((row.endMinute ?? -1) < 0 || (row.endMinute ?? 0) > 1439) return null
  return { startMinute: row.startMinute as number, endMinute: row.endMinute as number }
}

function stringList(value: unknown, limit: number, length: number): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length > 0 && item.length <= length)
    .slice(0, limit)
}

function text(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function finiteInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null
}
