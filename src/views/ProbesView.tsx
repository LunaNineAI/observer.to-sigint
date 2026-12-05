import { useEffect, useState } from 'react'
import { commonDecoyOffers, decoyName, decoySeed, responsibleAddress, utcDay, type DecoyConnection } from '../../shared/intrusion'
import { OWNED_NETWORK_DISCLAIMER, type OwnedConsent } from '../../shared/ownedNetwork'
import type { SiteRecord } from '../../shared/sites'
import type { DeviceRecord, NetworkRecord } from '../../shared/types'
import { api, type Account } from '../api'
import { isDemoMode } from '../demo'

const WATCH_COPY = 'This Mac announces a changing set of ordinary device names on a network you own and listens on their ports. It records the address, the time, the decoy, and the port. It does not record what was sent.'

export function ProbesView({
  account,
  sites,
  lockedSiteId,
  macApp,
  networks,
  devices,
  listening,
  onConsent,
  onSite,
}: {
  account: Account | null
  sites: SiteRecord[]
  lockedSiteId?: string | null
  macApp: boolean
  networks: NetworkRecord[]
  devices: DeviceRecord[]
  listening: string[]
  onConsent: (consent: OwnedConsent) => void
  onSite: (site: SiteRecord) => void
}) {
  const site = lockedSiteId ? sites.find((item) => item.id === lockedSiteId) ?? null : sites[0] ?? null
  const demo = isDemoMode()
  const [connections, setConnections] = useState<DecoyConnection[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [watching, setWatching] = useState(account?.owned?.intrusion === true)
  useEffect(() => {
    setWatching(account?.owned?.intrusion === true)
  }, [account?.owned?.intrusion])
  const offers = commonDecoyOffers(
    networks.map((radio) => ({ bssid: radio.bssid, ssid: radio.ssid, hidden: radio.hidden, vendorOuis: radio.vendorOuis })),
    devices.map((radio) => ({ address: radio.address, addressType: radio.addressType, name: radio.name, serviceUuids: radio.serviceUuids })),
  )
  const marked = responsibleAddress(connections)

  useEffect(() => {
    if (!site || demo) {
      setConnections([])
      return
    }
    let stop = false
    const siteId = site.id
    async function load(): Promise<void> {
      try {
        const body = await api.intrusion(siteId)
        if (!stop) setConnections(body.connections)
      } catch (reason: unknown) {
        if (!stop) setNote(reason instanceof Error ? reason.message : 'The probe log could not be loaded')
      }
    }
    void load()
    const timer = setInterval(() => void load(), 15_000)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [demo, site])

  async function setWatch(next: boolean) {
    setBusy(true)
    setNote('')
    try {
      const saved = await api.saveOwned({
        addresses: next ? true : account?.owned?.addresses === true,
        details: account?.owned?.details === true,
        intrusion: next,
      })
      onConsent(saved)
      setWatching(saved.intrusion)
    } catch (reason: unknown) {
      setNote(reason instanceof Error ? reason.message : 'The watch could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function toggleOffer(profileId: string) {
    if (!site || !watching) return
    const current = site.extraDecoys ?? []
    const extraDecoys = current.includes(profileId)
      ? current.filter((id) => id !== profileId)
      : [...current, profileId].slice(0, 4)
    setBusy(true)
    setNote('')
    try {
      const saved = await api.saveDecoys(site.id, extraDecoys)
      onSite({ ...site, ...(saved.extraDecoys.length ? { extraDecoys: saved.extraDecoys } : { extraDecoys: undefined }) })
    } catch (reason: unknown) {
      setNote(reason instanceof Error ? reason.message : 'The decoy could not be saved')
    } finally {
      setBusy(false)
    }
  }

  const day = utcDay(new Date().toISOString())
  const seed = site ? decoySeed(site.id, day) : 0

  return (
    <section>
      <h2>Probes</h2>
      <p className="owned-help">{OWNED_NETWORK_DISCLAIMER}</p>
      <p className="owned-help">{WATCH_COPY}</p>
      {!site && <p className="empty">Name a place before watching its network.</p>}
      {macApp && site && (
        <button type="button" onClick={() => void setWatch(!watching)} disabled={busy}>
          {watching ? 'Stop the watch' : 'Watch this network'}
        </button>
      )}
      {!macApp && <p className="note">The watch runs in the Observer Mac app. This tab shows the log saved for the site.</p>}
      {listening.length > 0 && <p className="note">Listening as {listening.join(', ')}.</p>}
      {offers.length > 0 && (
        <ul className="diff-list">
          {offers.map((offer) => {
            const added = site?.extraDecoys?.includes(offer.profileId) === true
            const name = site ? decoyName(offer.profileId, seed, []) : null
            return (
              <li key={`${offer.profileId}:${offer.label}`}>
                {offer.label}{name ? ` · ${name}` : ''}
                <button type="button" onClick={() => void toggleOffer(offer.profileId)} disabled={!watching || busy}>
                  {added ? 'Remove decoy' : 'Add decoy'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {connections.length > 0 && (
        <ul className="diff-list">
          {connections.map((row, index) => {
            const responsible = marked?.ip === row.ip
            const state = [row.outcome, row.profiled ? 'profiled' : ''].filter(Boolean).join(', ')
            return (
              <li key={`${row.at}:${row.ip}:${row.port}:${index}`} className={responsible ? 'probe-mark' : undefined}>
                {responsible ? 'Responsible. ' : ''}
                {row.name || 'No announced device'} · {row.ip}{row.mac ? ` · ${row.mac}` : ''} · {row.decoyName} port {row.port} · {state}
              </li>
            )
          })}
        </ul>
      )}
      {connections.length === 0 && site && <p className="empty">{demo ? 'The sample walk has no decoy connections.' : 'No decoy connections yet.'}</p>}
      {note && <p className="note">{note}</p>}
    </section>
  )
}
