import { useEffect, useRef } from 'react'
import { assembleListening, utcDay, type ActiveDecoy } from '../shared/intrusion'
import { joinedNetworkIsOwned } from '../shared/ownedNetwork'
import type { SiteRecord } from '../shared/sites'
import { api } from './api'

export function ProbeWatch({
  enabled,
  site,
  onListening,
  onAlert,
}: {
  enabled: boolean
  site: SiteRecord | null
  onListening: (names: string[]) => void
  onAlert: (text: string) => void
}) {
  const names = useRef<string[]>([])
  const namedAt = useRef(0)
  const applied = useRef('')
  const alertRef = useRef(onAlert)
  const listenRef = useRef(onListening)
  alertRef.current = onAlert
  listenRef.current = onListening

  useEffect(() => {
    if (!enabled || !site || !window.wifiMapping?.probes) {
      applied.current = ''
      listenRef.current([])
      void window.wifiMapping?.probes?.stop()
      return
    }
    let stop = false
    const siteId = site.id
    const extras = site.extraDecoys ?? []
    const claims = site.claims

    async function hostNames(): Promise<string[]> {
      if (Date.now() - namedAt.current < 10 * 60 * 1000) return names.current
      namedAt.current = Date.now()
      try {
        const catalog = await window.wifiMapping?.ownedLan?.catalog()
        names.current = catalog?.hosts.flatMap((host) => (host.name ? [host.name] : [])) ?? []
      } catch {
        names.current = names.current
      }
      return names.current
    }

    async function tick(): Promise<void> {
      if (stop) return
      const joined = await window.wifiMapping?.wardrive.joinedNetwork()
      if (!joined || !joinedNetworkIsOwned(joined, claims)) {
        applied.current = ''
        listenRef.current([])
        await window.wifiMapping?.probes?.stop()
        return
      }
      const listening = assembleListening(siteId, utcDay(new Date().toISOString()), await hostNames(), extras)
      const signature = JSON.stringify(listening)
      if (signature !== applied.current) {
        const result = await window.wifiMapping?.probes?.apply({
          decoys: listening.map((item: ActiveDecoy) => ({ profileId: item.profileId, name: item.name })),
        })
        applied.current = signature
        listenRef.current((result?.listening ?? []).flatMap((item) => (item.name ? [item.name] : [])))
      }
      const drained = await window.wifiMapping?.probes?.drain()
      if (!drained?.length) return
      const filed = await api.reportIntrusion({
        siteId,
        ssid: joined.ssid,
        bssid: joined.bssid,
        connections: drained.map((row) => ({
          at: row.at,
          ip: row.ip,
          profileId: row.profileId,
          decoyName: row.decoyName,
          port: row.port,
          outcome: row.outcome,
        })),
      })
      if (filed.event) {
        alertRef.current(filed.event.detail)
        void window.wifiMapping?.occupancy?.notify({ title: 'Probe', body: filed.event.detail.slice(0, 180) })
      }
    }

    void tick()
    const timer = setInterval(() => void tick(), 15_000)
    return () => {
      stop = true
      clearInterval(timer)
      applied.current = ''
      void window.wifiMapping?.probes?.stop()
    }
  }, [enabled, site])

  return null
}
