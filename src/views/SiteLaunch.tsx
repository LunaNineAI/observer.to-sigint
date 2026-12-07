import { useEffect, useRef, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import {
  DEFAULT_SITE_RADIUS_M,
  asSiteDraft,
  boundaryLabel,
  parseSiteFloor,
  siteAddressLabel,
  type SiteRecord,
} from '../../shared/sites'
import { api, placeCorrection, type Account, type Workspace } from '../api'
import { track } from '../analytics'
import { operableWorkspaces, storedWorkspaceId, writeWorkspace } from '../workspace'
import { emptySiteAddressInput, siteAddressFromInput, siteAddressGap, SiteAddressFields, SitePlaceCorrection, type SiteAddressInput } from './SiteAddressFields'
import { LOCATION_UNAVAILABLE, SitePinEditor, useFreshSitePin } from './SitePinMap'
import { useUnitSystem } from '../unitSystem'

export function SiteLaunch({
  account,
  onConfirmed,
}: {
  account: Account
  onConfirmed: (site: SiteRecord, orgId: string) => Promise<void>
}) {
  const system = useUnitSystem()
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
  const [address, setAddress] = useState<SiteAddressInput>(emptySiteAddressInput)
  const [notice, setNotice] = useState(false)
  const [error, setError] = useLoggedError()
  const [correction, setCorrection] = useState<{ postal?: string; region?: string } | null>(null)
  const correctionRef = useRef(correction)
  const checkedPin = useRef<{ lat: number; lon: number } | null>(null)
  correctionRef.current = correction
  const [pinSession, setPinSession] = useState(0)
  const [busy, setBusy] = useState(false)
  const { pin, setPin, locating, error: locationError, retry } = useFreshSitePin(creating, pinSession)
  const site = sites.find((item) => item.id === selected) ?? null
  const floor = parseSiteFloor(floorText)
  const enteredAddress = siteAddressFromInput(address)
  const needsFloor = creating || (site != null && site.floor == null)
  const needsAddress = creating || (site != null && site.address == null)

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
    setAddress(emptySiteAddressInput())
    setNotice(Boolean(site.recordingSignConfirmedAt))
  }, [site, creating])

  useEffect(() => {
    const previous = checkedPin.current
    checkedPin.current = pin
    if (!correctionRef.current || !previous) return
    if (pin && previous.lat === pin.lat && previous.lon === pin.lon) return
    setCorrection(null)
    setError('')
  }, [pin])

  function chooseWorkspace(id: string) {
    if (id === workspaceId) return
    setSelected(null)
    setSites([])
    setCreating(false)
    setName('')
    setFloorText('')
    setAddress(emptySiteAddressInput())
    setNotice(false)
    setCorrection(null)
    setPinSession((session) => session + 1)
    setWorkspaceId(id)
  }

  async function confirm() {
    setBusy(true)
    setError('')
    setCorrection(null)
    try {
      writeWorkspace(account.id, workspaceId)
      let saved = site
      if (creating || !saved) {
        if (!pin) throw new Error(LOCATION_UNAVAILABLE)
        const draft = asSiteDraft({
          name,
          boundary: { kind: 'radius', lat: pin.lat, lon: pin.lon, radiusM: DEFAULT_SITE_RADIUS_M },
          claims: [],
          floor,
          address: enteredAddress,
        }, { requireFloor: true, requireAddress: true })
        if (!draft) throw new Error('Name the site, choose a floor from 1 to 200, and enter the city, state, and ZIP')
        saved = await api.createSite(draft)
        track('site_created')
      } else if (saved.floor == null || (floor != null && floor !== saved.floor) || saved.address == null) {
        const draft = asSiteDraft({
          name: saved.name,
          boundary: saved.boundary,
          claims: saved.claims,
          advertiserClaims: saved.advertiserClaims,
          walkEveryDays: saved.walkEveryDays,
          floor,
          ...(saved.address == null ? { address: enteredAddress } : {}),
        }, { requireFloor: true, requireAddress: saved.address == null })
        if (!draft) throw new Error(saved.address == null ? 'Enter the city, state, and ZIP' : 'Choose a floor from 1 to 200')
        saved = await api.updateSite(saved.id, draft)
      }
      if (notice !== Boolean(saved.recordingSignConfirmedAt)) {
        saved = await api.confirmRecordingSign(saved.id, notice)
      }
      track('site_launch_confirmed')
      await onConfirmed(saved, workspaceId)
    } catch (reason: unknown) {
      setCorrection(placeCorrection(reason))
      setError(reason instanceof Error ? reason.message : 'The site could not be saved')
    } finally {
      setBusy(false)
    }
  }

  const ready = creating
    ? name.trim().length > 0 && floor != null && enteredAddress != null && pin != null
    : site != null && (!needsFloor || floor != null) && (!needsAddress || enteredAddress != null)
  const gap = launchSiteGap({
    creating,
    hasSite: site != null,
    name,
    floor,
    needsFloor,
    needsAddress,
    address,
    hasPin: pin != null,
    locating,
  })
  const typed = launchFieldsTouched(creating, name, floorText, address, site?.floor)
  const showGap = !ready && typed && gap != null && gap !== error && gap !== locationError
  const shownError = error || locationError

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
      {shownError && <p className="warn">{shownError}</p>}
      {correction && (
        <SitePlaceCorrection
          postal={correction.postal}
          region={correction.region}
          onPostal={(postal) => setAddress((current) => ({ ...current, postal }))}
          onRegion={(region) => setAddress((current) => ({ ...current, region }))}
        />
      )}
      {!creating && sites.length > 0 && (
        <div className="actions">
          {sites.map((item) => (
            <button key={item.id} type="button" className={item.id === site?.id ? 'active' : ''} onClick={() => { setCreating(false); setSelected(item.id) }}>
              {item.name}
            </button>
          ))}
          <button type="button" onClick={() => { setCreating(true); setName(''); setFloorText(''); setAddress(emptySiteAddressInput()); setNotice(false); setError(''); setCorrection(null); setPinSession((session) => session + 1) }}>New site</button>
        </div>
      )}
      {site && !creating && (
        <div>
          <p>{site.floor == null ? 'Floor not set.' : `Floor ${site.floor}.`} {site.address ? `${siteAddressLabel(site.address)}.` : 'Address not set.'} {boundaryLabel(site.boundary, system)}.</p>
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
          {site.address == null && <SiteAddressFields value={address} onChange={setAddress} />}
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
          <SiteAddressFields value={address} onChange={setAddress} />
          <SitePinEditor
            pin={pin}
            radiusM={DEFAULT_SITE_RADIUS_M}
            onPin={setPin}
            locating={locating}
            failed={Boolean(locationError)}
            onRetry={retry}
            note="Claims come after the walk."
          />
          {sites.length > 0 && <button type="button" onClick={() => setCreating(false)}>Cancel</button>}
        </div>
      )}
      <label>
        <input type="checkbox" checked={notice} onChange={(event) => setNotice(event.target.checked)} />
        A recording notice is posted at this site
      </label>
      <p className="owned-help">A beacon drive can start once the site is saved. Silent video stays off until the notice is confirmed.</p>
      {showGap && <p className="warn" id="site-launch-gap">{gap}</p>}
      <button type="button" disabled={busy || !ready} aria-describedby={showGap ? 'site-launch-gap' : undefined} onClick={() => void confirm()}>{busy ? 'Saving…' : 'Use this site'}</button>
    </section>
  )
}

