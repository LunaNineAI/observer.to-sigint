import { useEffect, useMemo, useRef, useState } from 'react'
import cytoscape, { type Core } from 'cytoscape'
import { labelIds, onlyHeard } from '../../shared/accessPoints'
import { channelLoadText } from '../../shared/qbss'
import { activeDevice, connectedBssid, PHONE_ID, rangeLayout, rotatePoints, type RangeAnchor, type RangeFix, type RangePoint, type RangeSpot } from '../../shared/rangeLayout'
import {
  PLAY_STEP_MS,
  emptyTape,
  makeFrame,
  pauseTape,
  playTape,
  pushFrame,
  stepTape,
  waitingCount,
  type RangeFrame,
  type RangeFrameNode,
  type RangeTape,
} from '../../shared/rangeTape'
import { SIGNAL_COLORS, type SignalRow } from '../../shared/sources'
import { Wardrive } from '../native/drive'
import { useScrollToSearch } from '../searchFocus'
import { SignalLegend, SignalStack } from '../SignalStack'
import {
  SECURITY_COLORS,
  type AccessPoint,
  type AdvertiserGroup,
  type DeviceRecord,
  type NetworkRecord,
  type SecurityLabel,
} from '../types'

type Selection = { kind: 'wifi' | 'bluetooth'; id: string }
type JoinedNetwork = { ssid?: string | null; bssid?: string | null } | null
type GraphSpot = RangeSpot & {
  fallback: string
  nameIds: string[]
  counted: boolean
  count: number
  color: string
  size: number
}

function joinedColor(addresses: string[], connected: string | null): string {
  if (!connected) return SIGNAL_COLORS.wifi
  const id = connected.toLowerCase()
  return addresses.some((address) => address.toLowerCase() === id) ? SIGNAL_COLORS.gps : SIGNAL_COLORS.wifi
}

function advertiserSignals(group: AdvertiserGroup): SignalRow[] {
  const count = group.devices.length
  const signals: SignalRow[] = group.named
    ? group.devices.map((device): SignalRow => ({
      kind: 'bluetooth',
      title: device.name?.trim() || group.label,
      detail: `${device.lastRssi} dBm · ${device.address}`,
    }))
    : [{ kind: 'bluetooth', title: group.label, detail: `${count} address${count === 1 ? '' : 'es'} · strongest ${group.best.bestRssi} dBm` }]
  const spot = group.devices.find((device) => device.bestLat != null && device.bestLon != null)
  if (spot?.bestLat != null && spot.bestLon != null) {
    signals.push({ kind: 'gps', title: 'Fix', detail: `${spot.bestLat.toFixed(5)}, ${spot.bestLon.toFixed(5)}` })
  }
  return signals
}

function addressTypeLabel(addressType: DeviceRecord['addressType']): string {
  return addressType === 'public' ? 'Public' : 'Random'
}

function spun(angle: number): boolean {
  const turn = Math.PI * 2
  const wrapped = Math.abs(angle % turn)
  return Math.min(wrapped, turn - wrapped) > 0.0001
}

function tapeStatus(waiting: number): string {
  if (waiting === 0) return 'Live'
  return `${waiting} to play`
}

function displayLabel(
  node: RangeFrameNode,
  nameFor: (id: string, fallback: string) => string,
  nameForGroup: (ids: string[], fallback: string) => string,
): string {
  if (node.bound) return ''
  if (node.id === PHONE_ID) return nameFor(PHONE_ID, node.fallback)
  const name = node.nameIds.length > 0 ? nameForGroup(node.nameIds, node.fallback) : node.fallback
  return node.counted ? `${name} · ${node.count}` : name
}

function nodesFrom(spots: GraphSpot[], points: RangePoint[]): RangeFrameNode[] {
  const byId = new Map(points.map((point) => [point.id, point]))
  const device = byId.get(PHONE_ID)
  return [
    {
      id: PHONE_ID,
      x: device?.x ?? 0,
      y: device?.y ?? 0,
      color: SIGNAL_COLORS.gps,
      size: 36,
      fallback: 'This device',
      nameIds: [PHONE_ID],
      counted: false,
      count: 1,
    },
    ...spots.flatMap((spot) => {
      const point = byId.get(spot.id)
      if (!point) return []
      return [{
        id: spot.id,
        x: point.x,
        y: point.y,
        color: spot.color,
        size: spot.size,
        fallback: spot.fallback,
        nameIds: spot.nameIds,
        counted: spot.counted,
        count: spot.count,
      }]
    }),
    ...points.flatMap((point) => (point.bound ? [{
      id: point.id,
      x: point.x,
      y: point.y,
      color: '#000000',
      size: 1,
      fallback: '',
      nameIds: [],
      counted: false,
      count: 0,
      bound: true,
    }] : [])),
  ]
}

