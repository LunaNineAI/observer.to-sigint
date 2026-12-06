import { useEffect, useMemo, useRef, useState } from 'react'
import { errorText, logError } from '../../shared/outputLog'
import { useLoggedError } from '../OutputLog'
import type { AirSweep, HeardRadio } from '../../shared/channel'
import type { LiveNodeFrame } from '../../shared/csi'
import {
  alarmArmed,
  bodiesFromNodes,
  dronesFromSweep,
  emptySettings,
  judgeOccupancy,
  persistentEmitter,
  type BodyClass,
  type OccupantPlace,
  type OccupantRoom,
  type OccupantSettings,
} from '../../shared/occupancy'
import { occupancyFixture } from '../../shared/occupancyFixture'
import { pointInSite, type SiteRecord } from '../../shared/sites'
import { useAccount } from '../AccountBar'
import { api } from '../api'
import { sessionToken } from '../session'

export function OccupancyView({
  fixture,
  onNotice,
}: {
  fixture: boolean
  onNotice: (lines: string[]) => void
}) {
  if (fixture) return <FixtureBoard onNotice={onNotice} />
  return <LiveBoard onNotice={onNotice} />
}

function FixtureBoard({ onNotice }: { onNotice: (lines: string[]) => void }) {
  const [sample] = useState(occupancyFixture)
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    onNotice([sample.notice])
  }, [onNotice, sample.notice])
  useEffect(() => {
    drawWaterfall(canvas.current, sample.amplitudes)
  }, [sample.amplitudes])
  return (
    <section className="card occupancy-grid">
      <div>
        <h2>Occupancy</h2>
        <p>Fixture view. Nothing is saved. Each class is a hypothesis.</p>
      </div>
      <NodeTable nodes={sample.nodes.map((node) => ({
        nodeId: node.nodeId,
        rssi: node.rssi,
        rateHz: node.rateHz,
        presence: node.presence,
        moving: node.moving,
        calibrated: node.calibrated,
        interference: false,
        loss: node.loss,
      }))} />
      <ChannelTable channels={sample.channels} noiseUnknown={false} />
      <TrackTable tracks={sample.tracks} />
      <canvas ref={canvas} className="waterfall" width={640} height={160} />
    </section>
  )
}

