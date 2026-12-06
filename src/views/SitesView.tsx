import { useEffect, useMemo, useState } from 'react'
import { errorText, logError } from '../../shared/outputLog'
import { useLoggedError } from '../OutputLog'
import { accessPointByBssid } from '../../shared/accessPoints'
import { siteEventId, type Disposition, type DispositionKind, type DispositionStatus } from '../../shared/disposition'
import { claimSearchId, eventSearchId, parseSiteSearchId, siteSearchId } from '../../shared/search'
import { currentBusinesses } from '../../shared/nearbyBusiness'
import {
  SECURITY_LABELS,
  asSiteDraft,
  baselineFor,
  boundaryLabel,
  parseSiteFloor,
  securityChangeText,
  siteAddressLabel,
  siteDiff,
  ssidKey,
  strongestSecurity,
  walkBoundary,
  walkDue,
  walkIntervalDays,
  type AdvertiserClaim,
  type HeardAdvertiser,
  type HeardBeacon,
  type SiteEvent,
  type SiteWalk,
  type SiteBoundary,
  type SiteClaim,
  type SiteDraft,
  type SiteRecord,
} from '../../shared/sites'
import { ActivityRow, shortWhen } from '../ActivityRow'
import { RadiusField } from '../RadiusField'
import { useUnitSystem } from '../unitSystem'
import { formatSpan } from '../../shared/units'
import { CameraPanel } from './CameraPanel'
import { emptySiteAddressInput, siteAddressFromInput, SiteAddressFields } from './SiteAddressFields'
import { api } from '../api'
import { track } from '../analytics'
import { isDemoMode } from '../demo'
import { demoSite } from '../demoData'
import { DispositionControl } from '../DispositionControl'
import { sessionToken } from '../session'
import { Wardrive } from '../native/drive'
import { useScrollToSearch } from '../searchFocus'
import type { AccessPoint, Fix } from '../types'
import { readSitesPref, writeSitesFilter } from '../viewPrefs'
import { OccupancyView } from './OccupancyView'
import { AlarmHours } from './AlarmHours'
import { SitePinEditor, useFreshSitePin } from './SitePinMap'