function paintGraph(
  cy: Core,
  frame: RangeFrame,
  angle: number,
  labelFor: (node: RangeFrameNode) => string,
) {
  const placed = rotatePoints(frame.nodes, angle)
  const ids = new Set(placed.map((node) => node.id))
  cy.batch(() => {
    cy.remove(cy.nodes().filter((node) => !ids.has(node.id())))
    for (const node of placed) {
      const label = labelFor(node)
      const existing = cy.getElementById(node.id)
      if (existing.nonempty()) {
        existing.position({ x: node.x, y: node.y })
        existing.data('label', label)
        existing.data('color', node.color)
        existing.data('size', node.size)
        continue
      }
      cy.add({
        group: 'nodes',
        data: {
          id: node.id,
          label,
          color: node.color,
          size: node.size,
          ...(node.bound ? { bound: true } : {}),
        },
        position: { x: node.x, y: node.y },
      })
    }
    const spotIds = placed.filter((node) => node.id !== PHONE_ID && !node.bound).map((node) => node.id)
    const edgeIds = new Set(spotIds.map((id) => `edge-${id}`))
    cy.remove(cy.edges().filter((edge) => !edgeIds.has(edge.id())))
    for (const id of spotIds) {
      const edgeId = `edge-${id}`
      if (cy.getElementById(edgeId).nonempty()) continue
      if (cy.getElementById(PHONE_ID).empty() || cy.getElementById(id).empty()) continue
      cy.add({ group: 'edges', data: { id: edgeId, source: PHONE_ID, target: id } })
    }
  })
}

