import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorText, logError } from '../../shared/outputLog'
import { useLoggedError } from '../OutputLog'
import { accessPointByBssid } from '../../shared/accessPoints'
import { siteEventId, type Disposition, type DispositionKind, type DispositionStatus } from '../../shared/disposition'
import { claimSearchId, eventSearchId, parseSiteSearchId, siteSearchId } from '../../shared/search'
import { currentBusinesses } from '../../shared/nearbyBusiness'
import {
  SECURITY_LABELS,
  DEFAULT_SITE_RADIUS_M,
  asSiteDraft,
  baselineFor,
  boundaryLabel,
  groupByNetworkName,
  parseSiteFloor,
  securityChangeText,
  siteAddressLabel,
  siteDiff,
  ssidKey,
  strongestSecurity,
  type NetworkNameGroup,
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
import { useUnitSystem } from '../unitSystem'
import { formatSpan } from '../../shared/units'
import { CameraPanel } from './CameraPanel'
import { emptySiteAddressInput, siteAddressFromInput, siteAddressGap, SiteAddressFields, SitePlaceCorrection } from './SiteAddressFields'
import { api, placeCorrection } from '../api'
import { track } from '../analytics'
import { isDemoMode } from '../demo'
import { demoSite } from '../demoData'
import { DispositionControl } from '../DispositionControl'
import { sessionToken } from '../session'
import { Wardrive } from '../native/drive'
import { useScrollToSearch } from '../searchFocus'
import type { SecurityLabel } from '../../shared/types'
import { WindowedList } from '../WindowedList'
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
  const [boundary, setBoundary] = useState<SiteBoundary | null>(null)
  const [creating, setCreating] = useState(false)
  const [correction, setCorrection] = useState<{ postal?: string; region?: string } | null>(null)
  const correctionRef = useRef(correction)
  const checkedPin = useRef<{ lat: number; lon: number } | null>(null)
  correctionRef.current = correction
  const [pinSession, setPinSession] = useState(0)
  const signedIn = Boolean(sessionToken())
  const { pin, setPin, locating, error: locationError, retry } = useFreshSitePin(creating && !demo && signedIn, pinSession)
  const site = sites.find((item) => item.id === selected) ?? null
  const enteredAddress = siteAddressFromInput(address)
  const addressGap = siteAddressGap(address)
  const addressTouched = address.kind !== '' || address.city.trim() !== '' || address.region.trim() !== '' || address.postal.trim() !== ''
  const showAddressGap = creating && addressTouched && addressGap != null
  const points = useMemo(() => new Map(accessPointByBssid(accessPoints)), [accessPoints])

  useEffect(() => {
    const previous = checkedPin.current
    checkedPin.current = pin
    if (!correctionRef.current || !previous) return
    if (pin && previous.lat === pin.lat && previous.lon === pin.lon) return
    setCorrection(null)
    setError('')
  }, [pin])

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
    setCorrection(null)
    try {
      const nextBoundary = boundary?.kind === 'walk'
        ? boundary
        : pin
          ? { kind: 'radius' as const, lat: pin.lat, lon: pin.lon, radiusM: DEFAULT_SITE_RADIUS_M }
          : null
      const level = parseSiteFloor(floorText)
      const draft = asSiteDraft({ name, boundary: nextBoundary, claims: [], floor: level, address: enteredAddress }, { requireFloor: true, requireAddress: true })
      if (!draft) throw new Error('Name the site, choose a floor from 1 to 200, enter the city, state, and ZIP, and place the pin or use this drive')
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
      setCorrection(placeCorrection(reason))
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
      {creating && correction && (
        <SitePlaceCorrection
          postal={correction.postal}
          region={correction.region}
          onPostal={(postal) => setAddress((current) => ({ ...current, postal }))}
          onRegion={(region) => setAddress((current) => ({ ...current, region }))}
        />
      )}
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
            <SiteAddressFields value={address} onChange={setAddress} />
            <button type="button" onClick={() => void useDrive()}>Use this drive</button>
            {showAddressGap && <p className="warn site-form-gap" id="site-save-gap">{addressGap}</p>}
            <button type="button" onClick={() => void createSite()} aria-describedby={showAddressGap ? 'site-save-gap' : undefined} disabled={busy || parseSiteFloor(floorText) == null || enteredAddress == null || (boundary?.kind !== 'walk' && pin == null)}>{busy ? 'Saving…' : 'Save site'}</button>
            <button type="button" onClick={() => { setCreating(false); setBoundary(null); setAddress(emptySiteAddressInput()); setCorrection(null) }}>Cancel</button>
            {boundary?.kind === 'walk' && <p className="owned-help">{boundaryLabel(boundary, system)} selected.</p>}
            {boundary?.kind !== 'walk' && (
              <SitePinEditor
                pin={pin}
                radiusM={DEFAULT_SITE_RADIUS_M}
                onPin={setPin}
                locating={locating}
                failed={Boolean(locationError)}
                onRetry={retry}
              />
            )}
          </div>
        ) : (
          <button type="button" onClick={() => { setBoundary(null); setAddress(emptySiteAddressInput()); setError(''); setCorrection(null); setPinSession((session) => session + 1); setCreating(true) }}>New site</button>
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
      <p className="owned-help">Public names from the city, state, and ZIP, and from a stored street when the site already has one. The apartment number is left out. Names near the pin are included. A match to a radio is an assumption, not a claim.</p>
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
  const diff = useMemo(() => siteDiff(site), [site])
  const [radioQuery, setRadioQuery] = useState('')
  const [securities, setSecurities] = useState<Set<SecurityLabel>>(() => new Set(SECURITY_LABELS))
  const [openRadios, setOpenRadios] = useState<Set<string>>(() => new Set())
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
    setRadioQuery('')
    setSecurities(new Set(SECURITY_LABELS))
    setOpenRadios(new Set())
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
  const filteredHeard = useMemo(
    () => filterBeacons(heard, radioQuery, securities),
    [heard, radioQuery, securities],
  )
  const claimGroups = useMemo(
    () => groupByNetworkName(filteredHeard, (beacon) => beacon.security),
    [filteredHeard],
  )
  const notListedGroups = useMemo(
    () => groupByNetworkName(filterBeacons(diff.heardNotListed, radioQuery, securities), (beacon) => beacon.security),
    [diff.heardNotListed, radioQuery, securities],
  )
  const missingGroups = useMemo(
    () => groupByNetworkName(
      diff.expectedMissing.filter((claim) => securities.has(claim.baseline) && radioNeedle(radioQuery, claim.ssid, claim.bssid)),
      (claim) => claim.baseline,
    ),
    [diff.expectedMissing, radioQuery, securities],
  )
  const weaker = useMemo(
    () => diff.securityChanges.filter((change) => securities.has(change.beacon.security) && radioNeedle(radioQuery, change.beacon.ssid, change.beacon.bssid)),
    [diff.securityChanges, radioQuery, securities],
  )
  const heardCounts = useMemo(() => securityCounts(heard), [heard])
  function toggleSecurity(label: SecurityLabel) {
    setSecurities((current) => {
      const next = new Set(current)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }
  function toggleOpen(key: string) {
    setOpenRadios((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }
  useEffect(() => {
    if (!focusId) return
    const match = claimGroups.find((group) => group.items.some((beacon) => (
      claimSearchId(site.id, beacon.bssid, beacon.ssid) === focusId
      || (ssidKey(group.ssid) !== '' && claimSearchId(site.id, null, group.ssid) === focusId)
    )))
    if (!match) return
    const key = `claim:${networkKey(match)}`
    setOpenRadios((current) => current.has(key) ? current : new Set(current).add(key))
  }, [focusId, claimGroups, site.id])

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

  function setBaseline(ssid: string, baseline: SiteClaim['baseline'], bssid?: string | null) {
    const key = ssidKey(ssid)
    setClaims((current) => current.map((claim) => {
      if (key) return ssidKey(claim.ssid) === key ? { ...claim, baseline } : claim
      return claim.bssid === bssid ? { ...claim, baseline } : claim
    }))
  }

  function setClosure(ssid: string, closureClass: SiteClaim['closureClass'] | '', bssid?: string | null) {
    const key = ssidKey(ssid)
    setClaims((current) => current.map((claim) => {
      if (key ? ssidKey(claim.ssid) !== key : claim.bssid !== bssid) return claim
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
        <ul className="summary-counts">
          <li>{heard.length} heard</li>
          <li>{diff.heardNotListed.length} not on the list</li>
          <li>{diff.securityChanges.length} weaker</li>
        </ul>
        <RadioFilter
          query={radioQuery}
          securities={securities}
          counts={heardCounts}
          onQuery={setRadioQuery}
          onToggle={toggleSecurity}
          onAll={() => setSecurities(new Set(SECURITY_LABELS))}
        />
        {diff.heardNotListed.length === 0 && diff.expectedMissing.length === 0 && diff.securityChanges.length === 0 && (
          <p className="empty">{site.lastWalk ? 'No differences on the last walk.' : 'No walk yet.'}</p>
        )}
        {diff.heardNotListed.length > 0 && (
          <>
            <h3>Heard and not on the list</h3>
            {notListedGroups.length === 0 ? <p className="empty">No radios match this filter.</p> : (
              <WindowedList
                items={notListedGroups}
                estimateSize={44}
                getKey={(group) => networkKey(group)}
                focusId={focusId}
                matchesFocus={(group, id) => group.items.some((beacon) => claimSearchId(site.id, beacon.bssid, beacon.ssid) === id)}
                renderItem={(group) => (
                  <BeaconGroup
                    group={group}
                    open={openRadios.has(`heard:${networkKey(group)}`)}
                    onToggle={() => toggleOpen(`heard:${networkKey(group)}`)}
                    body={group.items.map((beacon) => (
                      <ActivityRow
                        key={beacon.bssid}
                        text={beacon.bssid}
                        chip={beacon.security}
                        details={<RowDisposition beacon={beacon} points={points} dispositions={dispositions} onDisposition={onDisposition} />}
                      />
                    ))}
                  />
                )}
              />
            )}
          </>
        )}
        {diff.expectedMissing.length > 0 && (
          <>
            <h3>Expected and missing</h3>
            {missingGroups.length === 0 ? <p className="empty">No radios match this filter.</p> : (
              <WindowedList
                items={missingGroups}
                estimateSize={44}
                getKey={(group) => networkKey(group)}
                renderItem={(group) => (
                  <BeaconGroup
                    group={group}
                    chip={strongestSecurity(group.items.map((claim) => claim.baseline))}
                    open={openRadios.has(`missing:${networkKey(group)}`)}
                    onToggle={() => toggleOpen(`missing:${networkKey(group)}`)}
                    body={group.items.map((claim) => (
                      <ActivityRow key={claim.bssid ?? claim.ssid} text={claim.bssid || claim.ssid || 'Claimed radio'} chip={claim.baseline} />
                    ))}
                  />
                )}
              />
            )}
          </>
        )}
        {diff.securityChanges.length > 0 && (
          <>
            <h3>Weaker security</h3>
            {weaker.length === 0 ? <p className="empty">No radios match this filter.</p> : (
              <WindowedList
                items={weaker}
                estimateSize={44}
                getKey={(change) => change.beacon.bssid}
                renderItem={(change) => (
                  <ActivityRow
                    text={securityChangeText(change)}
                    chip={change.beacon.security}
                    critical
                    details={<RowDisposition beacon={change.beacon} points={points} dispositions={dispositions} onDisposition={onDisposition} />}
                  />
                )}
              />
            )}
          </>
        )}
        {diff.heardAndExpected.length > 0 && (
          <>
            <button type="button" className="view-more" onClick={() => setShowExpected((current) => !current)}>
              {diff.heardAndExpected.length} claimed radio{diff.heardAndExpected.length === 1 ? '' : 's'} heard
            </button>
            {showExpected && (
              <WindowedList
                items={diff.heardAndExpected}
                estimateSize={44}
                getKey={(beacon) => beacon.bssid}
                renderItem={(beacon) => (
                  <ActivityRow text={`${beacon.ssid || beacon.bssid} (${beacon.security})`} chip={beacon.security} />
                )}
              />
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
      {heard.length > 0 && (
        <RadioFilter
          query={radioQuery}
          securities={securities}
          counts={heardCounts}
          onQuery={setRadioQuery}
          onToggle={toggleSecurity}
          onAll={() => setSecurities(new Set(SECURITY_LABELS))}
        />
      )}
      {heard.length > 0 && claimGroups.length === 0 && <p className="empty">No radios match this filter.</p>}
      {claimGroups.length > 0 && (
        <WindowedList
          items={claimGroups}
          estimateSize={72}
          getKey={(group) => networkKey(group)}
          focusId={focusId}
          matchesFocus={(group, id) => group.items.some((beacon) => claimSearchId(site.id, beacon.bssid, beacon.ssid) === id) || (ssidKey(group.ssid) !== '' && claimSearchId(site.id, null, group.ssid) === id)}
          renderItem={(group) => {
            const address = group.items.length === 1 ? group.items[0]?.bssid : null
            const baseline = baselineFor(claims, group.ssid) ?? strongestSecurity(group.items.map((beacon) => beacon.security))
            const nameClaimed = ssidKey(group.ssid) !== '' && claims.some((claim) => !claim.bssid && ssidKey(claim.ssid) === ssidKey(group.ssid))
            const key = networkKey(group)
            const open = openRadios.has(`claim:${key}`)
            return (
              <div className="claim-group">
                <div className="actions">
                  <button type="button" className="activity-toggle" aria-expanded={open} onClick={() => toggleOpen(`claim:${key}`)}>
                    <strong>{group.ssid || group.items[0]?.bssid || 'Hidden network'}</strong>
                    <span className="group-count">{group.items.length}</span>
                    <span className="activity-chip">{strongestSecurity(group.items.map((beacon) => beacon.security))}</span>
                  </button>
                  <label>
                    Baseline
                    <select aria-label={`Baseline for ${group.ssid || 'hidden network'}`} value={baseline} disabled={readOnly} onChange={(event) => setBaseline(group.ssid, event.target.value as SiteClaim['baseline'], address)}>
                      {SECURITY_LABELS.map((label) => <option key={label} value={label}>{label}</option>)}
                    </select>
                  </label>
                  {group.ssid && (
                    <label data-search-id={claimSearchId(site.id, null, group.ssid)}>
                      <input type="checkbox" checked={nameClaimed} disabled={readOnly} onChange={() => toggleName(group.ssid, baseline)} />
                      Expect this name
                    </label>
                  )}
                  {(nameClaimed || group.items.some((beacon) => claimedBssid(beacon.bssid))) && (
                    <label>
                      Closure
                      <select
                        aria-label={`Closure for ${group.ssid || 'hidden network'}`}
                        value={claims.find((claim) => ssidKey(group.ssid) ? ssidKey(claim.ssid) === ssidKey(group.ssid) : claim.bssid === address)?.closureClass ?? ''}
                        disabled={readOnly}
                        onChange={(event) => setClosure(group.ssid, event.target.value as SiteClaim['closureClass'] | '', address)}
                      >
                        <option value="">Inferred</option>
                        <option value="vendor_update">Vendor update</option>
                        <option value="isolate">Isolate or replace</option>
                        <option value="mac_setting">This Mac&apos;s settings</option>
                      </select>
                    </label>
                  )}
                </div>
                {open && group.items.map((beacon) => (
                  <label key={beacon.bssid} data-search-id={claimSearchId(site.id, beacon.bssid, beacon.ssid)}>
                    <input type="checkbox" checked={claimedBssid(beacon.bssid)} disabled={readOnly} onChange={() => toggleBssid(beacon, baseline)} />
                    {beacon.bssid} ({beacon.security})
                  </label>
                ))}
              </div>
            )
          }}
        />
      )}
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
  const groups = useMemo(() => {
    const order: string[] = []
    const byBssid = new Map<string, SiteEvent[]>()
    for (const event of [...events].reverse()) {
      if (filter !== 'all' && event.severity !== filter) continue
      const list = byBssid.get(event.bssid)
      if (list) list.push(event)
      else {
        byBssid.set(event.bssid, [event])
        order.push(event.bssid)
      }
    }
    return order.map((bssid) => ({ bssid, events: byBssid.get(bssid) ?? [] }))
  }, [events, filter])
  const radioByBssid = useMemo(() => new Map((site.radios ?? []).map((radio) => [radio.bssid, radio])), [site.radios])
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
        <WindowedList
          items={groups}
          estimateSize={44}
          getKey={(group) => group.bssid}
          focusId={focusId}
          matchesFocus={(group, id) => group.events.some((event) => eventSearchId(site.id, event.kind, event.bssid, event.episode) === id)}
          renderItem={(group) => {
            const [latest, ...earlier] = group.events
            if (!latest) return null
            const radio = radioByBssid.get(group.bssid)
            const name = latest.ssid.trim() || radio?.ssid.trim() || group.bssid
            const sentence = activitySentence(name, latest.detail)
            const open = openRadio === group.bssid
            const headlineId = eventSearchId(site.id, latest.kind, latest.bssid, latest.episode)
            return (
              <div className={latest.severity === 'critical' ? 'activity-row critical' : 'activity-row'} data-search-id={headlineId}>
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
              </div>
            )
          }}
        />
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

function networkKey(group: { ssid: string; items: { bssid?: string | null }[] }): string {
  return ssidKey(group.ssid) || (group.items[0]?.bssid ?? 'hidden')
}

function radioNeedle(query: string, ssid: string, bssid: string | null | undefined): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return ssid.toLowerCase().includes(needle) || (bssid ?? '').toLowerCase().includes(needle)
}

function filterBeacons(beacons: HeardBeacon[], query: string, securities: Set<SecurityLabel>): HeardBeacon[] {
  return beacons.filter((beacon) => securities.has(beacon.security) && radioNeedle(query, beacon.ssid, beacon.bssid))
}

function securityCounts(beacons: HeardBeacon[]): Map<SecurityLabel, number> {
  const counts = new Map<SecurityLabel, number>()
  for (const beacon of beacons) counts.set(beacon.security, (counts.get(beacon.security) ?? 0) + 1)
  return counts
}

function RadioFilter({
  query,
  securities,
  counts,
  onQuery,
  onToggle,
  onAll,
}: {
  query: string
  securities: Set<SecurityLabel>
  counts: Map<SecurityLabel, number>
  onQuery: (value: string) => void
  onToggle: (label: SecurityLabel) => void
  onAll: () => void
}) {
  const all = securities.size === SECURITY_LABELS.length
  return (
    <div className="datasource-bar">
      <input
        type="search"
        value={query}
        placeholder="Filter by name or address"
        aria-label="Filter radios"
        onChange={(event) => onQuery(event.target.value)}
      />
      <button type="button" className={all ? 'active' : ''} aria-pressed={all} onClick={onAll}>All</button>
      {SECURITY_LABELS.map((label) => (
        <button
          key={label}
          type="button"
          className={securities.has(label) ? 'filter-chip active' : 'filter-chip'}
          aria-pressed={securities.has(label)}
          onClick={() => onToggle(label)}
        >
          {label}
          <span>{counts.get(label) ?? 0}</span>
        </button>
      ))}
    </div>
  )
}

function BeaconGroup({
  group,
  chip,
  open,
  onToggle,
  body,
}: {
  group: NetworkNameGroup<{ ssid: string; bssid?: string | null; security?: SecurityLabel }>
  chip?: SecurityLabel
  open: boolean
  onToggle: () => void
  body: ReactNode
}) {
  const label = group.ssid || group.items[0]?.bssid || 'Hidden network'
  const shown = chip ?? ('security' in (group.items[0] ?? {}) ? strongestSecurity(group.items.flatMap((item) => item.security ? [item.security] : [])) : 'open')
  return (
    <div className="activity-row">
      <button type="button" className="activity-toggle" aria-expanded={open} onClick={onToggle}>
        <span className="activity-text">{label}</span>
        <span className="group-count">{group.items.length}</span>
        <span className="activity-chip">{shown}</span>
      </button>
      {open && <div className="activity-details">{body}</div>}
    </div>
  )
}