function LiveBoard({ onNotice }: { onNotice: (lines: string[]) => void }) {
  const account = useAccount()
  const bridge = window.wifiMapping?.occupancy
  const [sites, setSites] = useState<SiteRecord[]>([])
  const [rooms, setRooms] = useState<OccupantRoom[]>([])
  const [settings, setSettings] = useState<OccupantSettings>(emptySettings())
  const [allowText, setAllowText] = useState('')
  const [listening, setListening] = useState(false)
  const [udpError, setUdpError] = useState('')
  const [error, setError] = useLoggedError()
  const [nodes, setNodes] = useState<Record<number, LiveNodeFrame>>({})
  const [scores, setScores] = useState<Record<number, number[]>>({})
  const [sweep, setSweep] = useState<AirSweep | null>(null)
  const [radios, setRadios] = useState<HeardRadio[]>([])
  const [history, setHistory] = useState<Record<string, number[]>>({})
  const [names, setNames] = useState<Record<string, string | null>>({})
  const [columns, setColumns] = useState<number[][]>([])
  const canvas = useRef<HTMLCanvasElement>(null)
  const posted = useRef(new Set<string>())
  const org = workspaceOf(account)

  useEffect(() => {
    if (!sessionToken()) return
    let stop = false
    void Promise.all([api.sites(), api.occupantRooms(), api.occupantSettings()]).then(([nextSites, nextRooms, nextSettings]) => {
      if (stop) return
      setSites(nextSites)
      setRooms(nextRooms)
      setSettings(nextSettings)
    }).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : 'Occupancy records could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [])

  useEffect(() => {
    if (!bridge) return
    let stop = false
    void bridge.status().then((status) => {
      if (stop) return
      setListening(status.listening)
      setAllowText(status.allow.join(', '))
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'Occupancy listening could not be read.'))
    })
    const onNode = (payload: unknown) => {
      const frame = asFrame(payload)
      if (!frame) return
      setNodes((current) => ({ ...current, [frame.nodeId]: frame }))
      setScores((current) => ({
        ...current,
        [frame.nodeId]: [...(current[frame.nodeId] ?? []), frame.score].slice(-64),
      }))
      if (frame.amplitudes.length) setColumns((current) => [...current, frame.amplitudes].slice(-48))
    }
    const onSweep = (payload: unknown) => {
      const parsed = asSweep(payload)
      if (!parsed) return
      setSweep(parsed.sweep)
      setRadios(parsed.radios)
      setHistory((current) => {
        const next = { ...current }
        for (const radio of parsed.radios) next[radio.address] = [...(next[radio.address] ?? []), radio.rssi].slice(-8)
        return next
      })
      setNames((current) => {
        const next = { ...current }
        for (const radio of parsed.radios) if (radio.name) next[radio.address] = radio.name
        return next
      })
    }
    let removeNode = () => undefined as void
    let removeSweep = () => undefined as void
    void bridge.addListener('node', onNode).then((handle) => {
      removeNode = () => void handle.remove()
    })
    void bridge.addListener('sweep', onSweep).then((handle) => {
      removeSweep = () => void handle.remove()
    })
    return () => {
      stop = true
      removeNode()
      removeSweep()
    }
  }, [bridge])

  useEffect(() => {
    drawWaterfall(canvas.current, columns)
  }, [columns])

  const places = useMemo<OccupantPlace[]>(() => {
    if (!org) return []
    return sites.map((site) => ({
      orgId: org.id,
      orgName: org.name,
      siteId: site.id,
      siteName: site.name,
      boundary: site.boundary,
    }))
  }, [org, sites])

  const macSiteId = sweep?.lat != null && sweep.lon != null
    ? places.find((place) => pointInSite(sweep.lat as number, sweep.lon as number, place.boundary))?.siteId ?? null
    : null
  const motions = Object.values(nodes).map((node) => ({
    nodeId: node.nodeId,
    scores: scores[node.nodeId] ?? [],
    rateHz: node.rateHz,
    presence: node.presence,
    moving: node.moving,
    calibrated: node.calibrated,
    interference: node.interference,
  }))
  const bodies = bodiesFromNodes(rooms, motions, persistentEmitter(radios, history, settings, macSiteId != null))
  const drones = sweep ? dronesFromSweep({ sweep, radios, history, names, settings, macSiteId }) : []
  const tracks = [
    ...bodies.flatMap((body) => {
      const room = rooms.find((item) => item.id === body.roomId)
      const site = sites.find((item) => item.id === room?.siteId)
      if (!room) return []
      return [{
        class: body.class,
        place: `${site?.name ?? 'Site'} · ${room.name}`,
        detail: moverDetail(body.class, room.name, body.count),
        channel: '',
      }]
    }),
    ...drones.map((drone) => {
      const site = places.find((place) => place.siteId === (drone.siteId ?? macSiteId))
      const channel = drone.channel == null ? '' : `channel ${drone.channel}${drone.widthMhz ? `, ${drone.widthMhz} MHz` : ''}`
      return {
        class: 'drone',
        place: drone.lat != null && drone.lon != null ? `${drone.lat.toFixed(5)}, ${drone.lon.toFixed(5)}` : 'heard at this Mac',
        detail: drone.lat == null ? 'a drone radio heard at this Mac' : 'a drone broadcast at this position',
        channel: [site?.siteName, channel].filter(Boolean).join(' · '),
      }
    }),
  ]

  useEffect(() => {
    if (!org || places.length === 0) return
    const observedAt = new Date().toISOString()
    const alerts = judgeOccupancy({ observedAt, now: new Date(), places, rooms, bodies, drones, settings }).filter((alert) => (
      alert.class === 'drone' || !alarmArmed(settings.siteHours?.[alert.siteId], new Date())
    ))
    const fresh = alerts.filter((alert) => !posted.current.has(alert.eventId))
    if (fresh.length === 0) return
    for (const alert of fresh) posted.current.add(alert.eventId)
    onNotice(fresh.map((alert) => `${alert.siteName}: ${alert.detail}`))
    if (sessionToken()) {
      void api.saveOccupantAlerts(fresh).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'The occupant alert could not be saved')
      })
    }
  }, [bodies, drones, onNotice, org, places, rooms, settings])

  async function listen(next: boolean) {
    if (!bridge) return
    setError('')
    setUdpError('')
    if (!next) {
      await bridge.stop()
      setListening(false)
      return
    }
    const allow = allowText.split(/[\s,]+/).filter(Boolean)
    const status = await bridge.start({ allow })
    setListening(status.listening)
    setAllowText(status.allow.join(', '))
    setUdpError(status.udpError ?? '')
  }

  return (
    <section className="card occupancy-grid">
      <div>
        <h2>Occupancy</h2>
        <p>Body motion is a hypothesis from a node you assign to a room. A drone is a broadcast or a listed radio heard while this Mac is at a site. Raw samples stay on this Mac.</p>
      </div>
      {!bridge && <p className="note">Listening runs in the Mac app. This page can still edit the roster while you are signed in.</p>}
      {bridge && (
        <div className="actions">
          <label>
            Node addresses
            <input aria-label="Node addresses" value={allowText} onChange={(event) => setAllowText(event.target.value)} placeholder="192.168.1.20" />
          </label>
          <button type="button" onClick={() => void listen(!listening).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Listening could not start'))}>
            {listening ? 'Stop listening' : 'Listen'}
          </button>
        </div>
      )}
      {udpError && <p className="warn">{udpError}</p>}
      {error && <p className="warn">{error}</p>}
      <NodeTable
        nodes={Object.values(nodes)}
        onCalibrate={bridge ? (nodeId) => void bridge.calibrate({ nodeId }) : undefined}
      />
      <ChannelTable channels={sweep?.channels ?? []} noiseUnknown={sweep?.noiseUnknown === true} />
      <TrackTable tracks={tracks} />
      <canvas ref={canvas} className="waterfall" width={640} height={160} />
      <RosterEditor
        sites={sites}
        rooms={rooms}
        settings={settings}
        onRooms={setRooms}
        onSettings={setSettings}
        onError={setError}
      />
    </section>
  )
}

