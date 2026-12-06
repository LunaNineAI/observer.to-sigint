import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorText, logError, logOutput } from '../shared/outputLog'
import { groupAccessPoints } from '../shared/accessPoints'
import { catalogAccessPointId, heardPresence, newlyHeard, presenceKey } from '../shared/presence'
import { currentBusinesses } from '../shared/nearbyBusiness'
import { arrivalNotice, asSiteDraft, boundaryCenter, DEFAULT_SITE_RADIUS_M, pointInSite, siteClaimingBssid, siteRadiusFromBuilding, type SiteRecord, type SiteWalk } from '../shared/sites'
import { formatSpan, formatSpeed } from '../shared/units'
import { ringContains, type BuildingFootprint } from '../shared/building'
import type { Disposition, DispositionKind, DispositionStatus } from '../shared/disposition'
import { useLabels } from './labels'
import { api } from './api'
import { identifyAccount, observerClient, page, track } from './analytics'
import { AccountBar, UpgradeBanner, alertLabel, paidAccount, useAccount } from './AccountBar'
import { BrandMark } from './BrandMark'
import { ThemeSelect } from './ThemeSelect'
import { isDemoMode, isEmbedMode, leaveDemo } from './demo'
import { demoSite } from './demoData'
import { sessionToken } from './session'
import { useSessionPresence } from './sessionPresence'
import { flushLocalCatalog, loadView, type LocalView, type RefreshMode } from './localCatalog'
import { groupSearchHits, searchNeedle, type SearchHit, type SearchTab } from '../shared/search'
import { SearchBar } from './SearchBar'
import { catalogSearchHits, loadAccountHits, loadMacHits } from './searchIndex'
import { subscribeSearchMemory } from './searchMemory'
import { onDevice, onMacApp, promptLocation, Wardrive } from './native/drive'
import type { EnrichmentQueueStatus, MapState, OpenRow, RangeSnapshot } from './types'
import { OutputLog, useWideLayout } from './OutputLog'
import { DriveMap } from './views/DriveMap'
import { MotionAlarm } from './MotionAlarm'
import { FieldView } from './views/FieldView'
import { LogView } from './views/LogView'
import { OpenList } from './views/OpenList'
import { SitesView } from './views/SitesView'
import { ChangesView } from './views/ChangesView'
import { RecordView } from './views/RecordView'
import { ProbesView } from './views/ProbesView'
import { ProbeWatch } from './ProbeWatch'
import { SiteLaunch } from './views/SiteLaunch'
import { isViewerOnly, storedWorkspaceId } from './workspace'
import { UnitSystemProvider, useUnitChoice } from './unitSystem'
import { readHeadless, writeHeadless } from './viewPrefs'
import { HostScan } from './views/HostScan'
import { MacSecurity } from './views/MacSecurity'
import { AnchorPrompt } from './AnchorPrompt'
import { unsetAnchor, type StoredAnchor } from '../shared/anchor'
import { writeMapCamera } from './viewPrefs'
import type { SubnetCatalog } from '../shared/ownedNetwork'

type Tab = SearchTab | 'record' | 'probes'

const TABS: { id: SearchTab; label: string }[] = [
  { id: 'range', label: 'In range' },
  { id: 'map', label: 'Map' },
  { id: 'open', label: 'Open' },
  { id: 'log', label: 'Log' },
  { id: 'sites', label: 'Sites' },
  { id: 'changes', label: 'Changes' },
]

const WEB_SEARCH_TABS: SearchTab[] = TABS.map((item) => item.id)
const MAC_SEARCH_TABS: SearchTab[] = [...WEB_SEARCH_TABS, 'mac']

const NO_HEARD: RangeSnapshot['heard'] = []
const NO_DEVICES: RangeSnapshot['heardDevices'] = []
const NO_HISTORY: RangeSnapshot['history'] = []

interface SiteArrival {
  key: string
  kind: 'evil_twin' | 'new'
  label: string
  site: string
}

function deviceLabel(): string {
  if (typeof window !== 'undefined' && window.wifiMapping) return 'Mac'
  return 'device'
}

function waitingText(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  return `${count} ${noun} on this ${deviceLabel()} still waiting to sync.`
}

function syncedText(count: number): string {
  return `Synced ${count} scan${count === 1 ? '' : 's'}.`
}

function syncingNote(text: string): boolean {
  return text.startsWith('Syncing.')
}

function driveError(reason: unknown): string {
  const raw = reason instanceof Error ? reason.message : 'The drive could not start'
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '')
}

const NO_HITS: SearchHit[] = []
const RECONCILE_MS = 30_000

function refreshRank(mode: RefreshMode): number {
  if (mode === 'sync') return 3
  if (mode === 'pull') return 2
  return 1
}

function strongerMode(current: RefreshMode | null, next: RefreshMode): RefreshMode {
  if (!current || refreshRank(next) >= refreshRank(current)) return next
  return current
}

