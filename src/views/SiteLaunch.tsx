import { useEffect, useState } from 'react'
import {
  DEFAULT_SITE_RADIUS_M,
  MAX_SITE_RADIUS_M,
  MIN_SITE_RADIUS_M,
  asSiteDraft,
  boundaryLabel,
  parseSiteFloor,
  type SiteRecord,
} from '../../shared/sites'
import { api, type Account, type Workspace } from '../api'
import { track } from '../analytics'
import { operableWorkspaces, storedWorkspaceId, writeWorkspace } from '../workspace'

export function SiteLaunch({
  account,
  onConfirmed,
}: {
  account: Account
  onConfirmed: (site: SiteRecord, orgId: string) => Promise<void>
}) {
  const workspaces = operableWorkspaces(account.workspaces)
  const listed = workspaces.length > 0
    ? workspaces
    : [{ id: account.id, name: 'Personal', kind: 'personal' as const, role: 'owner' as const }]
  const [workspaceId, setWorkspaceId] = useState(() => initialWorkspace(account.id, listed))
  const [sites, setSites] = useState<SiteRecord[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [floorText, setFloorText] = useState('')
  const [radiusM, setRadiusM] = useState(DEFAULT_SITE_RADIUS_M)
  const [notice, setNotice] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const site = sites.find((item) => item.id === selected) ?? null
  const floor = parseSiteFloor(floorText)
  const needsFloor = creating || (site != null && site.floor == null)

  useEffect(() => {
    writeWorkspace(account.id, workspaceId)
    let stop = false
    setError('')
    void api.sites().then((next) => {
      if (stop) return
      setSites(next)
      setSelected((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? null)
      setCreating(next.length === 0)
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'Sites could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [account.id, workspaceId])

  useEffect(() => {
    if (!site || creating) return
    setFloorText(site.floor == null ? '' : String(site.floor))
    setNotice(Boolean(site.recordingSignConfirmedAt))
  }, [site, creating])

  function chooseWorkspace(id: string) {
    if (id === workspaceId) return
    setSelected(null)
    setSites([])
    setCreating(false)
    setName('')
    setFloorText('')
    setNotice(false)
    setWorkspaceId(id)
  }

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      writeWorkspace(account.id, workspaceId)
      let saved = site
      if (creating || !saved) {
        const fix = await currentFix()
        const draft = asSiteDraft({
          name,
          boundary: { kind: 'radius', lat: fix.lat, lon: fix.lon, radiusM },
          claims: [],
          floor,
        }, { requireFloor: true })
        if (!draft) throw new Error('Name the site, choose a floor from 1 to 200, and choose a radius')
        saved = await api.createSite(draft)
        track('site_created')
      } else if (saved.floor == null || (floor != null && floor !== saved.floor)) {
        const draft = asSiteDraft({
          name: saved.name,
          boundary: saved.boundary,
          claims: saved.claims,
          advertiserClaims: saved.advertiserClaims,
          walkEveryDays: saved.walkEveryDays,
          floor,
        }, { requireFloor: true })
        if (!draft) throw new Error('Choose a floor from 1 to 200')
        saved = await api.updateSite(saved.id, draft)
      }
      if (notice !== Boolean(saved.recordingSignConfirmedAt)) {
        saved = await api.confirmRecordingSign(saved.id, notice)
      }
      track('site_launch_confirmed')
      await onConfirmed(saved, workspaceId)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The site could not be saved')
    } finally {
      setBusy(false)
    }
  }

  const ready = creating
    ? name.trim().length > 0 && floor != null && radiusM >= MIN_SITE_RADIUS_M && radiusM <= MAX_SITE_RADIUS_M
    : site != null && (!needsFloor || floor != null)

  return (
    <section className="card site-launch" aria-labelledby="site-launch-title">
      <h2 id="site-launch-title">Site for this launch</h2>
      <p>Choose the workspace and the site before sensing starts. Sweeps, silent video, and the owned-network inventory stay on that site.</p>
      {listed.length > 1 && (
        <label>
          Workspace
          <select aria-label="Workspace" value={workspaceId} onChange={(event) => chooseWorkspace(event.target.value)}>
            {listed.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>{workspaceLabel(workspace)}</option>
            ))}
          </select>
        </label>
      )}
      {listed.length === 1 && <p>{workspaceLabel(listed[0])}.</p>}
      {error && <p className="warn">{error}</p>}
      {!creating && sites.length > 0 && (
        <div className="actions">
          {sites.map((item) => (
            <button key={item.id} type="button" className={item.id === site?.id ? 'active' : ''} onClick={() => { setCreating(false); setSelected(item.id) }}>
              {item.name}
            </button>
          ))}
          <button type="button" onClick={() => { setCreating(true); setName(''); setFloorText(''); setNotice(false) }}>New site</button>
        </div>
      )}
      {site && !creating && (
        <div>
          <p>{site.floor == null ? 'Floor not set.' : `Floor ${site.floor}.`} {boundaryLabel(site.boundary)}.</p>
          {site.floor == null && (
            <label>
              Floor
              <input
                aria-label="Floor"
                type="number"
                min={1}
                max={200}
                step={1}
                value={floorText}
                placeholder="Which floor are you on?"
                onChange={(event) => setFloorText(event.target.value)}
              />
            </label>
          )}
        </div>
      )}
      {creating && (
        <div className="site-create">
          <input aria-label="Site name" value={name} placeholder="Site name" maxLength={80} onChange={(event) => setName(event.target.value)} />
          <label>
            Floor
            <input
              aria-label="Floor"
              type="number"
              min={1}
              max={200}
              step={1}
              value={floorText}
              placeholder="Which floor are you on?"
              onChange={(event) => setFloorText(event.target.value)}
            />
          </label>
          <label>
            Radius
            <input
              aria-label="Site radius in meters"
              type="number"
              min={MIN_SITE_RADIUS_M}
              max={MAX_SITE_RADIUS_M}
              value={radiusM}
              onChange={(event) => setRadiusM(Number(event.target.value))}
            />
          </label>
          <p className="owned-help">The circle is centered on this device. Claims come after the walk.</p>
          {sites.length > 0 && <button type="button" onClick={() => setCreating(false)}>Cancel</button>}
        </div>
      )}
      <label>
        <input type="checkbox" checked={notice} onChange={(event) => setNotice(event.target.checked)} />
        A recording notice is posted at this site
      </label>
      <p className="owned-help">A beacon drive can start once the site is saved. Silent video stays off until the notice is confirmed.</p>
      <button type="button" disabled={busy || !ready} onClick={() => void confirm()}>{busy ? 'Saving…' : 'Use this site'}</button>
    </section>
  )
}

function initialWorkspace(accountId: string, workspaces: Workspace[]): string {
  const stored = storedWorkspaceId()
  const match = workspaces.find((workspace) => workspace.id === (stored ?? accountId))
  return match?.id ?? workspaces[0]?.id ?? accountId
}

function workspaceLabel(workspace: Workspace): string {
  return `${workspace.name} (${workspace.role})`
}

function currentFix(): Promise<{ lat: number; lon: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is unavailable. Allow location, then save the site.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lon: position.coords.longitude }),
      () => reject(new Error('Location is unavailable. Allow location, then save the site.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    )
  })
}
