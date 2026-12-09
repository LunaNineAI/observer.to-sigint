import { useEffect, useRef, useState } from 'react'
import { errorText, logError } from '../shared/outputLog'
import type { AirSweep, HeardRadio } from '../shared/channel'
import type { LiveNodeFrame } from '../shared/csi'
import {
  bodiesFromNodes,
  emptySettings,
  judgeMotionAlarm,
  persistentEmitter,
  type OccupantAlert,
  type OccupantPlace,
  type OccupantRoom,
  type OccupantSettings,
} from '../shared/occupancy'
import { pointInSite, type SiteRecord } from '../shared/sites'
import { useAccount } from './AccountBar'
import { api } from './api'
import { isDemoMode } from './demo'
import { offsiteSync } from './offsitePref'

export function MotionAlarm() {
  const account = useAccount()
  const bridge = typeof window === 'undefined' ? undefined : window.wifiMapping?.occupancy
  const [lines, setLines] = useState<{ id: string; text: string }[]>([])
  const accountRef = useRef(account)
  accountRef.current = account
  const presence = useRef<Record<string, boolean>>({})
  const posted = useRef(new Set<string>())
  const pending = useRef<OccupantAlert[]>([])
  const sending = useRef(false)
  const retryAt = useRef(0)
  const snapshot = useRef({
    rooms: [] as OccupantRoom[],
    settings: emptySettings() as OccupantSettings,
    sites: [] as SiteRecord[],
    nodes: {} as Record<number, LiveNodeFrame>,
    scores: {} as Record<number, number[]>,
    sweep: null as AirSweep | null,
    radios: [] as HeardRadio[],
    history: {} as Record<string, number[]>,
    names: {} as Record<string, string | null>,
  })

  useEffect(() => {
    if (!bridge || isDemoMode() || !offsiteSync()) return
    let stop = false
    const refresh = () => {
      void Promise.all([api.sites(), api.occupantRooms(), api.occupantSettings(), bridge.status()]).then(([sites, rooms, settings, status]) => {
        if (stop) return
        snapshot.current.sites = sites
        snapshot.current.rooms = rooms
        snapshot.current.settings = settings
        const scheduled = Object.values(settings.siteHours ?? {}).some((hours) => hours.startMinute !== hours.endMinute)
        if (scheduled && status.allow.length > 0 && !status.listening) {
          void bridge.start({ allow: status.allow }).catch((reason: unknown) => {
            logError(errorText(reason, 'Occupancy listening could not start.'))
          })
        }
      }).catch((reason: unknown) => {
        logError(errorText(reason, 'Occupancy could not be read.'))
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 30_000)
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [bridge])

  useEffect(() => {
    if (!bridge || isDemoMode() || !offsiteSync()) return
    let removeNode = () => undefined as void
    let removeSweep = () => undefined as void
    const evaluate = () => {
      const current = snapshot.current
      const signedIn = accountRef.current
      if (!signedIn) return
      const selected = localStorage.getItem('observer.org')
      const workspaces = signedIn.workspaces ?? []
      const org = workspaces.find((item) => item.id === selected) ?? workspaces.find((item) => item.id === signedIn.id) ?? workspaces[0]
      const places: OccupantPlace[] = current.sites.map((site) => ({
        orgId: org?.id ?? signedIn.id,
        orgName: org?.name ?? 'Workspace',
        siteId: site.id,
        siteName: site.name,
        boundary: site.boundary,
      }))
      const sweep = current.sweep
      const macSiteId = sweep?.lat != null && sweep.lon != null
        ? places.find((place) => pointInSite(sweep.lat as number, sweep.lon as number, place.boundary))?.siteId ?? null
        : null
      const motions = Object.values(current.nodes).map((node) => ({
        nodeId: node.nodeId,
        scores: current.scores[node.nodeId] ?? [],
        rateHz: node.rateHz,
        presence: node.presence,
        moving: node.moving,
        calibrated: node.calibrated,
        interference: node.interference,
      }))
      const bodies = bodiesFromNodes(
        current.rooms,
        motions,
        persistentEmitter(current.radios, current.history, current.settings, macSiteId != null),
      )
      const observedAt = new Date().toISOString()
      const judged = judgeMotionAlarm({
        observedAt,
        now: new Date(observedAt),
        places,
        rooms: current.rooms,
        bodies,
        settings: current.settings,
        macSiteId,
        presence: presence.current,
      })
      presence.current = judged.presence
      const fresh = judged.alerts.filter((alert) => !posted.current.has(alert.eventId))
      for (const alert of fresh) posted.current.add(alert.eventId)
      if (fresh.length > 0) {
        setLines((shown) => [
          ...fresh.map((alert) => ({ id: alert.eventId, text: `${alert.siteName}: ${alert.detail}` })),
          ...shown,
        ].slice(0, 4))
        for (const alert of fresh) {
          void bridge.notify({ title: `${alert.siteName}: Movement`, body: alert.detail }).catch((reason: unknown) => {
            logError(errorText(reason, 'The movement notice could not be shown.'))
          })
        }
        pending.current = [...pending.current, ...fresh].slice(-20)
      }
      if (sending.current || pending.current.length === 0) return
      if (fresh.length === 0 && Date.now() < retryAt.current) return
      const batch = pending.current.slice()
      sending.current = true
      void api.saveOccupantAlerts(batch).then(() => {
        const sent = new Set(batch.map((alert) => alert.eventId))
        pending.current = pending.current.filter((alert) => !sent.has(alert.eventId))
      }).catch((reason: unknown) => {
        retryAt.current = Date.now() + 15_000
        logError(errorText(reason, 'The movement alert could not be saved.'))
      }).finally(() => {
        sending.current = false
      })
    }
    const onNode = (payload: unknown) => {
      const frame = asFrame(payload)
      if (!frame) return
      snapshot.current.nodes = { ...snapshot.current.nodes, [frame.nodeId]: frame }
      snapshot.current.scores = {
        ...snapshot.current.scores,
        [frame.nodeId]: [...(snapshot.current.scores[frame.nodeId] ?? []), frame.score].slice(-64),
      }
      evaluate()
    }
    const onSweep = (payload: unknown) => {
      const parsed = asSweep(payload)
      if (!parsed) return
      snapshot.current.sweep = parsed.sweep
      snapshot.current.radios = parsed.radios
      const history = { ...snapshot.current.history }
      const names = { ...snapshot.current.names }
      for (const radio of parsed.radios) {
        history[radio.address] = [...(history[radio.address] ?? []), radio.rssi].slice(-8)
        if (radio.name) names[radio.address] = radio.name
      }
      snapshot.current.history = history
      snapshot.current.names = names
      evaluate()
    }
    void bridge.addListener('node', onNode).then((handle) => {
      removeNode = () => void handle.remove()
    })
    void bridge.addListener('sweep', onSweep).then((handle) => {
      removeSweep = () => void handle.remove()
    })
    return () => {
      removeNode()
      removeSweep()
    }
  }, [bridge])

  if (!bridge || isDemoMode() || lines.length === 0) return null
  return (
    <div className="prompt presence-dialog" role="status" aria-labelledby="motion-alarm-title">
      <div>
        <h3 id="motion-alarm-title">Movement</h3>
        <ul className="diff-list">
          {lines.map((line) => <li key={line.id}>{line.text}</li>)}
        </ul>
      </div>
      <button type="button" onClick={() => setLines([])}>Dismiss</button>
    </div>
  )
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
