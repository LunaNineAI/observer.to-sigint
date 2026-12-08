import { useEffect, useState } from 'react'
import { commonDecoyOffers, decoyName, decoySeed, profilesFromLog, responsibleAddress, utcDay, type DecoyConnection } from '../../shared/intrusion'
import { ENROLLMENT_CLASSES } from '../../shared/placeRecord'
import { joinedNetworkIsOwned, mergeLiveLanDevices, OWNED_NETWORK_DISCLAIMER, type LanDeviceRow, type OwnedConsent, type SubnetCatalog, type SubnetHost } from '../../shared/ownedNetwork'
import type { SiteRecord } from '../../shared/sites'
import type { DeviceRecord, NetworkRecord } from '../../shared/types'
import { errorText, logError } from '../../shared/outputLog'
import { api, type Account } from '../api'
import { isDemoMode } from '../demo'
import { isViewerOnly } from '../workspace'

const WATCH_COPY = 'This computer announces a changing set of ordinary device names on a network you own and listens on their ports. It records the address, the time, the decoy, and the port, and keeps a profile of a burst. The decoy ports stay open. On a Mac, a block on the rest of this Mac is listed under This Mac. It does not record what was sent.'

const DEMO_LAN: LanDeviceRow[] = [
  { ip: '10.0.0.20', mac: 'aa:bb:cc:dd:ee:01', name: 'kitchen', active: true, lastSeen: '2026-12-05T15:00:00.000Z' },
  { ip: '10.0.0.21', mac: 'aa:bb:cc:dd:ee:02', name: 'spare', active: false, lastSeen: '2026-12-01T15:00:00.000Z' },
]