export function RangeGraph({
  focusId = null,
  heard,
  devices,
  accessPoints,
  advertisers,
  phone,
  anchor,
  fixes,
  history = [],
  nameFor,
  nameForGroup,
  draftFor,
  rename,
}: {
  focusId?: string | null
  heard: NetworkRecord[]
  devices: DeviceRecord[]
  accessPoints: AccessPoint[]
  advertisers: AdvertiserGroup[]
  phone: { lat: number | null; lon: number | null } | null
  anchor: RangeAnchor | null
  fixes: Record<string, RangeFix>
  history?: { observedAt: string; lat: number | null; lon: number | null }[]
  nameFor: (id: string, fallback: string) => string
  nameForGroup: (ids: string[], fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const graph = useRef<Core | null>(null)
  const layoutHold = useRef<RangePoint[]>([])
  const tapeRef = useRef<RangeTape>(emptyTape())
  const rotationRef = useRef(0)
  const rotateModeRef = useRef(false)
  const nameForRef = useRef(nameFor)
  const nameForGroupRef = useRef(nameForGroup)
  const paintRef = useRef<() => void>(() => {})
  const fitted = useRef(false)
  const cameraOwned = useRef(false)
  const ignoreTap = useRef(false)
  const [tape, setTape] = useState<RangeTape>(emptyTape)
  const [rotation, setRotation] = useState(0)
  const [rotating, setRotating] = useState(false)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [joined, setJoined] = useState<JoinedNetwork>(null)
  const [joinReady, setJoinReady] = useState(false)
  const heardAps = useMemo(() => onlyHeard(accessPoints, heard.map((network) => network.bssid)), [accessPoints, heard])
  const heardGroups = useMemo(() => onlyHeard(advertisers, devices.map((device) => device.address)), [advertisers, devices])
  const here = useMemo(() => activeDevice(phone, anchor, history), [phone, anchor, history])
  const connected = useMemo(() => connectedBssid(
    heardAps.flatMap((ap) => ap.networks.map((network) => ({ bssid: network.bssid, ssid: network.ssid }))),
    joined,
    anchor?.bssid ?? null,
  ), [heardAps, joined, anchor?.bssid])
  const spots = useMemo<GraphSpot[]>(() => [
    ...heardAps.map((ap) => {
      const addresses = ap.networks.map((network) => network.bssid)
      return {
        id: ap.id,
        fallback: ap.label,
        nameIds: labelIds(ap),
        counted: false,
        count: ap.networks.length,
        color: joinedColor(addresses, connected),
        size: 28 + Math.min(ap.networks.length, 6) * 8,
        rssi: ap.best.bestRssi,
        kind: 'wifi' as const,
        addresses,
      }
    }),
    ...heardGroups.map((group) => ({
      id: `bluetooth:${group.id}`,
      fallback: group.label,
      nameIds: labelIds(group),
      counted: !group.named,
      count: group.devices.length,
      color: SIGNAL_COLORS.bluetooth,
      size: 28 + Math.min(group.devices.length - 1, 6) * 8,
      rssi: group.best.bestRssi,
      kind: 'bluetooth' as const,
      addresses: group.devices.map((device) => device.address),
    })),
  ], [heardAps, heardGroups, connected])
  tapeRef.current = tape
  rotateModeRef.current = rotating
  nameForRef.current = nameFor
  nameForGroupRef.current = nameForGroup
  const shown = tape.frames[tape.cursor] ?? null
  const waiting = waitingCount(tape)
  useScrollToSearch(focusId)

  paintRef.current = () => {
    const cy = graph.current
    const frame = tapeRef.current.frames[tapeRef.current.cursor]
    if (!cy || !frame) return
    paintGraph(cy, frame, rotationRef.current, (node) => displayLabel(node, nameForRef.current, nameForGroupRef.current))
    const element = host.current
    if (fitted.current || cameraOwned.current || !element) return
    if (element.clientWidth < 2 || element.clientHeight < 2) return
    fitted.current = true
    cy.resize()
    cy.fit(undefined, 40)
  }

  useEffect(() => {
    const element = host.current
    if (!element) return
    fitted.current = false
    cameraOwned.current = false
    const cy = cytoscape({
      container: element,
      elements: [],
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
          selector: 'node[bound]',
          style: {
            label: '',
            opacity: 0,
            width: 1,
            height: 1,
            events: 'no',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1,
            'line-color': '#3d4046',
            opacity: 0.8,
          },
        },
      ],
      layout: { name: 'preset', fit: false },
      userZoomingEnabled: true,
      userPanningEnabled: true,
      boxSelectionEnabled: false,
      autoungrabify: true,
    })
    cy.on('tap', 'node', (event) => {
      if (ignoreTap.current) {
        ignoreTap.current = false
        return
      }
      const id = String(event.target.id())
      if (id === PHONE_ID || event.target.data('bound')) return
      if (id.startsWith('bluetooth:')) {
        setSelected({ kind: 'bluetooth', id: id.slice('bluetooth:'.length) })
        return
      }
      setSelected({ kind: 'wifi', id })
    })
    cy.on('scrollzoom pinchzoom dragpan', () => {
      cameraOwned.current = true
    })
    graph.current = cy
    const resize = new ResizeObserver(() => {
      const current = graph.current
      if (!current) return
      current.resize()
      if (!fitted.current && !cameraOwned.current) paintRef.current()
    })
    resize.observe(element)

    let drag: { pointerId: number; last: number; x: number; y: number; moved: boolean } | null = null
    const angleOf = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect()
      const phoneNode = cy.getElementById(PHONE_ID)
      const center = phoneNode.nonempty() ? phoneNode.renderedPosition() : { x: rect.width / 2, y: rect.height / 2 }
      return Math.atan2(event.clientY - rect.top - center.y, event.clientX - rect.left - center.x)
    }
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return
      const next = angleOf(event)
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 3) return
        drag.moved = true
        ignoreTap.current = true
        drag.last = next
        return
      }
      let delta = next - drag.last
      if (delta > Math.PI) delta -= Math.PI * 2
      if (delta < -Math.PI) delta += Math.PI * 2
      drag.last = next
      rotationRef.current += delta
      cameraOwned.current = true
      paintRef.current()
    }
    const onUp = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return
      if (drag.moved) ignoreTap.current = true
      drag = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (!rotateModeRef.current) cy.userPanningEnabled(true)
      setRotation(rotationRef.current)
    }
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      if (!rotateModeRef.current && !event.shiftKey) return
      drag = { pointerId: event.pointerId, last: angleOf(event), x: event.clientX, y: event.clientY, moved: false }
      cy.userPanningEnabled(false)
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') cy.userPanningEnabled(false)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift' && !rotateModeRef.current && !drag) cy.userPanningEnabled(true)
    }
    element.addEventListener('pointerdown', onDown, true)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    paintRef.current()

    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      element.removeEventListener('pointerdown', onDown, true)
      resize.disconnect()
      graph.current = null
      cy.destroy()
    }
  }, [])

  useEffect(() => {
    graph.current?.userPanningEnabled(!rotating)
  }, [rotating])

  useEffect(() => {
    let stopped = false
    void Wardrive.joinedNetwork().then((next) => {
      if (stopped) return
      setJoined(next)
      setJoinReady(true)
    }).catch(() => {
      if (stopped) return
      setJoined(null)
      setJoinReady(true)
    })
    return () => {
      stopped = true
    }
  }, [heardAps, heardGroups])

  useEffect(() => {
    if (!joinReady) return
    const points = rangeLayout({ phone: here, anchor, fixes, spots, hold: layoutHold.current })
    layoutHold.current = points
    const at = history.length > 0 ? history[history.length - 1].observedAt : null
    setTape((current) => pushFrame(current, makeFrame(at, nodesFrom(spots, points))))
  }, [joinReady, spots, here, anchor, fixes, history])

  useEffect(() => {
    if (!tape.playing) return
    const timer = window.setInterval(() => {
      setTape((current) => stepTape(current))
    }, PLAY_STEP_MS)
    return () => window.clearInterval(timer)
  }, [tape.playing])

  useEffect(() => {
    paintRef.current()
  }, [shown, rotation, nameFor, nameForGroup])

  useEffect(() => {
    if (!focusId) return
    if (focusId.startsWith('bluetooth:')) {
      const id = focusId.slice('bluetooth:'.length)
      if (!heardGroups.some((group) => group.id === id) && !advertisers.some((group) => group.id === id)) return
      setSelected({ kind: 'bluetooth', id })
    } else if (heardAps.some((ap) => ap.id === focusId) || accessPoints.some((ap) => ap.id === focusId)) {
      setSelected({ kind: 'wifi', id: focusId })
    } else {
      return
    }
    const node = graph.current?.getElementById(focusId)
    if (node && node.nonempty()) graph.current?.center(node)
  }, [focusId, heardAps, heardGroups, advertisers, accessPoints, shown])

  const wifiInScan = selected?.kind === 'wifi' ? heardAps.find((ap) => ap.id === selected.id) ?? null : null
  const wifi = wifiInScan ?? (selected?.kind === 'wifi' ? accessPoints.find((ap) => ap.id === selected.id) ?? null : null)
  const bluetoothInScan = selected?.kind === 'bluetooth' ? heardGroups.find((group) => group.id === selected.id) ?? null : null
  const bluetooth = bluetoothInScan ?? (selected?.kind === 'bluetooth' ? advertisers.find((group) => group.id === selected.id) ?? null : null)
  const wifiTitle = wifi ? nameForGroup(labelIds(wifi), wifi.label) : ''
  const wifiConnected = Boolean(wifi && connected && wifi.networks.some((network) => network.bssid.toLowerCase() === connected.toLowerCase()))
  const radioCount = wifi ? accessPoints.find((ap) => ap.id === wifi.id)?.networks.length ?? wifi.networks.length : 0
  const services = bluetooth ? [...new Set(bluetooth.devices.flatMap((device) => device.serviceUuids))] : []
  const nothingHeard = shown
    ? shown.nodes.every((node) => node.bound || node.id === PHONE_ID)
    : heardAps.length === 0 && heardGroups.length === 0

  return (
    <div className="panel fill-view">
      <div className="graph-stage">
        <div ref={host} className={rotating ? 'graph rotating' : 'graph'} />
        <div className="graph-transport">
          <button
            type="button"
            className={rotating ? 'active' : undefined}
            aria-pressed={rotating}
            onClick={() => setRotating((value) => !value)}
          >
            Rotate
          </button>
          <button type="button" onClick={() => {
            rotationRef.current = 0
            cameraOwned.current = true
            setRotation(0)
          }} disabled={!spun(rotation)}>
            North
          </button>
          <button type="button" onClick={() => setTape((current) => stepTape(playTape(current)))} disabled={waiting === 0 || tape.playing}>
            Play
          </button>
          <button type="button" onClick={() => setTape((current) => pauseTape(current))} disabled={!tape.playing}>
            Pause
          </button>
          <span className="tape-status" role="status">{tapeStatus(waiting)}</span>
        </div>
      </div>
      {nothingHeard && <p className="empty">{waiting === 0 ? 'Nothing heard in the latest scan.' : 'Nothing heard in this snapshot.'}</p>}
      <SignalLegend />
      <ul className="legend">
        {(Object.keys(SECURITY_COLORS) as SecurityLabel[]).map((label) => (
          <li key={label}><i style={{ background: SECURITY_COLORS[label] }} />{label}</li>
        ))}
      </ul>
      {wifi && (
        <article className="card" data-search-id={wifi.id}>
          <SignalStack
            id={wifi.id}
            fallback={wifiTitle}
            signals={[{ kind: 'wifi', title: wifiTitle, detail: `${wifi.best.security} · best ${wifi.best.bestRssi} dBm` }]}
            draftFor={draftFor}
            rename={rename}
          />
          {wifiConnected && <p>Connected</p>}
          {wifi.ssids.length > 0 && <p>{wifi.ssids.length === 1 ? 'SSID' : 'SSIDs'} {wifi.ssids.join(', ')}</p>}
          {wifiInScan
            ? <p>{wifi.networks.length} of {radioCount} radio{radioCount === 1 ? '' : 's'} in the latest scan</p>
            : <p>Not in the latest scan.</p>}
          <table>
            <thead>
              <tr><th>BSSID</th><th>SSID</th><th>Band</th><th>Channel</th><th>RSSI</th><th>Seen</th></tr>
            </thead>
            <tbody>
              {wifi.networks.map((network) => (
                <tr key={network.bssid}>
                  <td>{network.bssid}</td>
                  <td>{network.hidden || !network.ssid ? 'Hidden' : network.ssid}</td>
                  <td>{network.band} GHz</td>
                  <td>{network.channel}</td>
                  <td>{network.lastRssi} dBm</td>
                  <td>{network.seenCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <dl className="meta">
            <div><dt>Standard</dt><dd>{wifi.best.wifiStandard}</dd></div>
            <div><dt>Width</dt><dd>{wifi.best.channelWidthMhz} MHz</dd></div>
            <div><dt>Country</dt><dd>{wifi.best.countryCode ?? 'Unknown'}</dd></div>
            <div><dt>Max rate</dt><dd>{wifi.best.maxRateMbps ?? 'Unknown'} Mbps</dd></div>
            <div><dt>Capabilities</dt><dd>{wifi.best.capabilities || 'Open beacon'}</dd></div>
            <div><dt>Channel load</dt><dd>{channelLoadText(wifi.best) ?? 'Not reported by this radio.'}</dd></div>
          </dl>
        </article>
      )}
      {bluetooth && (
        <article className="card" data-search-id={`bluetooth:${bluetooth.id}`}>
          <SignalStack
            id={bluetooth.id}
            fallback={nameForGroup(labelIds(bluetooth), bluetooth.label)}
            signals={advertiserSignals(bluetooth)}
            enrichments={bluetooth.devices.flatMap((device) => (device.enrichment ? [device.enrichment] : []))}
            draftFor={draftFor}
            rename={rename}
          />
          {bluetooth.named ? (
            <dl className="meta">
              <div>
                <dt>{bluetooth.devices.length === 1 ? 'Address' : 'Addresses'}</dt>
                <dd>{bluetooth.devices.map((device) => device.address).join(', ')}</dd>
              </div>
              <div><dt>Address type</dt><dd>{addressTypeLabel(bluetooth.best.addressType)}</dd></div>
              <div><dt>RSSI</dt><dd>{bluetooth.best.lastRssi} dBm</dd></div>
              <div><dt>Transmit power</dt><dd>{bluetooth.best.txPower == null ? 'Unknown' : `${bluetooth.best.txPower} dBm`}</dd></div>
              <div><dt>Seen</dt><dd>{bluetooth.devices.reduce((sum, device) => sum + device.seenCount, 0)}</dd></div>
              <div><dt>Services</dt><dd>{services.length ? services.join(', ') : 'None'}</dd></div>
            </dl>
          ) : (
            <dl className="meta">
              <div><dt>Addresses</dt><dd>{bluetooth.devices.length}</dd></div>
              <div><dt>Strongest</dt><dd>{bluetooth.best.bestRssi} dBm</dd></div>
            </dl>
          )}
        </article>
      )}
    </div>
  )
}