export function SitesView({
  focusId = null,
  selectedId = null,
  accessPoints,
  dispositions,
  onDisposition,
  paid = false,
  recordingSiteId = null,
  launchSiteId = null,
  driveRunning = false,
  onCreated,
  onDeleted,
}: {
  focusId?: string | null
  selectedId?: string | null
  phone: Fix | null
  accessPoints: AccessPoint[]
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
  paid?: boolean
  recordingSiteId?: string | null
  launchSiteId?: string | null
  driveRunning?: boolean
  onCreated?: (site: SiteRecord) => Promise<void>
  onDeleted?: (siteId: string) => Promise<void>
}) {
  const demo = isDemoMode()
  const system = useUnitSystem()
  const [sites, setSites] = useState<SiteRecord[]>(() => (demo ? [demoSite()] : []))
  const [selected, setSelected] = useState<string | null>(() => (demo ? demoSite().id : null))
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [floorText, setFloorText] = useState('')
  const [address, setAddress] = useState(emptySiteAddressInput)
  const [radiusM, setRadiusM] = useState(150)
  const [boundary, setBoundary] = useState<SiteBoundary | null>(null)
  const [creating, setCreating] = useState(false)
  const signedIn = Boolean(sessionToken())
  const { pin, setPin, locating, error: locationError, retry } = useFreshSitePin(creating && !demo && signedIn)
  const site = sites.find((item) => item.id === selected) ?? null
  const enteredAddress = siteAddressFromInput(address)
  const points = useMemo(() => new Map(accessPointByBssid(accessPoints)), [accessPoints])

  async function load() {
    const next = await api.sites()
    setSites(next)
    setSelected((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? null)
  }

  useEffect(() => {
    if (!selectedId || !sites.some((item) => item.id === selectedId)) return
    setSelected(selectedId)
  }, [selectedId, sites])

  useEffect(() => {
    if (!focusId) return
    const parsed = parseSiteSearchId(focusId)
    if (!parsed || !sites.some((item) => item.id === parsed.siteId)) return
    setSelected(parsed.siteId)
  }, [focusId, sites])

  useScrollToSearch(focusId)

  useEffect(() => {
    if (demo || !signedIn) return
    let stopped = false
    const refresh = () => {
      void load().catch((reason: unknown) => {
        if (!stopped) setError(reason instanceof Error ? reason.message : 'Sites could not be loaded')
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 30_000)
    return () => {
      stopped = true
      window.clearInterval(timer)
    }
  }, [signedIn, demo])

  async function createSite() {
    setBusy(true)
    setError('')
    try {
      const nextBoundary = boundary?.kind === 'walk'
        ? boundary
        : pin
          ? { kind: 'radius' as const, lat: pin.lat, lon: pin.lon, radiusM }
          : null
      const level = parseSiteFloor(floorText)
      const draft = asSiteDraft({ name, boundary: nextBoundary, claims: [], floor: level, address: enteredAddress }, { requireFloor: true, requireAddress: true })
      if (!draft) throw new Error('Name the site, choose a floor from 1 to 200, enter the address, and choose a radius or a walk')
      const created = await api.createSite(draft)
      track('site_created')
      setName('')
      setFloorText('')
      setAddress(emptySiteAddressInput())
      setBoundary(null)
      setCreating(false)
      await load()
      setSelected(created.id)
      if (onCreated) await onCreated(created)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The site could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function useDrive() {
    setError('')
    try {
      const local = await Wardrive.getLocalCatalog()
      const scans = JSON.parse(local.journal || '[]') as { lat?: number | null; lon?: number | null; siteId?: string | null }[]
      const mine = launchSiteId ? scans.filter((scan) => scan.siteId === launchSiteId) : []
      const next = walkBoundary(mine.flatMap((scan) => (
        scan.lat != null && scan.lon != null ? [{ lat: scan.lat, lon: scan.lon }] : []
      )))
      if (!next) throw new Error('This drive has no GPS points yet')
      setBoundary(next)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The drive could not be read')
    }
  }

  if (!signedIn && !demo) {
    return <section className="card"><h2>Sites</h2><p>Sign in to keep a site on this account.</p></section>
  }

  return (
    <section className="card site-view">
      <h2>Sites</h2>
      <p>A site is the radius or walk you are responsible for, and the radios you claim there.</p>
      {demo && <p className="owned-help">Sample site. Nothing is saved.</p>}
      {(error || (boundary?.kind !== 'walk' && locationError)) && <p className="warn">{error || locationError}</p>}
      {!demo && (
        creating ? (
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
            <RadiusField meters={radiusM} onMeters={(next) => { setRadiusM(next); setBoundary(null) }} />
            <SiteAddressFields value={address} onChange={setAddress} />
            <button type="button" onClick={() => void useDrive()}>Use this drive</button>
            <button type="button" onClick={() => void createSite()} disabled={busy || parseSiteFloor(floorText) == null || enteredAddress == null || (boundary?.kind !== 'walk' && pin == null)}>{busy ? 'Saving…' : 'Save site'}</button>
            <button type="button" onClick={() => { setCreating(false); setBoundary(null); setAddress(emptySiteAddressInput()) }}>Cancel</button>
            {boundary?.kind === 'walk' && <p className="owned-help">{boundaryLabel(boundary, system)} selected.</p>}
            {boundary?.kind !== 'walk' && (
              <SitePinEditor
                pin={pin}
                radiusM={radiusM}
                onPin={setPin}
                locating={locating}
                failed={Boolean(locationError)}
                onRetry={retry}
              />
            )}
          </div>
        ) : (
          <button type="button" onClick={() => { setBoundary(null); setAddress(emptySiteAddressInput()); setError(''); setCreating(true) }}>New site</button>
        )
      )}
      {sites.length === 0 && <p className="empty">No sites yet.</p>}
      <div className="actions">
        {sites.map((item) => (
          <button key={item.id} type="button" className={item.id === site?.id ? 'active' : ''} data-search-id={siteSearchId(item.id)} onClick={() => setSelected(item.id)}>
            {item.name}
          </button>
        ))}
      </div>
      {site && (
        <SiteDetail
          focusId={focusId}
          site={site}
          readOnly={demo}
          paid={paid}
          points={points}
          dispositions={dispositions}
          onDisposition={onDisposition}
          onChange={async (next) => {
            setSites((current) => current.map((item) => item.id === next.id ? next : item))
          }}
          recordingSiteId={recordingSiteId}
          driveRunning={driveRunning}
          onDelete={async () => {
            const id = site.id
            await api.deleteSite(id)
            track('site_deleted')
            await load()
            await onDeleted?.(id)
          }}
        />
      )}
      {!demo && signedIn && <OccupancyView fixture={false} onNotice={() => undefined} />}
    </section>
  )
}

function BusinessList({ site }: { site: SiteRecord }) {
  const businesses = currentBusinesses(site)
  return (
    <div>
      <h3>Nearby businesses</h3>
      <p className="owned-help">Public names from the street address, without the apartment number, and from places near the pin. A match to a radio is an assumption, not a claim.</p>
      {businesses.length === 0 && <p>No public business names are stored for this address yet.</p>}
      {businesses.length > 0 && (
        <ul>
          {businesses.map((business) => (
            <li key={`${business.source}:${business.name}`}>
              {business.name}
              {business.category ? ` · ${business.category}` : ''}
              {business.relation === 'at address' ? ' · at this address' : ' · nearby'}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SiteDetail({
  focusId = null,
  site,
  readOnly = false,
  paid = false,
  points,
  dispositions,
  onDisposition,
  onChange,
  onDelete,
  recordingSiteId = null,
  driveRunning = false,
}: {
  focusId?: string | null
  site: SiteRecord
  readOnly?: boolean
  paid?: boolean
  points: Map<string, AccessPoint>
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
  onChange: (site: SiteRecord) => Promise<void>
  onDelete: () => Promise<void>
  recordingSiteId?: string | null
  driveRunning?: boolean
}) {
  const system = useUnitSystem()
  const diff = siteDiff(site)
  const [claims, setClaims] = useState<SiteClaim[]>(site.claims)
  const [advertiserClaims, setAdvertiserClaims] = useState<AdvertiserClaim[]>(site.advertiserClaims ?? [])
  const [walks, setWalks] = useState<SiteWalk[]>(() => (readOnly && site.lastWalk ? [site.lastWalk] : []))
  const [everyDays, setEveryDays] = useState(String(walkIntervalDays(site)))
  const [floorText, setFloorText] = useState(site.floor == null ? '' : String(site.floor))
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [showExpected, setShowExpected] = useState(false)
  const due = walkDue(site)
  useEffect(() => {
    setClaims(site.claims)
    setAdvertiserClaims(site.advertiserClaims ?? [])
    setEveryDays(String(walkIntervalDays(site)))
    setFloorText(site.floor == null ? '' : String(site.floor))
    setShowExpected(false)
  }, [site])
  useEffect(() => {
    setConfirming(false)
    setDeleting(false)
  }, [site.id])
  useEffect(() => {
    if (readOnly) {
      setWalks(site.lastWalk ? [site.lastWalk] : [])
      return
    }
    let stop = false
    void api.walks(site.id).then((next) => {
      if (!stop) setWalks(next ?? [])
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'Walks could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [readOnly, site.id, site.lastWalk])
  const heard = site.lastWalk?.heard ?? []
  const heardAdvertisers = (site.lastWalk?.heardDevices ?? []).filter((device) => device.name)
  const groups = groupHeard(heard)

  function advertiserClaimed(device: HeardAdvertiser): boolean {
    const name = device.name?.trim().toLowerCase()
    return advertiserClaims.some((claim) => claim.name.trim().toLowerCase() === name && claim.address === device.address)
  }

  function toggleAdvertiser(device: HeardAdvertiser) {
    const name = device.name?.trim()
    if (!name) return
    setAdvertiserClaims((current) => {
      if (current.some((claim) => claim.address === device.address && claim.name.trim().toLowerCase() === name.toLowerCase())) {
        return current.filter((claim) => claim.address !== device.address || claim.name.trim().toLowerCase() !== name.toLowerCase())
      }
      return [...current, {
        name,
        address: device.address,
        random: device.addressType == null ? null : device.addressType === 'random',
        serviceUuids: device.serviceUuids ?? [],
      }]
    })
  }

  function claimedBssid(bssid: string): boolean {
    return claims.some((claim) => claim.bssid === bssid)
  }

  function toggleBssid(beacon: HeardBeacon, baseline: SiteClaim['baseline']) {
    setClaims((current) => {
      if (current.some((claim) => claim.bssid === beacon.bssid)) {
        return current.filter((claim) => claim.bssid !== beacon.bssid)
      }
      const fingerprint = beacon.capabilities == null && beacon.vendorOuis == null
        ? {}
        : { capabilities: beacon.capabilities ?? '', vendorOuis: beacon.vendorOuis ?? [] }
      return [...current, { ssid: beacon.ssid, bssid: beacon.bssid, baseline, ...fingerprint }]
    })
  }

  function toggleName(ssid: string, baseline: SiteClaim['baseline']) {
    const key = ssidKey(ssid)
    setClaims((current) => {
      if (current.some((claim) => !claim.bssid && ssidKey(claim.ssid) === key)) {
        return current.filter((claim) => claim.bssid || ssidKey(claim.ssid) !== key)
      }
      return [...current, { ssid, bssid: null, baseline }]
    })
  }

  function setBaseline(ssid: string, baseline: SiteClaim['baseline']) {
    const key = ssidKey(ssid)
    setClaims((current) => current.map((claim) => ssidKey(claim.ssid) === key ? { ...claim, baseline } : claim))
  }

  function setClosure(ssid: string, closureClass: SiteClaim['closureClass'] | '') {
    const key = ssidKey(ssid)
    setClaims((current) => current.map((claim) => {
      if (ssidKey(claim.ssid) !== key) return claim
      if (!closureClass) {
        const next = { ...claim }
        delete next.closureClass
        return next
      }
      return { ...claim, closureClass }
    }))
  }

  async function saveFloor() {
    const level = parseSiteFloor(floorText)
    if (level == null) {
      setError('Enter a whole floor from 1 to 200.')
      return
    }
    const draft = asSiteDraft({
      name: site.name,
      boundary: site.boundary,
      claims: site.claims,
      walkEveryDays: site.walkEveryDays,
      floor: level,
    })
    if (!draft) {
      setError('Enter a whole floor from 1 to 200.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const saved = await api.updateSite(site.id, draft)
      track('site_updated')
      await onChange(saved)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The floor could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function saveInterval() {
    const draft = asSiteDraft({ name: site.name, boundary: site.boundary, claims, walkEveryDays: Number(everyDays) })
    if (!draft) {
      setError('The re-walk interval must be 1 to 90 days')
      return
    }
    try {
      const saved = await api.updateSite(site.id, draft)
      track('site_updated')
      await onChange(saved)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The interval could not be saved')
    }
  }

  async function saveClaims() {
    setBusy(true)
    setError('')
    try {
      const draft: SiteDraft = { name: site.name, boundary: site.boundary, claims, advertiserClaims }
      const saved = await api.updateSite(site.id, draft)
      track('site_updated')
      await onChange(saved)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The claims could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (driveRunning || deleting) return
    setDeleting(true)
    setError('')
    try {
      await onDelete()
      setConfirming(false)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The site could not be deleted')
    } finally {
      setDeleting(false)
    }
  }

  async function download() {
    if (!paid) {
      setError('The PCI DSS 11.2.1 PDF is on Pro and Team.')
      return
    }
    try {
      const blob = await api.siteReport(site.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'pci-dss-11-2-1.pdf'
      link.click()
      URL.revokeObjectURL(url)
      track('pci_pdf_downloaded')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The PDF could not be downloaded')
    }
  }

  return (
    <div className="site-detail">
      <div className="log-head">
        <div>
          <h2>{site.name}</h2>
          <p>{site.floor == null ? 'Floor not set.' : `Floor ${site.floor}.`} {site.address ? `${siteAddressLabel(site.address)}.` : 'Address not set.'} {boundaryLabel(site.boundary, system)}. Last walked {site.lastWalk ? new Date(site.lastWalk.walkedAt).toLocaleString() : 'not yet'}.</p>
          {due.overdue && <p className="warn">Re-walk due {new Date(due.dueAt).toLocaleDateString()}.</p>}
        </div>
        {!readOnly && (
          <div className="actions">
            <button type="button" onClick={() => void download()}>{paid ? 'Download PCI PDF' : 'PCI PDF is on Pro'}</button>
            <button type="button" className="danger" onClick={() => { setError(''); setConfirming(true) }}>Delete site</button>
          </div>
        )}
      </div>
      <BusinessList site={site} />
      {confirming && (
        <div className="prompt" role="dialog" aria-labelledby="delete-site-title">
          <div>
            <h3 id="delete-site-title">Delete {site.name}?</h3>
            {driveRunning ? (
              <p>Stop the drive before deleting a site. Sensing is still running.</p>
            ) : (
              <p>This removes the site and the walks and cameras stored with it.</p>
            )}
            {error && <p className="warn">{error}</p>}
          </div>
          <div className="actions">
            <button type="button" onClick={() => setConfirming(false)} disabled={deleting}>Cancel</button>
            <button type="button" className="danger" disabled={driveRunning || deleting} onClick={() => void confirmDelete()}>{deleting ? 'Deleting…' : 'Delete site'}</button>
          </div>
        </div>
      )}
      <CameraPanel site={site} readOnly={readOnly} canRecord={recordingSiteId == null || recordingSiteId === site.id} onSite={(next) => void onChange(next)} />
      {!readOnly && (
        <label>
          Re-walk every
          <input
            aria-label="Re-walk interval in days"
            type="number"
            min={1}
            max={90}
            value={everyDays}
            onChange={(event) => setEveryDays(event.target.value)}
            onBlur={() => void saveInterval()}
          />
          days
        </label>
      )}
      {!readOnly && (
        <label>
          Which floor are you on?
          <input
            aria-label="Floor"
            type="number"
            min={1}
            max={200}
            step={1}
            value={floorText}
            onChange={(event) => setFloorText(event.target.value)}
          />
          <button type="button" onClick={() => void saveFloor()} disabled={busy || parseSiteFloor(floorText) == null}>Save floor</button>
        </label>
      )}
      <OccupantNotes siteId={site.id} skip={readOnly} />
      {!readOnly && <AlarmHours siteId={site.id} />}
      <section className="review-section">
        <h3>Now</h3>
        {diff.heardNotListed.length === 0 && diff.expectedMissing.length === 0 && diff.securityChanges.length === 0 && (
          <p className="empty">{site.lastWalk ? 'No differences on the last walk.' : 'No walk yet.'}</p>
        )}
        {diff.heardNotListed.length > 0 && (
          <>
            <h3>Heard and not on the list</h3>
            <ul className="activity-list">
              {diff.heardNotListed.map((beacon) => (
                <ActivityRow
                  key={beacon.bssid}
                  text={beacon.ssid || beacon.bssid}
                  chip={beacon.security}
                  details={<RowDisposition beacon={beacon} points={points} dispositions={dispositions} onDisposition={onDisposition} />}
                />
              ))}
            </ul>
          </>
        )}
        {diff.expectedMissing.length > 0 && (
          <>
            <h3>Expected and missing</h3>
            <ul className="activity-list">
              {diff.expectedMissing.map((claim) => (
                <ActivityRow key={claim.bssid ?? claim.ssid} text={claim.ssid || claim.bssid || 'Claimed radio'} />
              ))}
            </ul>
          </>
        )}
        {diff.securityChanges.length > 0 && (
          <>
            <h3>Weaker security</h3>
            <ul className="activity-list">
              {diff.securityChanges.map((change) => (
                <ActivityRow
                  key={`security-${change.beacon.bssid}`}
                  text={securityChangeText(change)}
                  critical
                  details={<RowDisposition beacon={change.beacon} points={points} dispositions={dispositions} onDisposition={onDisposition} />}
                />
              ))}
            </ul>
          </>
        )}
        {diff.heardAndExpected.length > 0 && (
          <>
            <button type="button" className="view-more" onClick={() => setShowExpected((current) => !current)}>
              {diff.heardAndExpected.length} claimed radio{diff.heardAndExpected.length === 1 ? '' : 's'} heard
            </button>
            {showExpected && (
              <ul className="activity-list">
                {diff.heardAndExpected.map((beacon) => (
                  <ActivityRow key={beacon.bssid} text={`${beacon.ssid || beacon.bssid} (${beacon.security})`} />
                ))}
              </ul>
            )}
          </>
        )}
      </section>
      <ActivityLog
        site={site}
        focusId={focusId}
        dispositions={dispositions}
        onDisposition={onDisposition}
      />
      <details className="site-history">
        <summary>History</summary>
        {walks.length <= 1 ? <p className="empty">No earlier walks.</p> : (
          <ul className="diff-list">
            {walks.slice(1).map((walk) => (
              <li key={`${walk.startedAt}:${walk.walkedAt}`}>{new Date(walk.walkedAt).toLocaleString()} · {walk.heard.length} Wi-Fi · {walk.heardDevices?.length ?? 0} Bluetooth</li>
            ))}
          </ul>
        )}
        {(site.radios ?? []).some((radio) => radio.area) && (
          <>
            <p className="owned-help">Transmit power is unknown. The radius is the spread of the walks.</p>
            <ul className="diff-list">
              {(site.radios ?? []).flatMap((radio) => radio.area ? [(
                <li key={radio.bssid}>
                  {radio.ssid.trim() || radio.bssid}: approximate area, radius {formatSpan(radio.area.radiusM, system)}.
                </li>
              )] : [])}
            </ul>
          </>
        )}
      </details>
      <h3>Claims</h3>
      <p className="owned-help">Claiming a BSSID arms evil-twin, channel, and fingerprint checks for that radio. The fingerprint is the security label, capability text, and vendor OUIs heard when you claim it.</p>
      {heard.length === 0 && <p className="empty">Walk this site to hear beacons, then claim the ones you are responsible for.</p>}
      {groups.map((group) => {
        const baseline = baselineFor(claims, group.ssid) ?? strongestSecurity(group.beacons.map((beacon) => beacon.security))
        const nameClaimed = claims.some((claim) => !claim.bssid && ssidKey(claim.ssid) === ssidKey(group.ssid))
        return (
          <div key={group.ssid || group.beacons[0].bssid} className="claim-group">
            <div className="actions">
              <strong>{group.ssid || 'Hidden network'}</strong>
              <label>
                Baseline
                <select aria-label={`Baseline for ${group.ssid || 'hidden network'}`} value={baseline} disabled={readOnly} onChange={(event) => setBaseline(group.ssid, event.target.value as SiteClaim['baseline'])}>
                  {SECURITY_LABELS.map((label) => <option key={label} value={label}>{label}</option>)}
                </select>
              </label>
              {group.ssid && (
                <label data-search-id={claimSearchId(site.id, null, group.ssid)}>
                  <input type="checkbox" checked={nameClaimed} disabled={readOnly} onChange={() => toggleName(group.ssid, baseline)} />
                  Expect this name
                </label>
              )}
              {(nameClaimed || group.beacons.some((beacon) => claimedBssid(beacon.bssid))) && (
                <label>
                  Closure
                  <select
                    aria-label={`Closure for ${group.ssid || 'hidden network'}`}
                    value={claims.find((claim) => ssidKey(claim.ssid) === ssidKey(group.ssid))?.closureClass ?? ''}
                    disabled={readOnly}
                    onChange={(event) => setClosure(group.ssid, event.target.value as SiteClaim['closureClass'] | '')}
                  >
                    <option value="">Inferred</option>
                    <option value="vendor_update">Vendor update</option>
                    <option value="isolate">Isolate or replace</option>
                    <option value="mac_setting">This Mac&apos;s settings</option>
                  </select>
                </label>
              )}
            </div>
            {group.beacons.map((beacon) => (
              <label key={beacon.bssid} data-search-id={claimSearchId(site.id, beacon.bssid, beacon.ssid)}>
                <input type="checkbox" checked={claimedBssid(beacon.bssid)} disabled={readOnly} onChange={() => toggleBssid(beacon, baseline)} />
                {beacon.bssid} ({beacon.security})
              </label>
            ))}
          </div>
        )
      })}
      {error && <p className="warn">{error}</p>}
      {(heardAdvertisers.length > 0 || advertiserClaims.length > 0) && (
        <>
          <h3>Advertisers you own</h3>
          <p className="owned-help">A matching name from another advertiser is a copied name. It is not proof of the device. A rotating address is not compared as identity.</p>
          <ul className="diff-list">
            {heardAdvertisers.map((device) => (
              <li key={`${device.address}:${device.name}`}>
                <label>
                  <input type="checkbox" checked={advertiserClaimed(device)} disabled={readOnly} onChange={() => toggleAdvertiser(device)} />
                  {device.name} · {device.addressType === 'random' ? 'rotating address' : device.addressType === 'public' ? 'public address' : 'address'} {device.address}
                </label>
              </li>
            ))}
            {advertiserClaims.filter((claim) => !heardAdvertisers.some((device) => device.address === claim.address && device.name?.trim().toLowerCase() === claim.name.trim().toLowerCase())).map((claim) => (
              <li key={`saved:${claim.address ?? ''}:${claim.name}`}>
                <label>
                  <input
                    type="checkbox"
                    checked
                    disabled={readOnly}
                    onChange={() => setAdvertiserClaims((current) => current.filter((item) => item !== claim))}
                  />
                  {claim.name}{claim.address ? ` · ${claim.random ? 'rotating address' : 'address'} ${claim.address}` : ''}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {!readOnly && (heard.length > 0 || heardAdvertisers.length > 0 || advertiserClaims.length > 0) && <button type="button" onClick={() => void saveClaims()} disabled={busy}>{busy ? 'Saving…' : 'Save claims'}</button>}
    </div>
  )
}

function RowDisposition({
  beacon,
  points,
  dispositions,
  onDisposition,
}: {
  beacon: HeardBeacon
  points: Map<string, AccessPoint>
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
}) {
  const id = points.get(beacon.bssid)?.id ?? beacon.bssid
  const disposition = dispositions.find((item) => item.kind === 'ap' && item.id === id) ?? null
  return <DispositionControl compact kind="ap" id={id} disposition={disposition} onSave={onDisposition} />
}

function ActivityLog({
  site,
  focusId,
  dispositions,
  onDisposition,
}: {
  site: SiteRecord
  focusId: string | null
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
}) {
  const [filter, setFilter] = useState<'critical' | 'review' | 'all'>(() => readSitesPref().filter)
  const [openRadio, setOpenRadio] = useState<string | null>(null)
  const [openEvent, setOpenEvent] = useState<string | null>(null)
  const events = site.events ?? []
  useEffect(() => {
    writeSitesFilter(filter)
  }, [filter])
  useEffect(() => {
    if (!focusId) return
    const match = events.find((event) => eventSearchId(site.id, event.kind, event.bssid, event.episode) === focusId)
    if (!match) return
    setFilter(match.severity === 'critical' ? 'critical' : match.severity === 'review' ? 'review' : 'all')
    setOpenRadio(match.bssid)
    setOpenEvent(eventKey(match))
  }, [focusId, site.id, events])
  const shown = [...events].reverse().filter((event) => filter === 'all' || event.severity === filter)
  const groups: { bssid: string; events: SiteEvent[] }[] = []
  for (const event of shown) {
    const group = groups.find((item) => item.bssid === event.bssid)
    if (group) group.events.push(event)
    else groups.push({ bssid: event.bssid, events: [event] })
  }
  return (
    <section className="review-section">
      <h3>Activity</h3>
      <div className="activity-filters">
        {(['critical', 'review', 'all'] as const).map((value) => (
          <button
            key={value}
            type="button"
            className={filter === value ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {value === 'all' ? 'All' : value === 'critical' ? 'Critical' : 'Review'}
          </button>
        ))}
      </div>
      {events.length === 0 && <p className="empty">None yet. A walk inside this site records arrivals, departures, and critical findings.</p>}
      {events.length > 0 && groups.length === 0 && (
        <p className="empty">{filter === 'critical' ? 'No critical events.' : filter === 'review' ? 'No review events.' : 'No events.'}</p>
      )}
      {groups.length > 0 && (
        <ul className="activity-list">
          {groups.map((group) => {
            const [latest, ...earlier] = group.events
            const radio = (site.radios ?? []).find((item) => item.bssid === group.bssid)
            const name = latest.ssid.trim() || radio?.ssid.trim() || group.bssid
            const sentence = activitySentence(name, latest.detail)
            const open = openRadio === group.bssid
            const headlineId = eventSearchId(site.id, latest.kind, latest.bssid, latest.episode)
            return (
              <li key={group.bssid} className={latest.severity === 'critical' ? 'activity-row critical' : 'activity-row'} data-search-id={headlineId}>
                <button
                  type="button"
                  className="activity-toggle"
                  aria-expanded={open}
                  title={shortWhen(latest.at).full}
                  onClick={() => setOpenRadio(open ? null : group.bssid)}
                >
                  <span className="activity-text"><strong>{sentence.name}</strong>{sentence.rest ? ` ${sentence.rest}` : ''}</span>
                  <span className="activity-chip">{latest.severity === 'critical' ? 'Critical' : 'Review'}</span>
                  <time dateTime={latest.at}>{shortWhen(latest.at).short}</time>
                </button>
                {open && (
                  <div className="activity-details">
                    <p>
                      {group.bssid}. First seen {new Date(radio?.firstSeen ?? latest.at).toLocaleString()}. Last seen {new Date(radio?.lastSeen ?? latest.at).toLocaleString()}.
                    </p>
                    <EventDisposition siteId={site.id} event={latest} dispositions={dispositions} onDisposition={onDisposition} />
                    {earlier.map((event) => {
                      const id = eventSearchId(site.id, event.kind, event.bssid, event.episode)
                      const key = eventKey(event)
                      const expanded = openEvent === key
                      const when = shortWhen(event.at)
                      return (
                        <div key={key} className="earlier-event" data-search-id={id}>
                          <button type="button" className="activity-toggle" title={when.full} aria-expanded={expanded} onClick={() => setOpenEvent(expanded ? null : key)}>
                            <span className="activity-text">{event.detail}</span>
                            <span className="activity-chip">{event.severity === 'critical' ? 'Critical' : 'Review'}</span>
                            <time dateTime={event.at}>{when.short}</time>
                          </button>
                          {expanded && <EventDisposition siteId={site.id} event={event} dispositions={dispositions} onDisposition={onDisposition} />}
                        </div>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function eventKey(event: SiteEvent): string {
  return `${event.kind}:${event.bssid}:${event.episode}`
}

function activitySentence(name: string, detail: string): { name: string; rest: string } {
  const sentence = detail.trim()
  const prefix = name.trim()
  if (prefix && sentence.toLowerCase().startsWith(prefix.toLowerCase())) {
    return { name: prefix, rest: sentence.slice(prefix.length).trim() }
  }
  return { name: prefix, rest: sentence }
}

function EventDisposition({
  siteId,
  event,
  dispositions,
  onDisposition,
}: {
  siteId: string
  event: SiteEvent
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
}) {
  const id = siteEventId(siteId, event)
  return (
    <DispositionControl
      compact
      kind="site_event"
      id={id}
      disposition={dispositions.find((item) => item.kind === 'site_event' && item.id === id) ?? null}
      onSave={onDisposition}
    />
  )
}

function OccupantNotes({ siteId, skip }: { siteId: string; skip: boolean }) {
  const [rows, setRows] = useState<{ detail: string; observedAt: string }[]>([])
  useEffect(() => {
    if (skip) return
    let stop = false
    void api.occupantAlerts(siteId).then((alerts) => {
      if (!stop) setRows(alerts.map((alert) => ({ detail: alert.detail, observedAt: alert.observedAt })))
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'Occupant alerts could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [siteId, skip])
  if (rows.length === 0) return null
  return (
    <section className="review-section">
      <h3>Occupant alerts</h3>
      <ul className="diff-list">
        {rows.slice(0, 8).map((row) => <li key={`${row.observedAt}:${row.detail}`}>{row.detail}</li>)}
      </ul>
    </section>
  )
}

function groupHeard(heard: HeardBeacon[]): { ssid: string; beacons: HeardBeacon[] }[] {
  const groups = new Map<string, HeardBeacon[]>()
  for (const beacon of heard) {
    const key = ssidKey(beacon.ssid)
    const list = groups.get(key) ?? []
    list.push(beacon)
    groups.set(key, list)
  }
  return [...groups.entries()].map(([ssid, beacons]) => ({ ssid: beacons[0]?.ssid || ssid, beacons }))
}