export function ProbesView({
  account,
  sites,
  lockedSiteId,
  desktopApp,
  networks,
  devices,
  listening,
  liveCatalog,
  liveSeen,
  onConsent,
  onSite,
}: {
  account: Account | null
  sites: SiteRecord[]
  lockedSiteId?: string | null
  desktopApp: boolean
  networks: NetworkRecord[]
  devices: DeviceRecord[]
  listening: string[]
  liveCatalog: SubnetCatalog | null
  liveSeen: string
  onConsent: (consent: OwnedConsent) => void
  onSite: (site: SiteRecord) => void
}) {
  const site = lockedSiteId ? sites.find((item) => item.id === lockedSiteId) ?? null : sites[0] ?? null
  const demo = isDemoMode()
  // A viewer reads this workspace. The service refuses the writes too; saying so
  // here keeps the screen from offering an action that cannot land.
  const readOnly = isViewerOnly(account?.workspaces)
  function readOnlyNote(): boolean {
    if (!readOnly) return false
    setNote('A viewer reads this workspace and cannot change it.')
    return true
  }
  const [connections, setConnections] = useState<DecoyConnection[]>([])
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [savedDevices, setSavedDevices] = useState<LanDeviceRow[]>([])
  const [deviceQuery, setDeviceQuery] = useState('')
  const [showActive, setShowActive] = useState(true)
  const [showPast, setShowPast] = useState(true)
  const [watching, setWatching] = useState(account?.owned?.intrusion === true)
  useEffect(() => {
    setWatching(account?.owned?.intrusion === true)
  }, [account?.owned?.intrusion])
  const offers = commonDecoyOffers(
    networks.map((radio) => ({ bssid: radio.bssid, ssid: radio.ssid, hidden: radio.hidden, vendorOuis: radio.vendorOuis })),
    devices.map((radio) => ({ address: radio.address, addressType: radio.addressType, name: radio.name, serviceUuids: radio.serviceUuids })),
  )
  const marked = responsibleAddress(connections)
  const profiles = profilesFromLog(connections)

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
        if (!stop) {
          const note = errorText(reason, 'The probe log could not be loaded')
          setNote(note)
          logError(note)
        }
      }
    }
    void load()
    const timer = setInterval(() => void load(), 15_000)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [demo, site])

  useEffect(() => {
    if (!site || demo || account?.owned?.addresses !== true) {
      setSavedDevices([])
      return
    }
    let stop = false
    const siteId = site.id
    async function load(): Promise<void> {
      try {
        const devices = await api.lanDevices(siteId)
        if (!stop) setSavedDevices(devices)
      } catch (reason: unknown) {
        if (!stop) setNote(reason instanceof Error ? reason.message : 'The network devices could not be loaded')
      }
    }
    void load()
    const timer = setInterval(() => void load(), 15_000)
    return () => {
      stop = true
      clearInterval(timer)
    }
  }, [account?.owned?.addresses, demo, site])

  async function setWatch(next: boolean) {
    if (readOnlyNote()) return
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
    if (readOnlyNote()) return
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
  const lanRows = demo
    ? DEMO_LAN
    : mergeLiveLanDevices(savedDevices, desktopApp && liveCatalog ? liveCatalog.hosts : null, liveSeen || new Date(0).toISOString())
  const needle = deviceQuery.trim().toLowerCase()
  const shownDevices = lanRows.filter((row) => {
    if (row.active && !showActive) return false
    if (!row.active && !showPast) return false
    if (!needle) return true
    return [row.name, row.ip, row.mac].some((value) => value?.toLowerCase().includes(needle))
  })

  return (
    <section>
      <h2>Probes</h2>
      <p className="owned-help">{OWNED_NETWORK_DISCLAIMER}</p>
      <p className="owned-help">{WATCH_COPY}</p>
      {!site && <p className="empty">Name a place before watching its network.</p>}
      {desktopApp && site && (
        <button type="button" onClick={() => void setWatch(!watching)} disabled={busy}>
          {watching ? 'Stop the watch' : 'Watch this network'}
        </button>
      )}
      {!desktopApp && <p className="note">The watch runs in the Observer desktop app. This tab shows the log saved for the site.</p>}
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
      {site && (
        <div>
          <h3>Local network</h3>
          <div className="datasource-bar">
            <input
              type="search"
              value={deviceQuery}
              placeholder="Filter by name or address"
              aria-label="Filter local network devices"
              onChange={(event) => setDeviceQuery(event.target.value)}
            />
            <button type="button" className={showActive ? 'filter-chip active' : 'filter-chip'} aria-pressed={showActive} onClick={() => setShowActive((current) => !current)}>
              Active
            </button>
            <button type="button" className={showPast ? 'filter-chip active' : 'filter-chip'} aria-pressed={showPast} onClick={() => setShowPast((current) => !current)}>
              Past
            </button>
          </div>
          {shownDevices.length > 0 && (
            <ul className="diff-list">
              {shownDevices.map((row) => (
                <li key={`${row.mac ?? ''}:${row.ip}`}>
                  {row.name || 'Unnamed'} · {row.ip}{row.mac ? ` · ${row.mac}` : ''} · {row.active ? 'Active' : 'Past'} · {seenLabel(row.lastSeen)}
                </li>
              ))}
            </ul>
          )}
          {shownDevices.length === 0 && <p className="empty">{lanRows.length === 0 ? 'No devices on this network yet.' : 'No devices match this filter.'}</p>}
        </div>
      )}
      {profiles.length > 0 && (
        <div>
          <h3>Profiles</h3>
          <ul className="diff-list">
            {profiles.map((profile) => (
              <li key={`${profile.ip}:${profile.pattern}:${profile.startedAt}`}>
                {profile.pattern === 'sweep' ? 'Port sweep' : 'Repeated port'} · {profile.ip} · {profile.summary}
              </li>
            ))}
          </ul>
        </div>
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
      {desktopApp && <NetworkInventory account={account} sites={sites} lockedSiteId={lockedSiteId} intrusion={account?.owned?.intrusion === true} />}
      {note && <p className="note">{note}</p>}
    </section>
  )
}

function NetworkInventory({
  account,
  sites,
  lockedSiteId = null,
  intrusion = false,
}: {
  account: Account | null
  sites: SiteRecord[]
  lockedSiteId?: string | null
  intrusion?: boolean
}) {
  const [catalog, setCatalog] = useState<SubnetCatalog | null>(null)
  const [joined, setJoined] = useState<{ ssid?: string; bssid?: string } | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [owned, setOwned] = useState(account?.owned?.addresses === true)
  const present = catalog?.hosts.filter((host) => host.present && host.role === 'host') ?? []
  const readOnly = isViewerOnly(account?.workspaces)
  function readOnlyNote(): boolean {
    if (!readOnly) return false
    setNote('A viewer reads this workspace and cannot change it.')
    return true
  }

  async function inventory() {
    if (readOnlyNote()) return
    setBusy(true)
    setNote('')
    try {
      const joinedNetwork = await window.wifiMapping?.wardrive.joinedNetwork()
      const claims = sites.flatMap((site) => site.claims)
      if (!joinedNetwork || !joinedNetworkIsOwned(joinedNetwork, claims)) {
        setNote('Join a network you have claimed, with the claimed radio when you set one, then inventory it.')
        return
      }
      if (!owned) {
        await api.saveOwned({ addresses: true, details: false, intrusion })
        setOwned(true)
      }
      const next = await window.wifiMapping?.ownedLan?.catalog()
      if (!next) {
        setNote('This inventory runs in the Observer Mac app.')
        return
      }
      setJoined(joinedNetwork)
      setCatalog(next)
    } catch (reason: unknown) {
      setNote(reason instanceof Error ? reason.message : 'The inventory could not be read')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!catalog) return
    if (readOnlyNote()) return
    const site = lockedSiteId
      ? sites.find((row) => row.id === lockedSiteId) ?? null
      : (joined ? sites.find((row) => joinedNetworkIsOwned(joined, row.claims)) : null)
    if (lockedSiteId && site && joined && !joinedNetworkIsOwned(joined, site.claims)) {
      setNote('Join a network claimed on the site you confirmed for this launch.')
      return
    }
    if (!site) {
      setNote(lockedSiteId ? 'Choose the site for this launch before saving the inventory.' : 'Name a place before saving the inventory.')
      return
    }
    setBusy(true)
    try {
      await api.saveLan(catalog, site.id)
      setNote('Inventory saved to this account.')
    } catch (reason: unknown) {
      setNote(reason instanceof Error ? reason.message : 'The inventory could not be saved')
    } finally {
      setBusy(false)
    }
  }

  function setClass(ip: string, closureClass: SubnetHost['closureClass'] | '') {
    setCatalog((current) => {
      if (!current) return current
      return {
        ...current,
        hosts: current.hosts.map((host) => {
          if (host.ip !== ip) return host
          if (!closureClass) {
            const next = { ...host }
            delete next.closureClass
            return next
          }
          return { ...host, closureClass }
        }),
      }
    })
  }

  return (
    <div>
      <h3>Inventory this network</h3>
      <p className="owned-help">{OWNED_NETWORK_DISCLAIMER}</p>
      <button type="button" onClick={() => void inventory()} disabled={busy}>{busy ? 'Reading…' : 'Inventory this network'}</button>
      {present.length > 0 && (
        <ul className="diff-list">
          {present.map((host) => (
            <li key={host.ip}>
              {host.name || host.ip}
              <select
                aria-label={`Closure for ${host.name || host.ip}`}
                value={host.closureClass ?? ''}
                onChange={(event) => setClass(host.ip, event.target.value as SubnetHost['closureClass'] | '')}
              >
                <option value="">Inferred</option>
                {ENROLLMENT_CLASSES.map((value) => (
                  <option key={value} value={value}>{value === 'vendor_update' ? 'Vendor update' : value === 'isolate' ? 'Isolate or replace' : "This Mac's settings"}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
      {catalog && <button type="button" onClick={() => void save()} disabled={busy}>Save inventory</button>}
      {note && <p className="note">{note}</p>}
    </div>
  )
}

function seenLabel(iso: string): string {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return iso
  return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