function NodeTable({
  nodes,
  onCalibrate,
}: {
  nodes: { nodeId: number; rssi: number; rateHz: number; presence: boolean; moving: boolean; calibrated: boolean; interference: boolean; loss: boolean }[]
  onCalibrate?: (nodeId: number) => void
}) {
  return (
    <div>
      <h3>Nodes</h3>
      {nodes.length === 0 && <p className="empty">No channel-state node is in view.</p>}
      {nodes.length > 0 && (
        <table>
          <thead>
            <tr><th>Node</th><th>RSSI</th><th>Rate</th><th>State</th><th></th></tr>
          </thead>
          <tbody>
            {nodes.map((node) => (
              <tr key={node.nodeId}>
                <td>{node.nodeId}</td>
                <td>{node.rssi}</td>
                <td>{node.rateHz} Hz</td>
                <td>{node.loss ? 'packet loss' : node.interference ? 'interference' : node.calibrated ? (node.moving ? 'moving' : node.presence ? 'present' : 'clear') : 'needs an empty-room calibration'}</td>
                <td>{onCalibrate && <button type="button" onClick={() => onCalibrate(node.nodeId)}>Calibrate empty room</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function ChannelTable({ channels, noiseUnknown }: { channels: AirSweep['channels']; noiseUnknown: boolean }) {
  return (
    <div>
      <h3>Channel sweep</h3>
      <p>2.4 and 5 GHz. A 6 GHz result is ignored.</p>
      {noiseUnknown && <p>Noise is up on the tuned channel and no beacon was heard. The class stays unknown.</p>}
      {channels.length === 0 && <p className="empty">No 2.4 or 5 GHz channel is in the latest sweep.</p>}
      {channels.length > 0 && (
        <table>
          <thead>
            <tr><th>Band</th><th>Channel</th><th>Width</th><th>RSSI</th><th>Noise</th></tr>
          </thead>
          <tbody>
            {channels.slice(0, 24).map((channel) => (
              <tr key={`${channel.bssid ?? 'noise'}:${channel.channel}:${channel.widthMhz}`}>
                <td>{channel.band} GHz</td>
                <td>{channel.channel}</td>
                <td>{channel.widthMhz} MHz</td>
                <td>{channel.rssi}</td>
                <td>{channel.noiseDbm ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function TrackTable({ tracks }: { tracks: { class: string; place: string; detail: string; channel: string }[] }) {
  return (
    <div>
      <h3>Tracks</h3>
      {tracks.length === 0 && <p className="empty">No body or drone track.</p>}
      {tracks.length > 0 && (
        <table>
          <thead>
            <tr><th>Class</th><th>Place</th><th>Channel</th><th>Detail</th></tr>
          </thead>
          <tbody>
            {tracks.map((track) => (
              <tr key={`${track.class}:${track.place}:${track.detail}`}>
                <td>{track.class} hypothesis</td>
                <td>{track.place}</td>
                <td>{track.channel}</td>
                <td>{track.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function RosterEditor({
  sites,
  rooms,
  settings,
  onRooms,
  onSettings,
  onError,
}: {
  sites: SiteRecord[]
  rooms: OccupantRoom[]
  settings: OccupantSettings
  onRooms: (rooms: OccupantRoom[]) => void
  onSettings: (settings: OccupantSettings) => void
  onError: (message: string) => void
}) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? '')
  const [name, setName] = useState('')
  const [nodeIds, setNodeIds] = useState('')
  const [human, setHuman] = useState('0')
  const [pet, setPet] = useState('0')
  const [robot, setRobot] = useState('0')
  const [drone, setDrone] = useState('0')
  const [unknown, setUnknown] = useState(false)
  const [startMinute, setStartMinute] = useState('')
  const [endMinute, setEndMinute] = useState('')
  const [ouis, setOuis] = useState(settings.ouis.join(', '))
  const [namesText, setNamesText] = useState(settings.names.join(', '))
  const [capSite, setCapSite] = useState(sites[0]?.id ?? '')
  const [capText, setCapText] = useState('')
  const [orgText, setOrgText] = useState('')
  useEffect(() => {
    setOuis(settings.ouis.join(', '))
    setNamesText(settings.names.join(', '))
  }, [settings])
  useEffect(() => {
    if (!siteId && sites[0]) setSiteId(sites[0].id)
    if (!capSite && sites[0]) setCapSite(sites[0].id)
  }, [capSite, siteId, sites])

  async function saveRoom() {
    const roster = countsOf([human, pet, robot, drone])
    const hours = hoursOf(startMinute, endMinute)
    if ((startMinute.trim() || endMinute.trim()) && !hours) {
      onError('Hours are UTC minutes from 0 through 1439.')
      return
    }
    if (!roster || !siteId || !name.trim()) {
      onError('A room needs a site, a name, and counts.')
      return
    }
    const room: OccupantRoom = {
      id: crypto.randomUUID(),
      siteId,
      name: name.trim(),
      nodeIds: nodeIds.split(/[^0-9]+/).filter(Boolean).map(Number).filter((item) => item < 256).slice(0, 16),
      roster,
      alertOnUnknown: unknown,
      hours,
    }
    const saved = await api.saveOccupantRoom(room)
    onRooms([saved, ...rooms.filter((item) => item.id !== saved.id)])
    setName('')
    onError('')
  }

  async function saveLists() {
    const next: OccupantSettings = {
      ...settings,
      ouis: ouis.split(/[\s,]+/).filter(Boolean),
      names: namesText.split(/[\s,]+/).filter(Boolean),
      siteCaps: { ...settings.siteCaps },
      orgCap: settings.orgCap,
    }
    const siteCap = countsOf(capText.split(/[\s,]+/))
    if (capText.trim()) {
      if (!siteCap || !capSite) {
        onError('A building cap needs four counts: human, pet, robot, drone.')
        return
      }
      next.siteCaps[capSite] = siteCap
    }
    if (orgText.trim()) {
      const orgCap = countsOf(orgText.split(/[\s,]+/))
      if (!orgCap) {
        onError('An organization cap needs four counts: human, pet, robot, drone.')
        return
      }
      next.orgCap = orgCap
    }
    const saved = await api.saveOccupantSettings(next)
    onSettings(saved)
    onError('')
  }

  return (
    <div>
      <h3>Roster</h3>
      {rooms.length === 0 && <p className="empty">No room yet. A room without an empty-room calibration does not alert for bodies.</p>}
      <ul className="diff-list">
        {rooms.map((room) => (
          <li key={room.id}>
            {sites.find((site) => site.id === room.siteId)?.name ?? 'Site'} · {room.name} · human {room.roster.human}, pet {room.roster.pet}, robot {room.roster.robot}, drone {room.roster.drone}
            <button type="button" onClick={() => void api.deleteOccupantRoom(room.id).then(() => onRooms(rooms.filter((item) => item.id !== room.id))).catch((reason: unknown) => onError(reason instanceof Error ? reason.message : 'The room could not be deleted'))}>Delete</button>
          </li>
        ))}
      </ul>
      <div className="actions">
        <label>
          Building
          <select aria-label="Building" value={siteId} onChange={(event) => setSiteId(event.target.value)}>
            {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <label>
          Room
          <input aria-label="Room name" value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Node ids
          <input aria-label="Node ids" value={nodeIds} onChange={(event) => setNodeIds(event.target.value)} placeholder="1, 2" />
        </label>
        <label>Human <input aria-label="Expected humans" value={human} onChange={(event) => setHuman(event.target.value)} /></label>
        <label>Pet <input aria-label="Expected pets" value={pet} onChange={(event) => setPet(event.target.value)} /></label>
        <label>Robot <input aria-label="Expected robots" value={robot} onChange={(event) => setRobot(event.target.value)} /></label>
        <label>Drone <input aria-label="Expected drones" value={drone} onChange={(event) => setDrone(event.target.value)} /></label>
        <label>
          <input type="checkbox" checked={unknown} onChange={(event) => setUnknown(event.target.checked)} />
          Alert on unknown
        </label>
        <label>
          Hours start UTC
          <input aria-label="Hours start" value={startMinute} onChange={(event) => setStartMinute(event.target.value)} placeholder="540" />
        </label>
        <label>
          Hours end UTC
          <input aria-label="Hours end" value={endMinute} onChange={(event) => setEndMinute(event.target.value)} placeholder="1020" />
        </label>
        <button type="button" onClick={() => void saveRoom().catch((reason: unknown) => onError(reason instanceof Error ? reason.message : 'The room could not be saved'))}>Save room</button>
      </div>
      <h3>Drone list and caps</h3>
      <p>A listed radio becomes a drone only while this Mac is inside a site and its signal changes across sweeps. A building cap replaces the sum of its rooms when the cap is lower. Leave hours empty to expect the roster all day. Hours are UTC minutes from midnight, and outside that window the expected body count is zero.</p>
      <div className="actions">
        <label>
          OUIs
          <input aria-label="Drone OUIs" value={ouis} onChange={(event) => setOuis(event.target.value)} placeholder="60:60:1f" />
        </label>
        <label>
          Names
          <input aria-label="Drone names" value={namesText} onChange={(event) => setNamesText(event.target.value)} placeholder="drone" />
        </label>
        <label>
          Building cap
          <select aria-label="Building cap" value={capSite} onChange={(event) => setCapSite(event.target.value)}>
            {sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <label>
          Counts
          <input aria-label="Building cap counts" value={capText} onChange={(event) => setCapText(event.target.value)} placeholder="2, 1, 0, 0" />
        </label>
        <label>
          Organization cap
          <input aria-label="Organization cap counts" value={orgText} onChange={(event) => setOrgText(event.target.value)} placeholder="4, 1, 0, 0" />
        </label>
        <button type="button" onClick={() => void saveLists().catch((reason: unknown) => onError(reason instanceof Error ? reason.message : 'The list could not be saved'))}>Save list</button>
      </div>
    </div>
  )
}

function hoursOf(start: string, end: string): { startMinute: number; endMinute: number } | null {
  if (!start.trim() && !end.trim()) return null
  const startMinute = Number(start)
  const endMinute = Number(end)
  if (!Number.isInteger(startMinute) || !Number.isInteger(endMinute)) return null
  if (startMinute < 0 || startMinute > 1439 || endMinute < 0 || endMinute > 1439) return null
  return { startMinute, endMinute }
}

function countsOf(values: string[]): OccupantSettings['orgCap'] {
  if (values.length < 4) return null
  const numbers = values.slice(0, 4).map((item) => Number(item))
  if (numbers.some((item) => !Number.isInteger(item) || item < 0 || item > 100)) return null
  return { human: numbers[0] ?? 0, pet: numbers[1] ?? 0, robot: numbers[2] ?? 0, drone: numbers[3] ?? 0 }
}

function moverDetail(kind: BodyClass, room: string, count: number): string {
  const noun = kind === 'human' ? 'human-like mover' : kind === 'pet' ? 'pet-like mover' : kind === 'robot' ? 'robot-like mover' : 'unknown mover'
  return count === 1 ? `a ${noun} in the ${room}` : `${count} ${noun}s in the ${room}`
}

function workspaceOf(account: ReturnType<typeof useAccount>): { id: string; name: string } | null {
  if (!account) return null
  const selected = localStorage.getItem('observer.org')
  const workspaces = account.workspaces ?? []
  const current = workspaces.find((item) => item.id === selected) ?? workspaces.find((item) => item.id === account.id) ?? workspaces[0]
  return current ? { id: current.id, name: current.name } : { id: account.id, name: 'Workspace' }
}

function asFrame(value: unknown): LiveNodeFrame | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Partial<LiveNodeFrame>
  if (typeof row.nodeId !== 'number' || !Array.isArray(row.amplitudes)) return null
  return row as LiveNodeFrame
}

function asSweep(value: unknown): { sweep: AirSweep; radios: HeardRadio[] } | null {
  if (!value || typeof value !== 'object') return null
  const row = value as { sweep?: AirSweep; radios?: HeardRadio[] }
  if (!row.sweep || !Array.isArray(row.sweep.channels) || !Array.isArray(row.radios)) return null
  return { sweep: row.sweep, radios: row.radios }
}

function drawWaterfall(canvas: HTMLCanvasElement | null, columns: readonly (readonly number[])[]): void {
  if (!canvas) return
  const context = canvas.getContext('2d')
  if (!context) return
  const width = canvas.width
  const height = canvas.height
  context.clearRect(0, 0, width, height)
  const peak = Math.max(1, ...columns.flat())
  columns.forEach((column, index) => {
    const bar = width / Math.max(columns.length, 1)
    column.forEach((value, bin) => {
      const cell = height / Math.max(column.length, 1)
      const shade = Math.round(160 * (value / peak))
      context.fillStyle = `rgb(${90 + shade}, 48, 52)`
      context.fillRect(index * bar, height - (bin + 1) * cell, Math.max(1, bar - 1), Math.max(1, cell - 1))
    })
  })
}