function launchSiteGap(input: {
  creating: boolean
  hasSite: boolean
  name: string
  floor: number | null
  needsFloor: boolean
  needsAddress: boolean
  address: SiteAddressInput
  hasPin: boolean
  locating: boolean
}): string | null {
  if (input.creating) {
    if (!input.name.trim()) return 'Name the site'
    if (input.floor == null) return 'Choose a floor from 1 to 200'
    const addressGap = siteAddressGap(input.address)
    if (addressGap) return addressGap
    if (!input.hasPin && !input.locating) return LOCATION_UNAVAILABLE
    return null
  }
  if (!input.hasSite) return null
  if (input.needsFloor && input.floor == null) return 'Choose a floor from 1 to 200'
  if (input.needsAddress) return siteAddressGap(input.address)
  return null
}

function launchFieldsTouched(
  creating: boolean,
  name: string,
  floorText: string,
  address: SiteAddressInput,
  siteFloor: number | null | undefined,
): boolean {
  const addressTyped = address.kind !== '' || address.city.trim() !== '' || address.region.trim() !== '' || address.postal.trim() !== ''
  if (addressTyped) return true
  if (!creating) {
    const storedFloor = siteFloor == null ? '' : String(siteFloor)
    return floorText.trim() !== storedFloor
  }
  return name.trim() !== '' || floorText.trim() !== ''
}

function initialWorkspace(accountId: string, workspaces: Workspace[]): string {
  const stored = storedWorkspaceId()
  const match = workspaces.find((workspace) => workspace.id === (stored ?? accountId))
  return match?.id ?? workspaces[0]?.id ?? accountId
}

function workspaceLabel(workspace: Workspace): string {
  return `${workspace.name} (${workspace.role})`
}