export function App() {
  useSessionPresence()
  const embed = isEmbedMode()
  const [tab, setTab] = useState<Tab>(embed ? 'map' : 'range')
  const [range, setRange] = useState<RangeSnapshot | null>(null)
  const [map, setMap] = useState<MapState | null>(null)
  const [openRows, setOpenRows] = useState<OpenRow[]>([])
  const [count, setCount] = useState(0)
  const [waiting, setWaiting] = useState(0)
  const [syncedCount, setSyncedCount] = useState(0)
  const [running, setRunning] = useState(false)
  const [note, setNoteState] = useState('')
  const wide = useWideLayout()
  function setNote(message: string) {
    setNoteState(message)
    if (!message || syncingNote(message) || message.includes('still waiting')) return
    logOutput(message)
  }
  const [enrichmentStatus, setEnrichmentStatus] = useState<EnrichmentQueueStatus | null>(null)
  const [focus, setFocus] = useState<{ lat: number; lon: number; label: string } | null>(null)
  const [logQuery, setLogQuery] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchFocus, setSearchFocus] = useState<SearchHit | null>(null)
  const [remoteHits, setRemoteHits] = useState<SearchHit[]>([])
  const remoteTicket = useRef(0)
  const remoteLoaded = useRef(false)
  const searchQueryRef = useRef(searchQuery)
  searchQueryRef.current = searchQuery
  const [dispositions, setDispositions] = useState<Disposition[]>([])
  const [arrivals, setArrivals] = useState<SiteArrival[]>([])
  const [sites, setSites] = useState<SiteRecord[]>([])
  const [building, setBuilding] = useState<BuildingFootprint | null>(null)
  const tightenedSite = useRef<string | null>(null)
  const [preferredSiteId, setPreferredSiteId] = useState<string | null>(null)
  const [sessionSite, setSessionSite] = useState<SiteRecord | null>(null)
  const sessionSiteRef = useRef<SiteRecord | null>(null)
  const [sitesReady, setSitesReady] = useState(false)
  const [walksBySite, setWalksBySite] = useState<Map<string, SiteWalk[]>>(new Map())
  const knownPresence = useRef<Set<string> | null>(null)
  const macApp = onMacApp()
  const tabs: { id: Tab; label: string }[] = [
    ...TABS,
    { id: 'record', label: 'Record' },
    { id: 'probes', label: 'Probes' },
    ...(macApp ? [{ id: 'mac' as const, label: 'This Mac' }] : []),
  ]
  const { nameFor, nameForGroup, draftFor, rename } = useLabels()
  const account = useAccount()
  const [units, setUnits] = useUnitChoice(account)
  const [anchor, setAnchor] = useState<StoredAnchor | null>(null)
  const [anchorOpen, setAnchorOpen] = useState(false)
  const [anchorRequired, setAnchorRequired] = useState(false)
  const [keepSensing, setKeepSensing] = useState(false)
  const [headless, setHeadless] = useState(() => readHeadless())
  const headlessRef = useRef(headless)
  headlessRef.current = headless
  const runningRef = useRef(running)
  runningRef.current = running
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [probeListening, setProbeListening] = useState<string[]>([])
  const [probeCatalog, setProbeCatalog] = useState<SubnetCatalog | null>(null)
  const [probeCatalogAt, setProbeCatalogAt] = useState('')
  const [probeAlert, setProbeAlert] = useState('')
  const [probeOn, setProbeOn] = useState(false)
  useEffect(() => {
    page(`/app/${tab}`, tab)
  }, [tab])
  useEffect(() => {
    if (!account?.consent.accepted) return
    identifyAccount(account)
  }, [account])
  useEffect(() => {
    setProbeOn(account?.owned?.intrusion === true)
  }, [account])
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const billing = params.get('billing')
    if (billing !== 'success' && billing !== 'cancel') return
    track('billing_returned', { status: billing })
    params.delete('billing')
    const search = params.toString()
    window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`)
  }, [])
  useEffect(() => {
    if (!macApp) return
    void Wardrive.keepStatus().then((status) => setKeepSensing(status.keep)).catch((reason: unknown) => {
      logError(errorText(reason, 'Sensing preference could not be read.'))
    })
  }, [macApp])
  useEffect(() => {
    if (!account) return
    const params = new URLSearchParams(window.location.search)
    const invite = params.get('invite')
    if (!invite) return
    void api.acceptInvite(invite).then(() => {
      track('invite_accepted')
      params.delete('invite')
      const search = params.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`)
      window.location.reload()
    }).catch((reason: unknown) => {
      logError(errorText(reason, 'The invite could not be accepted'))
    })
  }, [account])
  const catalogHits = useMemo(() => {
    if (headless || !searchNeedle(searchQuery)) return NO_HITS
    return catalogSearchHits({
      heard: range?.heard ?? [],
      heardDevices: range?.heardDevices ?? [],
      accessPoints: map?.accessPoints ?? [],
      advertisers: map?.advertisers ?? [],
      networks: map?.networks ?? [],
      devices: map?.devices ?? [],
      cells: map?.cells ?? [],
      rooms: map?.rooms ?? [],
      movers: map?.movers ?? [],
      phone: map?.phone ?? range?.phone ?? null,
      openRows,
      history: range?.history ?? [],
      nameFor,
      nameForGroup,
      system: units,
    })
  }, [headless, searchQuery, range, map, openRows, nameFor, nameForGroup, units])
  const groups = useMemo(
    () => groupSearchHits([...catalogHits, ...remoteHits], searchQuery, macApp ? MAC_SEARCH_TABS : WEB_SEARCH_TABS),
    [catalogHits, remoteHits, searchQuery, macApp],
  )
  const focusId = searchFocus?.tab === tab ? searchFocus.id : null
  const demo = isDemoMode()
  const viewerOnly = account ? isViewerOnly(account.workspaces) : false
  const gateOpen = onDevice() && !demo && !embed && Boolean(account) && !viewerOnly && sessionSite == null
  useEffect(() => {
    if (!onDevice() || demo || embed) return
    if (sessionToken() && !account) return
    if (account && !viewerOnly) return
    void Wardrive.armSite({ viewer: true }).catch((reason: unknown) => {
      logError(errorText(reason, 'The site could not be armed.'))
    })
  }, [account, demo, embed, viewerOnly])
  useEffect(() => {
    if (!gateOpen) return
    let cancel = false
    void (async () => {
      await Wardrive.disarmSite().catch(() => undefined)
      if (!cancel) setRunning(false)
    })()
    return () => {
      cancel = true
    }
  }, [gateOpen])
  const anchorAsked = useRef(false)
  useEffect(() => {
    if (demo || !sessionToken()) return
    let stop = false
    const siteId = sessionSite?.id
    if (!siteId) {
      setAnchor(unsetAnchor())
      setAnchorOpen(false)
      return
    }
    void api.anchor(siteId).then((next) => {
      if (!stop) setAnchor(next)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The joined network could not be read.'))
    })
    return () => { stop = true }
  }, [demo, sessionSite?.id])
  useEffect(() => {
    if (demo || embed || !sessionSite || !anchor || anchor.status !== 'unset' || anchorAsked.current) return
    anchorAsked.current = true
    setAnchorRequired(true)
    setAnchorOpen(true)
  }, [demo, embed, sessionSite, anchor])
  const anchorLat = map?.anchor?.lat
  const anchorLon = map?.anchor?.lon
  const anchorBssid = map?.anchor?.bssid
  useEffect(() => {
    if (demo || anchorLat == null || anchorLon == null) {
      setBuilding(null)
      return
    }
    let stop = false
    void api.place({ lat: anchorLat, lon: anchorLon, bssid: anchorBssid }).then((result) => {
      if (!stop) setBuilding(result.building ?? null)
    }).catch((reason: unknown) => {
      if (!stop) {
        setBuilding(null)
        logError(errorText(reason, 'The place could not be read.'))
      }
    })
    return () => {
      stop = true
    }
  }, [demo, anchorLat, anchorLon, anchorBssid])
  const anchorDeviceLat = map?.anchor?.deviceLat
  const anchorDeviceLon = map?.anchor?.deviceLon
  useEffect(() => {
    if (demo || !building || anchorLat == null || anchorLon == null || !anchorBssid || anchorDeviceLat == null || anchorDeviceLon == null) return
    const site = siteClaimingBssid(sites, anchorBssid)
    if (!site || site.boundary.kind !== 'radius' || site.boundary.radiusM !== DEFAULT_SITE_RADIUS_M) return
    const ap = { lat: anchorLat, lon: anchorLon }
    const device = { lat: anchorDeviceLat, lon: anchorDeviceLon }
    if (!ringContains(ap.lat, ap.lon, building.ring) || !ringContains(device.lat, device.lon, building.ring)) return
    const radiusM = siteRadiusFromBuilding(ap, building.ring, [device])
    if (radiusM >= site.boundary.radiusM) return
    const key = `${site.id}:${radiusM}`
    if (tightenedSite.current === key) return
    tightenedSite.current = key
    const draft = asSiteDraft({
      name: site.name,
      boundary: { kind: 'radius', lat: site.boundary.lat, lon: site.boundary.lon, radiusM },
      claims: site.claims,
      walkEveryDays: site.walkEveryDays,
      floor: site.floor,
    })
    if (!draft) return
    void api.updateSite(site.id, draft).then((saved) => {
      setSites((list) => list.map((item) => item.id === saved.id ? saved : item))
    }).catch((reason: unknown) => {
      tightenedSite.current = null
      logError(errorText(reason, 'The site radius could not be updated.'))
    })
  }, [demo, building, anchorLat, anchorLon, anchorBssid, anchorDeviceLat, anchorDeviceLon, sites])
  const publishedView = useRef<LocalView | null>(null)
  const refreshGate = useRef({
    running: false,
    pending: null as RefreshMode | null,
    tail: Promise.resolve() as Promise<void>,
  })
  const refreshRef = useRef<(mode: RefreshMode) => Promise<void>>(() => Promise.resolve())
  const reconcileAt = useRef(0)
  const reconcileTimer = useRef<number | null>(null)
  const billing = new URLSearchParams(window.location.search).get('billing')

  const refreshRemote = useCallback(() => {
    const ticket = ++remoteTicket.current
    void Promise.all([loadAccountHits(sessionSiteRef.current?.id ?? null, units), loadMacHits()]).then(([accountHits, macHits]) => {
      if (ticket !== remoteTicket.current) return
      setRemoteHits([...accountHits, ...macHits])
    })
  }, [units])

  useEffect(() => {
    if (!remoteLoaded.current) return
    refreshRemote()
  }, [refreshRemote])

  useEffect(() => {
    if (!searchNeedle(searchQuery) || remoteLoaded.current) return
    remoteLoaded.current = true
    refreshRemote()
  }, [searchQuery, refreshRemote])

  useEffect(() => subscribeSearchMemory(() => {
    if (remoteLoaded.current) refreshRemote()
  }), [refreshRemote])

  useEffect(() => {
    remoteLoaded.current = false
    setRemoteHits([])
    if (!searchNeedle(searchQueryRef.current)) return
    remoteLoaded.current = true
    refreshRemote()
  }, [account?.id, refreshRemote])

  useEffect(() => {
    if (isDemoMode() || !sessionToken()) {
      setDispositions([])
      setSites([])
      setWalksBySite(new Map())
      setSitesReady(true)
      return
    }
    setSitesReady(false)
    let stopped = false
    void api.dispositions().then((next) => {
      if (!stopped) setDispositions(next)
    }).catch((reason: unknown) => {
      if (!stopped) logError(errorText(reason, 'Dispositions could not be loaded'))
    })
    void api.sites().then((next) => {
      if (stopped) return
      setSites(next)
      setWalksBySite(new Map())
      setSitesReady(true)
    }).catch((reason: unknown) => {
      if (!stopped) {
        setSitesReady(true)
        logError(errorText(reason, 'Sites could not be loaded'))
      }
    })
    return () => {
      stopped = true
    }
  }, [account?.id])

  const missingWalks = (() => {
    const lat = range?.phone.lat ?? null
    const lon = range?.phone.lon ?? null
    if (!sitesReady || lat == null || lon == null) return ''
    return sites
      .filter((site) => pointInSite(lat, lon, site.boundary) && !walksBySite.has(site.id))
      .map((site) => site.id)
      .sort()
      .join(',')
  })()

  useEffect(() => {
    if (!missingWalks) return
    const ids = missingWalks.split(',')
    let stopped = false
    void Promise.all(ids.map(async (id) => [id, await api.walks(id)] as const)).then((rows) => {
      if (stopped) return
      setWalksBySite((current) => {
        const next = new Map(current)
        for (const [id, walks] of rows) next.set(id, walks)
        return next
      })
    }).catch((reason: unknown) => {
      if (stopped) return
      logError(errorText(reason, 'Walks could not be loaded'))
      setWalksBySite((current) => {
        const next = new Map(current)
        for (const id of ids) if (!current.has(id)) next.set(id, [])
        return next
      })
    })
    return () => {
      stopped = true
    }
  }, [missingWalks])

  useEffect(() => {
    if (!map || !range) return
    const grouped = groupAccessPoints(range.heard)
    const accessPoints = map.accessPoints
    const heard = heardPresence(range.heard, range.heardDevices ?? [], accessPoints)
    const catalog = new Set<string>([
      ...accessPoints.map((ap) => presenceKey({ kind: 'ap', id: ap.id })),
      ...map.advertisers.map((group) => presenceKey({ kind: 'adv', id: group.id })),
    ])
    if (knownPresence.current == null) {
      knownPresence.current = catalog
      return
    }
    const fresh = newlyHeard(knownPresence.current, heard)
    if (fresh.length === 0) return
    if (!sitesReady) return
    const lat = range.phone.lat
    const lon = range.phone.lon
    const inside = lat == null || lon == null ? [] : sites.filter((site) => pointInSite(lat, lon, site.boundary))
    if (inside.some((site) => !walksBySite.has(site.id))) return
    const notices: SiteArrival[] = []
    for (const hit of fresh) {
      if (hit.kind !== 'ap') continue
      const ap = grouped.find((item) => catalogAccessPointId(item, accessPoints) === hit.id)
      if (!ap) continue
      const notice = arrivalNotice({
        ssids: ap.ssids,
        bssids: ap.networks.map((network) => network.bssid),
        sites,
        walksBySite,
        lat,
        lon,
      })
      if (!notice) continue
      notices.push({ key: presenceKey(hit), kind: notice.kind, label: notice.ssid, site: notice.site })
    }
    for (const hit of fresh) knownPresence.current.add(presenceKey(hit))
    if (notices.length === 0) return
    setArrivals((current) => {
      const seen = new Set(current.map((item) => item.key))
      return [...current, ...notices.filter((item) => !seen.has(item.key))]
    })
  }, [map, range, sites, sitesReady, walksBySite])

  const saveDisposition = useCallback(async (
    kind: DispositionKind,
    id: string,
    status: DispositionStatus | null,
    note: string,
    extra?: { model?: string; firmware?: string; assignee?: string; dueAt?: string | null },
  ) => {
    if (isDemoMode()) {
      setDispositions((current) => {
        if (status == null) return current.filter((item) => item.kind !== kind || item.id !== id)
        const next = { kind, id, status, note, ...extra, updatedAt: new Date().toISOString() }
        const index = current.findIndex((item) => item.kind === kind && item.id === id)
        if (index < 0) return [...current, next]
        const copy = current.slice()
        copy[index] = next
        return copy
      })
      return
    }
    if (status == null) {
      await api.clearDisposition({ kind, id })
      track('disposition_cleared', { kind })
    } else {
      await api.saveDisposition({ kind, id, status, note, ...extra })
      track('disposition_saved', { kind, status })
    }
    setDispositions(await api.dispositions())
  }, [])

  const refresh = useCallback((mode: RefreshMode): Promise<void> => {
    const gate = refreshGate.current
    gate.pending = strongerMode(gate.pending, mode)
    if (gate.running) return gate.tail
    gate.running = true
    gate.tail = (async () => {
      try {
        while (gate.pending) {
          const chosen = gate.pending
          gate.pending = null
          if (chosen === 'sync' && reconcileTimer.current != null) {
            window.clearTimeout(reconcileTimer.current)
            reconcileTimer.current = null
            reconcileAt.current = Date.now()
          }
          try {
            const site = sessionSiteRef.current
            const view = await loadView(
              chosen,
              site?.id ?? null,
              site ? boundaryCenter(site.boundary) : null,
              site?.boundary ?? null,
            )
            if (view !== publishedView.current) {
              const previous = publishedView.current
              publishedView.current = view
              if (previous?.range !== view.range) setRange(view.range)
              if (previous?.map !== view.map) setMap(view.map)
              if (previous?.openRows !== view.openRows) setOpenRows(view.openRows)
              if (previous?.count !== view.count) setCount(view.count)
              if (previous?.waiting !== view.waiting) setWaiting(view.waiting)
              if (view.syncedNow > 0) setSyncedCount(view.syncedNow)
            }
            if (isDemoMode() || !sessionToken()) {
              setEnrichmentStatus(null)
            } else if (chosen !== 'local') {
              void api.enrichmentStatus()
                .then(setEnrichmentStatus)
                .catch((reason: unknown) => {
                  setEnrichmentStatus(null)
                  logError(errorText(reason, 'Enrichment status could not be read.'))
                })
            }
          } catch (reason: unknown) {
            logError(errorText(reason, 'The catalog is unavailable'))
          }
        }
      } finally {
        gate.running = false
        if (gate.pending) {
          const next = gate.pending
          gate.pending = null
          void refreshRef.current(next)
        }
      }
    })()
    return gate.tail
  }, [])
  refreshRef.current = refresh
  useEffect(() => {
    const flush = () => { void flushLocalCatalog() }
    window.addEventListener('pagehide', flush)
    return () => window.removeEventListener('pagehide', flush)
  }, [])
  const placeSaved = useCallback(() => {
    void refresh(running ? 'pull' : 'sync')
  }, [refresh, running])
  const saveSite = useCallback((site: SiteRecord) => {
    setSites((list) => list.map((item) => item.id === site.id ? site : item))
  }, [])
  const editAnchor = useCallback(() => {
    setAnchorRequired(false)
    setAnchorOpen(true)
  }, [])
  const afterDelete = useCallback(() => {
    void refresh('pull')
  }, [refresh])
  const demoSites = useMemo(() => [demoSite()], [])
  const viewSites = demo ? demoSites : sites

  useEffect(() => {
    if (!enrichmentStatus?.enabled || enrichmentStatus.pending + enrichmentStatus.processing === 0) return
    let stopped = false
    const previousComplete = enrichmentStatus.complete
    const previousActive = enrichmentStatus.pending + enrichmentStatus.processing
    const timer = window.setTimeout(() => {
      void api.enrichmentStatus().then(async (next) => {
        if (stopped) return
        setEnrichmentStatus(next)
        const nextActive = next.pending + next.processing
        if (next.complete > previousComplete || (previousActive > 0 && nextActive === 0)) await refresh('pull')
      }).catch((reason: unknown) => {
        logError(errorText(reason, 'Enrichment status could not be read.'))
      })
    }, 3000)
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [enrichmentStatus, refresh])

  useEffect(() => {
    let stop = false
    void (async () => {
      const status = await Wardrive.getStatus()
      if (stop) return
      setRunning(status.running)
      await refresh(status.running ? 'local' : 'sync')
      if (!stop && sessionToken()) await refresh('pull')
    })().catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The catalog is unavailable'))
    })
    return () => {
      stop = true
    }
  }, [refresh])

  useEffect(() => {
    let stop = false
    const handles: { remove: () => Promise<void> }[] = []
    void Wardrive.addListener('scanQueued', () => {
      if (!stop) {
        void Wardrive.getStatus().then((status) => {
          if (status.message) setNote(status.message)
        })
        if (headlessRef.current) return
        void refresh('local').catch((reason: unknown) => {
          logError(errorText(reason, 'The catalog is unavailable'))
        })
      }
    }).then((handle) => {
      if (stop) void handle.remove()
      else handles.push(handle)
    })
    void Wardrive.addListener('scansSynced', (event) => {
      if (typeof event?.count === 'number') {
        setSyncedCount(event.count)
        if (event.count > 0) logOutput(syncedText(event.count))
      }
      if (stop || headlessRef.current) return
      if (!runningRef.current) {
        void refresh('pull')
        return
      }
      const wait = RECONCILE_MS - (Date.now() - reconcileAt.current)
      if (wait <= 0) {
        reconcileAt.current = Date.now()
        void refresh('pull')
        return
      }
      if (reconcileTimer.current != null) return
      reconcileTimer.current = window.setTimeout(() => {
        reconcileTimer.current = null
        reconcileAt.current = Date.now()
        if (headlessRef.current) return
        void refreshRef.current('pull')
      }, wait)
    }).then((handle) => {
      if (stop) void handle.remove()
      else handles.push(handle)
    })
    return () => {
      stop = true
      if (reconcileTimer.current != null) {
        window.clearTimeout(reconcileTimer.current)
        reconcileTimer.current = null
      }
      handles.forEach((handle) => void handle.remove())
    }
  }, [refresh])

  const headlessShown = useRef(headless)
  useEffect(() => {
    const previous = headlessShown.current
    headlessShown.current = headless
    if (previous && !headless) {
      void refresh('local').catch((reason: unknown) => {
        logError(errorText(reason, 'The catalog is unavailable'))
      })
    }
  }, [headless, refresh])

  useEffect(() => {
    const bridge = window.wifiMapping?.wardrive
    if (!bridge) return
    let stop = false
    let remove: (() => Promise<void>) | undefined
    void bridge.addListener('newAdvertiser', (event) => {
      const site = typeof event?.site === 'string' ? event.site.trim() : ''
      const label = typeof event?.name === 'string' ? event.name.trim() : ''
      if (!site || !label || stop) return
      const key = `adv:${site}:${label}`
      setArrivals((current) => {
        if (current.some((item) => item.key === key)) return current
        return [...current, { key, kind: 'new', label, site }]
      })
    }).then((handle) => {
      if (stop) void handle.remove()
      else remove = () => handle.remove()
    })
    return () => {
      stop = true
      void remove?.()
    }
  }, [])

  async function downloadArchive() {
    if (!paidAccount(account)) {
      logError('The findings archive is on Pro and Team.')
      return
    }
    setArchiveBusy(true)
    try {
      const siteId = sessionSiteRef.current?.id
      if (!siteId) {
        logError('Choose a site before downloading its findings.')
        return
      }
      const blob = await api.findingsArchive(siteId)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'findings.zip'
      link.click()
      URL.revokeObjectURL(url)
      track('findings_archive_downloaded')
    } catch (reason: unknown) {
      logError(errorText(reason, 'The archive could not be downloaded'))
    } finally {
      setArchiveBusy(false)
    }
  }

  function clearSitePicture(): void {
    writeMapCamera(null)
    setAnchor(null)
    anchorAsked.current = false
    setRange(null)
    setMap(null)
    setOpenRows([])
    publishedView.current = null
  }

  async function changeSite() {
    sessionSiteRef.current = null
    setSessionSite(null)
    setPreferredSiteId(null)
    clearSitePicture()
    await Wardrive.disarmSite().catch(() => undefined)
    setRunning(false)
    setNote('Choose the site for this launch.')
  }

  async function confirmSite(site: SiteRecord, orgId: string) {
    await Wardrive.armSite({ orgId, siteId: site.id })
    sessionSiteRef.current = site
    setSessionSite(site)
    setPreferredSiteId(site.id)
    clearSitePicture()
    setSites((list) => [site, ...list.filter((item) => item.id !== site.id)])
    setNote(`${site.name} is the site for this launch.`)
    await refresh('pull')
    if (keepSensing && macApp) await startDrive()
  }

  async function toggleDrive() {
    if (running) {
      await Wardrive.stopDrive()
      track('drive_stopped')
      setRunning(false)
      const status = await Wardrive.getStatus()
      setNote(status.message || 'Drive stopped.')
      await refresh('sync')
      return
    }
    await startDrive()
  }

  async function startDrive() {
    if (onDevice() && sessionToken() && !account) {
      logError('Choose a site before sensing.')
      return
    }
    if (onDevice() && !sessionSiteRef.current && account && !isViewerOnly(account.workspaces)) {
      logError('Choose a site before sensing.')
      return
    }
    const token = sessionToken()
    const configured = import.meta.env.VITE_DEVICE_API_URL
    const deviceApi = configured?.startsWith('https://')
      ? configured
      : (import.meta.env.DEV ? 'https://127.0.0.1:9453' : 'https://observer.to')
    const macApi = onMacApp() ? await Wardrive.apiOrigin() : ''
    const apiUrl = onDevice()
      ? (macApi.startsWith('https://') ? macApi : deviceApi)
      : window.location.origin
    try {
      await Wardrive.startDrive({ apiUrl, token })
      track('drive_started', { client: observerClient() })
      if (macApp && keepSensing && token) await Wardrive.setKeep({ keep: true, apiUrl, token })
    } catch (reason: unknown) {
      logError(driveError(reason))
      return
    }
    const status = await Wardrive.getStatus()
    setRunning(true)
    setNote(status.message)
  }

  function chooseHit(hit: SearchHit) {
    setTab(hit.tab)
    setSearchFocus(hit)
    if (hit.tab === 'log') setLogQuery('')
    if (hit.tab === 'map' && hit.lat != null && hit.lon != null) {
      setFocus({ lat: hit.lat, lon: hit.lon, label: hit.title })
    }
  }

  async function claimJoinedRadio(site: SiteRecord, placed: StoredAnchor) {
    if (placed.status !== 'placed' || !placed.bssid) return
    if (sessionSiteRef.current?.id !== site.id) return
    const bssid = placed.bssid.toLowerCase()
    if (site.claims.some((claim) => claim.bssid?.toLowerCase() === bssid)) return
    const network = map?.networks.find((item) => item.bssid.toLowerCase() === bssid)
    const draft = asSiteDraft({
      name: site.name,
      boundary: site.boundary,
      claims: [...site.claims, { ssid: (placed.ssid ?? '').slice(0, 200), bssid, baseline: network?.security ?? 'open' }],
      ...(site.advertiserClaims ? { advertiserClaims: site.advertiserClaims } : {}),
      ...(site.walkEveryDays != null ? { walkEveryDays: site.walkEveryDays } : {}),
      ...(site.floor != null ? { floor: site.floor } : {}),
    })
    if (!draft) throw new Error('The network could not be added to this site')
    const saved = await api.updateSite(site.id, draft)
    if (sessionSiteRef.current?.id === saved.id) {
      sessionSiteRef.current = saved
      setSessionSite(saved)
    }
    setSites((list) => list.map((item) => item.id === saved.id ? saved : item))
  }

  const logBeside = wide && !embed
  const logInMap = !wide && !embed && !gateOpen && !headless && tab === 'map'
  const readings = !embed ? (
    <section className="status output-pin" aria-label="Measurements">
      <span>Speed {formatSpeed(range?.speedMps, units)}</span>
      <span>Dwell {range ? range.dwellSeconds.toFixed(1) : '…'} s</span>
      <span>Scan every {range ? range.scanPeriodSeconds.toFixed(2) : '…'} s</span>
      <span>Radius {range ? (units === 'imperial' ? formatSpan(range.radiusM, units) : `${range.radiusM.toFixed(0)} m`) : `… ${units === 'imperial' ? 'ft' : 'm'}`}</span>
      <span>{map?.accessPoints.length ?? 0} access points</span>
      {waiting > 0 && <span>{waitingText(waiting)}</span>}
      {waiting === 0 && syncedCount > 0 && <span>{syncedText(syncedCount)}</span>}
      {syncingNote(note) && <span>{note}</span>}
      {!gateOpen && (
        <button
          type="button"
          aria-pressed={headless}
          onClick={() => {
            const next = !headless
            setHeadless(next)
            writeHeadless(next)
          }}
        >
          {headless ? 'Show the picture' : 'Headless'}
        </button>
      )}
    </section>
  ) : null

  return (
    <UnitSystemProvider system={units}>
    <main className={macApp ? 'observer mac-app' : embed ? 'observer embed' : 'observer'}>
      {embed ? (
        <aside className="demo-banner" role="region" aria-label="Demo">
          <p><strong>Harbor Annex.</strong> The claimed radio is on channel 36. The same name is on another radio, on channel 6.</p>
        </aside>
      ) : demo ? (
        <aside className="demo-banner" role="region" aria-label="Demo">
          <p><strong>Sample data.</strong> This is the Harbor Annex walk. Nothing here is saved.</p>
          <button type="button" onClick={leaveDemo}>Leave demo</button>
        </aside>
      ) : (
        <UpgradeBanner account={account} />
      )}
      {!embed && <header>
        <div className="header-lead">
          <BrandMark eyebrow="Omnidirectional range" />
          <ThemeSelect />
        </div>
        {account && (
          <AccountBar account={account} units={units} onUnits={setUnits} />
        )}
        {demo ? (
          <p className="note">This is a sample walk. Drives and deletion are off.</p>
        ) : (
          <div className="actions">
            {onDevice() && (
              <button type="button" disabled={(gateOpen || (Boolean(sessionToken()) && !account)) && !running} onClick={() => void toggleDrive()}>{running ? 'Stop drive' : 'Start drive'}</button>
            )}
            {sessionSite && (
              <button type="button" onClick={() => void changeSite()}>Change site · {sessionSite.name}</button>
            )}
            {sessionToken() && (
              <button type="button" onClick={() => void downloadArchive()} disabled={archiveBusy}>
                {archiveBusy ? 'Downloading…' : paidAccount(account) ? 'Download findings archive' : 'Findings archive is on Pro'}
              </button>
            )}
            {onDevice() && macApp && (
              <label>
                <input
                  type="checkbox"
                  checked={keepSensing}
                  onChange={(event) => {
                    const keep = event.target.checked
                    setKeepSensing(keep)
                    const token = sessionToken()
                    void Wardrive.apiOrigin().then((apiUrl) => Wardrive.setKeep({
                      keep,
                      apiUrl,
                      token,
                    })).catch((reason: unknown) => {
                      logError(errorText(reason, 'Sensing preference could not be saved.'))
                    })
                  }}
                />
                Keep sensing when the app opens
              </label>
            )}
            {!onDevice() && (
              <p className="note">Wi-Fi, Bluetooth, and GPS are captured by the Mac app. This site shows what that app has already uploaded.</p>
            )}
          </div>
        )}
      </header>}
      {billing === 'success' && account && account.alerts.status !== 'active' && (
        <p className="note">Stripe has not confirmed the subscription yet. Alerts turn on after that confirmation, not from this page.</p>
      )}
      {billing === 'cancel' && <p className="note">Checkout was canceled. {account ? alertLabel(account.alerts.status) : 'Weekly alerts stay off.'}</p>}
      {note.includes('Allow Location') ? (
        <div className="prompt location-prompt" role="alertdialog" aria-labelledby="location-prompt-title">
          <div>
            <h3 id="location-prompt-title">Allow Location</h3>
            <p>{note}</p>
          </div>
          <div className="actions">
            <button type="button" onClick={() => promptLocation()}>Allow Location</button>
          </div>
        </div>
      ) : note && (embed || !syncingNote(note)) && <p className="note">{note}</p>}
      {!demo && !embed && anchorOpen && sessionSite && (
        <AnchorPrompt
          siteId={sessionSite.id}
          history={range?.history ?? []}
          anchor={anchor}
          siteCenter={boundaryCenter(sessionSite.boundary)}
          required={anchorRequired}
          onClose={() => setAnchorOpen(false)}
          onSaved={(next) => {
            const site = sessionSiteRef.current
            setAnchor(next)
            setAnchorOpen(false)
            void refresh('pull')
            if (next.status !== 'placed' || !site) return
            setNote('The joined access point is saved.')
            void claimJoinedRadio(site, next).catch(() => logError('The access point was saved. The network could not be added to this site.'))
          }}
        />
      )}
      {!embed && !headless && <SearchBar
        query={searchQuery}
        groups={groups}
        onQuery={setSearchQuery}
        onChoose={chooseHit}
        onRefresh={refreshRemote}
      />}
      {!embed && !headless && <nav>
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            className={tab === item.id ? 'active' : ''}
            title={item.label}
            aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>}
      <div className="workspace">
      {!embed && <MotionAlarm />}
      {macApp && !gateOpen && (
        <ProbeWatch
          enabled={probeOn}
          site={sessionSite}
          onListening={setProbeListening}
          onCatalog={(catalog) => {
            setProbeCatalog(catalog)
            setProbeCatalogAt(catalog ? new Date().toISOString() : '')
          }}
          onAlert={setProbeAlert}
        />
      )}
      {!gateOpen && !embed && probeAlert && (
        <div className="prompt presence-dialog" role="status">
          <div>
            <h3>Probe</h3>
            <p className="probe-mark">{probeAlert}</p>
          </div>
          <button type="button" onClick={() => { setProbeAlert(''); setHeadless(false); writeHeadless(false); setTab('probes') }}>Open Probes</button>
        </div>
      )}
      {!gateOpen && !embed && arrivals.length > 0 && (
        <div className="prompt presence-dialog" role="status" aria-labelledby="presence-title">
          <div>
            <h3 id="presence-title">At this site</h3>
            <ul className="diff-list">
              {arrivals.slice(0, 4).map((item) => (
                <li key={item.key} className={item.kind === 'evil_twin' ? 'warn' : undefined}>
                  {item.kind === 'evil_twin' ? 'Evil twin' : 'New'} · {item.label} at {item.site}
                </li>
              ))}
            </ul>
            {arrivals.length > 4 && <p>and {arrivals.length - 4} more</p>}
          </div>
          <button type="button" onClick={() => setArrivals([])}>Dismiss</button>
        </div>
      )}
      <div className="workspace-split">
      <div className="stage">
      {gateOpen && account ? (
        <SiteLaunch account={account} onConfirmed={confirmSite} />
      ) : headless ? (
        <section className="headless" aria-live="polite">
          <h2>Headless</h2>
          <p>Sweeps keep recording. The map and the volume are not drawn.</p>
        </section>
      ) : <>
      {tab === 'range' && (
        <FieldView
          focusId={focusId}
          map={map}
          history={range?.history ?? NO_HISTORY}
          heard={range?.heard ?? NO_HEARD}
          heardDevices={range?.heardDevices ?? NO_DEVICES}
          sites={viewSites}
          preferredSiteId={preferredSiteId}
          siteId={preferredSiteId}
          building={building}
          nameFor={nameFor}
          nameForGroup={nameForGroup}
          draftFor={draftFor}
          rename={rename}
          onPlaceSaved={placeSaved}
          onSiteSaved={saveSite}
        />
      )}
      {tab === 'map' && (
        <DriveMap
          map={map}
          focus={focus}
          focusId={focusId}
          history={range?.history ?? NO_HISTORY}
          onPlaceSaved={placeSaved}
          onEditAnchor={!demo && !embed && sessionSite ? editAnchor : undefined}
          subscribed={account?.alerts.status === 'active'}
          nameFor={nameFor}
          nameForGroup={nameForGroup}
          draftFor={draftFor}
          rename={rename}
          building={building}
          sites={viewSites}
          siteId={preferredSiteId}
          showOutputLog={logInMap}
          outputPin={readings}
        />
      )}
      {tab === 'open' && (
        <OpenList
          focusId={focusId}
          rows={openRows}
          businesses={currentBusinesses(viewSites.find((site) => site.id === preferredSiteId) ?? {})}
          nameFor={nameFor}
          draftFor={draftFor}
          rename={rename}
          onShow={(row) => {
            if (row.lat == null || row.lon == null) return
            setFocus({ lat: row.lat, lon: row.lon, label: row.label })
            setTab('map')
          }}
        />
      )}
      {tab === 'log' && (
        <LogView
          focusId={focusId}
          count={count}
          openCount={openRows.length}
          networks={map?.networks ?? []}
          accessPoints={map?.accessPoints ?? []}
          devices={map?.devices ?? []}
          advertisers={map?.advertisers ?? []}
          cells={map?.cells ?? []}
          rooms={map?.rooms ?? []}
          movers={map?.movers ?? []}
          phone={map?.phone ?? null}
          history={range?.history ?? []}
          enrichmentStatus={enrichmentStatus}
          dispositions={dispositions}
          onDisposition={saveDisposition}
          query={logQuery}
          onDeleted={afterDelete}
          nameForGroup={nameForGroup}
          draftFor={draftFor}
          rename={rename}
          siteId={preferredSiteId}
          sites={viewSites}
        />
      )}
      {tab === 'sites' && (
        <SitesView
          focusId={focusId}
          selectedId={preferredSiteId}
          phone={range?.phone ?? null}
          accessPoints={map?.accessPoints ?? []}
          dispositions={dispositions}
          onDisposition={saveDisposition}
          paid={paidAccount(account)}
          recordingSiteId={sessionSite?.id ?? null}
          launchSiteId={preferredSiteId}
          driveRunning={running}
          onCreated={(site) => confirmSite(site, storedWorkspaceId() || account?.id || '')}
          onDeleted={async (siteId) => {
            setSites((list) => list.filter((item) => item.id !== siteId))
            if (sessionSiteRef.current?.id === siteId) await changeSite()
          }}
        />
      )}
      {tab === 'mac' && (
        <>
          <HostScan focusId={focusId} />
          <MacSecurity focusId={focusId} />
        </>
      )}
      {tab === 'changes' && (
        <ChangesView
          focusId={focusId}
          revision={syncedCount}
          dispositions={dispositions}
          onDisposition={saveDisposition}
          siteId={preferredSiteId}
        />
      )}
      {tab === 'record' && (
        <RecordView
          account={account}
          paid={paidAccount(account)}
          sites={viewSites}
          macApp={macApp}
          onOpenMac={() => setTab('mac')}
          lockedSiteId={sessionSite?.id ?? null}
          intrusion={probeOn}
        />
      )}
      {tab === 'probes' && (
        <ProbesView
          account={account}
          sites={viewSites}
          lockedSiteId={sessionSite?.id ?? null}
          macApp={macApp}
          networks={map?.networks ?? []}
          devices={map?.devices ?? []}
          listening={probeListening}
          liveCatalog={probeCatalog}
          liveSeen={probeCatalogAt}
          onConsent={(consent) => setProbeOn(consent.intrusion)}
          onSite={(site) => {
            setSites((list) => list.map((item) => item.id === site.id ? site : item))
            setSessionSite((current) => current?.id === site.id ? site : current)
          }}
        />
      )}
      </>}
      {!embed && !logBeside && !logInMap && <OutputLog pin={readings} />}
      </div>
      {logBeside && <OutputLog pin={readings} />}
      </div>
      </div>
    </main>
    </UnitSystemProvider>
  )
}
