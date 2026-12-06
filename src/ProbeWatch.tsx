import { useEffect, useRef } from 'react'
import { assembleListening, listeningNames, probeWatchAction, utcDay, type ActiveDecoy } from '../shared/intrusion'
import type { SubnetHost } from '../shared/ownedNetwork'
import type { SubnetCatalog } from '../shared/ownedNetwork'
import type { SiteRecord } from '../shared/sites'
import { errorText, logError } from '../shared/outputLog'
import { api } from './api'

export function ProbeWatch({
  enabled,
  site,
  onListening,
  onCatalog,
  onAlert,
}: {
  enabled: boolean
  site: SiteRecord | null
  onListening: (names: string[]) => void
  onCatalog: (catalog: SubnetCatalog | null) => void
  onAlert: (text: string) => void
}) {
  const names = useRef<string[]>([])
  const hosts = useRef<Pick<SubnetHost, 'ip' | 'name'>[]>([])
  const namedAt = useRef(0)
  const applied = useRef('')
  const appliedSite = useRef('')
  const generation = useRef(0)
  const alertRef = useRef(onAlert)
  const listenRef = useRef(onListening)
  const catalogRef = useRef(onCatalog)
  const siteRef = useRef(site)
  alertRef.current = onAlert
  listenRef.current = onListening
  catalogRef.current = onCatalog
  siteRef.current = site
  const siteId = site?.id ?? ''
  const claimsKey = site?.claims.map((claim) => `${claim.bssid ?? ''}\n${claim.ssid}`).join('\n') ?? ''
  const extrasKey = (site?.extraDecoys ?? []).join('\n')

  useEffect(() => {
    return () => {
      generation.current += 1
      catalogRef.current(null)
      listenRef.current([])
      void window.wifiMapping?.probes?.stop()
    }
  }, [])

  useEffect(() => {
    const probes = window.wifiMapping?.probes
    const gen = ++generation.current
    const currentSite = siteRef.current
    if (!enabled || !currentSite || !probes) {
      applied.current = ''
      appliedSite.current = ''
      listenRef.current([])
      catalogRef.current(null)
      void probes?.stop()
      return
    }
    const siteId = currentSite.id
    const extras = currentSite.extraDecoys ?? []
    const claims = currentSite.claims
    let timer = 0
    let running = false

    async function hostNames(): Promise<string[]> {
      if (Date.now() - namedAt.current < 10 * 60 * 1000) return names.current
      namedAt.current = Date.now()
      try {
        const catalog = await window.wifiMapping?.ownedLan?.catalog()
        if (generation.current !== gen) return names.current
        names.current = catalog?.hosts.flatMap((host) => (host.name ? [host.name] : [])) ?? []
        hosts.current = catalog?.hosts.map((host) => ({ ip: host.ip, name: host.name })) ?? []
        catalogRef.current(catalog ?? null)
      } catch {
        names.current = names.current
      }
      return names.current
    }

    async function tick(): Promise<void> {
      if (generation.current !== gen || running) return
      running = true
      try {
        const joined = await window.wifiMapping?.wardrive.joinedNetwork()
        const status = await probes?.status()
        if (generation.current !== gen || !status) return
        const action = probeWatchAction({
          joined: joined ?? null,
          claims,
          boundAddress: status.address,
          interfaceAddress: status.interfaceAddress,
        })
        if (action === 'stop') {
          applied.current = ''
          appliedSite.current = ''
          namedAt.current = 0
          names.current = []
          hosts.current = []
          listenRef.current([])
          catalogRef.current(null)
          if (generation.current !== gen) return
          await probes?.stop()
          return
        }
        const announced = listeningNames(status.listening)
        if (announced.length) listenRef.current(announced)
        if (action === 'keep') return
        const rebound = Boolean(status.interfaceAddress) && status.address !== status.interfaceAddress
        if (rebound) namedAt.current = 0
        const listening = assembleListening(siteId, utcDay(new Date().toISOString()), await hostNames(), extras)
        if (generation.current !== gen) return
        const signature = JSON.stringify(listening)
        if (signature !== applied.current || rebound || appliedSite.current !== siteId) {
          try {
            const result = await probes?.apply({
              decoys: listening.map((item: ActiveDecoy) => ({ profileId: item.profileId, name: item.name })),
            })
            if (generation.current !== gen) {
              await probes?.stop()
              return
            }
            applied.current = signature
            appliedSite.current = siteId
            listenRef.current(listeningNames(result?.listening ?? []))
          } catch (reason: unknown) {
            logError(errorText(reason, 'The probe watch could not be applied.'))
            return
          }
        }
        const drained = await probes?.drain()
        if (generation.current !== gen || !drained) return
        const remote = await window.wifiMapping?.remoteAccess?.note({
          connections: drained,
          names: hosts.current,
        })?.catch((reason: unknown) => {
          logError(errorText(reason, 'Remote access protection could not be updated.'))
          return null
        })
        if (generation.current !== gen || !drained.length || !joined) return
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
            transport: row.transport,
            ...(row.bytes > 0 && row.bytes <= 256 ? { bytes: row.bytes } : {}),
          })),
        })
        if (generation.current !== gen) return
        if (filed.event) {
          alertRef.current(filed.event.detail)
          const shaped = /port sweep|repeated connections to one port/.test(filed.event.detail)
          if (!shaped || remote?.alerts !== false) {
            void window.wifiMapping?.occupancy?.notify({ title: 'Probe', body: filed.event.detail.slice(0, 180) })
          }
        }
      } finally {
        running = false
      }
    }

    async function arm(): Promise<void> {
      if (appliedSite.current && appliedSite.current !== siteId) {
        applied.current = ''
        appliedSite.current = ''
        listenRef.current([])
        catalogRef.current(null)
        await probes?.stop()
      }
      if (generation.current !== gen) return
      void tick()
      timer = window.setInterval(() => void tick(), 15_000)
    }

    void arm()
    return () => {
      if (generation.current === gen) generation.current += 1
      window.clearInterval(timer)
    }
  }, [claimsKey, enabled, extrasKey, siteId])

  return null
}
