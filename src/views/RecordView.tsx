import { useEffect, useState } from 'react'
import { errorText, logError } from '../../shared/outputLog'
import { useLoggedError } from '../OutputLog'
import { ENROLLMENT_CLASSES, localMacSection, macChecksForUpload, sampleRecordMarkdown, type PlaceRecordRun } from '../../shared/placeRecord'
import { OWNED_NETWORK_DISCLAIMER, joinedNetworkIsOwned, type SubnetCatalog, type SubnetHost } from '../../shared/ownedNetwork'
import type { SiteRecord } from '../../shared/sites'
import { api, type Account } from '../api'
import { isDemoMode } from '../demo'
import { sessionToken } from '../session'

const CACHE = 'observer.placeRecord.'

export function RecordView({
  account,
  paid,
  sites,
  macApp,
  onOpenMac,
  lockedSiteId = null,
  intrusion = false,
}: {
  account: Account | null
  paid: boolean
  sites: SiteRecord[]
  macApp: boolean
  onOpenMac: () => void
  lockedSiteId?: string | null
  intrusion?: boolean
}) {
  const demo = isDemoMode()
  const [records, setRecords] = useState<PlaceRecordRun[]>(() => (demo ? [] : readCache(account?.id ?? '')))
  const [localMac, setLocalMac] = useState('')
  const [includeMac, setIncludeMac] = useState(false)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(0)
  const signedIn = Boolean(sessionToken())

  useEffect(() => {
    if (demo || !signedIn || !lockedSiteId) {
      if (!demo && !lockedSiteId) setRecords([])
      return
    }
    let stop = false
    void api.placeRecords(lockedSiteId).then((next) => {
      if (stop) return
      setRecords(next)
      writeCache(account?.id ?? '', next)
      setError('')
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'The record could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [account?.id, demo, signedIn, lockedSiteId])

  useEffect(() => {
    if (!macApp) return
    let stop = false
    void window.wifiMapping?.security?.read().then((readings) => {
      if (!stop) setLocalMac(localMacSection(readings))
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'This Mac could not be read.'))
    })
    return () => {
      stop = true
    }
  }, [macApp])

  async function write() {
    setBusy(true)
    setError('')
    try {
      let checks: { id: string; secure: false }[] | null = null
      if (includeMac && macApp) {
        const readings = await window.wifiMapping?.security?.read()
        checks = readings ? macChecksForUpload(readings) : null
      }
      const next = await api.writePlaceRecord(checks)
      setRecords(next.length ? next : records)
      writeCache(account?.id ?? '', next.length ? next : records)
      setSelected(0)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The record could not be written')
    } finally {
      setBusy(false)
    }
  }

  if (!signedIn && !demo) {
    return <section className="card"><h2>Record</h2><p>Sign in to read the place record.</p></section>
  }

  const current = records[selected] ?? null
  const markdown = demo ? sampleRecordMarkdown() : current?.markdown ?? ''
  const page = [markdown, localMac].filter(Boolean).join('\n')

  return (
    <section className="card">
      <h2>Record</h2>
      <p>One page for this place. Hours are counted from the finding and the disposition. The model does not set the clock.</p>
      {demo && <p className="note">Sample record from the Harbor Annex demo. Nothing is saved.</p>}
      {!demo && !paid && <p className="note">Writing the record is on Pro and Team. A saved record stays readable.</p>}
      {!demo && records.length > 1 && (
        <label>
          Place
          <select aria-label="Place record" value={selected} onChange={(event) => setSelected(Number(event.target.value))}>
            {records.map((record, index) => (
              <option key={record.id} value={index}>{record.siteId ?? 'Place'} · {new Date(record.builtAt).toLocaleString()}</option>
            ))}
          </select>
        </label>
      )}
      {page ? <pre className="record-sheet">{page}</pre> : <p className="empty">No record yet. Name a place, then write the record.</p>}
      {current && (
        <div className="actions">
          <button type="button" onClick={() => download(`${current.id}.md`, current.markdown)}>Download record</button>
          <button type="button" onClick={() => download(`${current.id}-log.md`, current.logMarkdown)}>Download log</button>
        </div>
      )}
      {demo && <button type="button" onClick={() => download('harbor-annex-record.md', page)}>Download sample</button>}
      {current && current.proposals.some((row) => row.kept) && (
        <>
          <h3>Proposals</h3>
          <ul className="diff-list">
            {current.proposals.filter((row) => row.kept).map((row) => (
              <li key={`${row.factId}:${row.class}`}>
                {row.sentence}
                {row.class === 'mac_setting' && macApp && <button type="button" onClick={onOpenMac}>Open This Mac</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      {current && (
        <>
          <h3>Log</h3>
          <pre className="record-sheet">{current.logMarkdown}</pre>
        </>
      )}
      {!demo && paid && (
        <div className="actions">
          {macApp && (
            <label>
              <input type="checkbox" checked={includeMac} onChange={(event) => setIncludeMac(event.target.checked)} />
              Include open checklist counts. Paths stay on this Mac.
            </label>
          )}
          <button type="button" onClick={() => void write()} disabled={busy}>{busy ? 'Writing…' : 'Write the record'}</button>
        </div>
      )}
      {macApp && <OwnedLan account={account} sites={sites} lockedSiteId={lockedSiteId} intrusion={intrusion} />}
      {error && <p className="warn">{error}</p>}
    </section>
  )
}

function OwnedLan({ account, sites, lockedSiteId = null, intrusion = false }: { account: Account | null; sites: SiteRecord[]; lockedSiteId?: string | null; intrusion?: boolean }) {
  const [catalog, setCatalog] = useState<SubnetCatalog | null>(null)
  const [joined, setJoined] = useState<{ ssid?: string; bssid?: string } | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [owned, setOwned] = useState(account?.owned?.addresses === true)

  async function inventory() {
    setBusy(true)
    setNote('')
    try {
      const joined = await window.wifiMapping?.wardrive.joinedNetwork()
      const claims = sites.flatMap((site) => site.claims)
      if (!joined || !joinedNetworkIsOwned(joined, claims)) {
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
      setJoined(joined)
      setCatalog(next)
    } catch (reason: unknown) {
      setNote(reason instanceof Error ? reason.message : 'The inventory could not be read')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!catalog) return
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

  const present = catalog?.hosts.filter((host) => host.present && host.role === 'host') ?? []

  return (
    <div>
      <h3>Owned network</h3>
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

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

function readCache(accountId: string): PlaceRecordRun[] {
  if (!accountId || typeof localStorage === 'undefined') return []
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE + accountId) ?? '[]') as PlaceRecordRun[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeCache(accountId: string, records: PlaceRecordRun[]) {
  if (!accountId || typeof localStorage === 'undefined') return
  localStorage.setItem(CACHE + accountId, JSON.stringify(records))
}
