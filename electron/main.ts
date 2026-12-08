import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Agent } from 'node:https'
import { hostname } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { request as httpsRequest } from 'node:https'
import { app, BrowserWindow, dialog, ipcMain, nativeImage, Notification, powerSaveBlocker, safeStorage, shell } from 'electron'
import { clipOwnerPath } from '../shared/cameras.js'
import { trustedUploadOrigin } from '../shared/apiOrigin.js'
import { heardRadios, sweepFromNative } from '../shared/channel.js'
import { keepSweep, scanPeriodFor } from '../shared/dwell.js'
import { locationIsFresh } from '../shared/siteScope.js'
import { accountIdFromToken, afterUpload, groupScansByOrg, scansForToken } from '../shared/driveSync.js'
import { errorText } from '../shared/outputLog.js'
import { SCAN_BATCH_COUNT, packScanBatches } from '../shared/scanBatch.js'
import { partitionSweeps, type UploadPicture } from '../shared/sweepDiff.js'
import { recentAppLog, reportAppError, setAppLogSink } from './appLog'
import { destroyedObject, livePage, useLive } from './liveWindow.js'
import { CatalogStore, type StoredScan } from './catalog'
import { scanThisMac } from './hostScan'
import { CsiListener, validAllow } from './occupancy'
import { applyMacSecurity, readMacSecurity } from './macSecurity'
import { createLinuxScanner } from './linuxRadio'
import { catalogThisLan, currentPrivateLan } from './ownedLan'
import { announceOnce } from '../shared/intrusion.js'
import { announceDecoys, startDecoys, type DecoySession } from './decoy'
import { createRemoteAccess } from './hostBlock'
import { listen } from './server'
import { parseSensor, serializeSensor, type SensorPrefs } from './sensorFile.js'

const require = createRequire(__filename)
const appStartedAt = Date.now()
const CLOUD_API = 'https://observer.to'
const LOCAL_API = 'https://127.0.0.1:9453'
const RETIRED_MAC_FILES = [
  'processes.json',
  'allowlist.md',
  'process-logging.json',
  'connections.json',
  'secure-links.json',
  'baseline.md',
  'baseline.md.tmp',
  'owned-prefs.json',
]
const DRAIN_RETRY_MS = 5000
const UPLOAD_WINDOW_MS = 30_000

interface ScannerModule {
  start(callback: (json: string) => void): void
  stop(): void
  setPeriod(ms: number): void
  setBacklog?(count: number): void
  promptLocation(): void
  requestLocation?: () => void
  freshFix?: () => { lat?: number; lon?: number; accuracy?: number; locationAgeMs?: number } | null
  forgetLocation?: () => void
  locationStatus(): string
  joinedNetwork?: () => { ssid?: string; bssid?: string } | null | Promise<{ ssid?: string; bssid?: string } | null>
  captureSilent?: (seconds: number, callback: (json: string) => void) => void
  watchSilent?: (seconds: number, callback: (json: string) => void) => void
  stopWatch?: () => void
}

interface NativeScan {
  message?: string
  lat?: number | null
  lon?: number | null
  accuracy?: number | null
  altitudeM?: number | null
  verticalAccuracyM?: number | null
  relativeM?: number | null
  speedMps?: number | null
  locationAgeMs?: number | null
  wifiOn?: boolean
  bluetoothOn?: boolean
  cellOn?: boolean
  networks?: { bssid?: string; rssi?: number }[]
  devices?: unknown[]
  cells?: unknown[]
  interfaceNoise?: number | null
  interfaceBand?: string | null
  interfaceChannel?: number | null
}

interface ScanReply {
  evilTwins?: { site?: string; ssid?: string; bssid?: string }[]
  newAdvertisers?: { site?: string; name?: string; address?: string }[]
}

let window: BrowserWindow | null = null
let uiPort = 0
let pendingAuth: string | null = null
let store: CatalogStore
let scanner: ScannerModule | null = null
let scannerAttached = false
let occupancyOn = false
let running = false
let quitting = false
let sleepBlocker = -1
let probeBlocker = -1
let stopProbeWatch: (() => Promise<void>) | null = null
let releaseHostBlock: (() => void) | null = null
let message = 'Drive is stopped.'
let apiUrl = ''
let token = ''
let lastSpeed: number | null = null
let flushing = false
let flushAgain = false
let discarding = false
let pendingClipPath: string | null = null
let chain = Promise.resolve()
let serverClose: (() => Promise<void>) | null = null
let apiAgent: Agent | null = null
let rendererToken = ''
let authParked = false
let drainTimer: ReturnType<typeof setTimeout> | null = null
let uploadedPicture: UploadPicture | null = null
let endingSession = false
let allowQuit = false
let forceQuit = false
let acceptingFinal = false
const sampleQueue: string[] = []
let sampleChain: Promise<void> = Promise.resolve()
let sampleDraining = false
let resolveScanIdle: (() => void) | null = null
let promptedLocationStatus: string | null = null
let driveId: string | null = null
let armedSiteId = ''
let armedOrgId = ''
let viewerPass = false
let armChain = Promise.resolve()
const SITE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function sendToWindow(channel: string, payload?: unknown): void {
  useLive(window, (page) => {
    const contents = page.webContents
    if (contents.isDestroyed()) return
    contents.send(channel, payload)
  })
}

function queueArm(fn: () => Promise<void>): Promise<void> {
  const run = armChain.then(fn, fn)
  armChain = run.then(() => undefined, () => undefined)
  return run
}

function sensorFile(): string {
  return join(app.getPath('userData'), 'sensor.json')
}

function sealToken(token: string): string {
  if (!token || !safeStorage.isEncryptionAvailable()) return ''
  return safeStorage.encryptString(token).toString('base64')
}

function openTokenBox(tokenBox: string): string {
  if (!tokenBox || !safeStorage.isEncryptionAvailable()) return ''
  try {
    return safeStorage.decryptString(Buffer.from(tokenBox, 'base64'))
  } catch {
    return ''
  }
}

function readSensor(): SensorPrefs {
  try {
    const parsed = parseSensor(readFileSync(sensorFile(), 'utf8'))
    // A saved address is only re-used when it still points at the service.
    const apiUrl = uploadOriginAllowed(parsed.apiUrl) ?? ''
    if (parsed.legacyToken) {
      const token = openTokenBox(parsed.tokenBox) || (safeStorage.isEncryptionAvailable() ? parsed.legacyToken : '')
      const prefs = { keep: parsed.keep, apiUrl, token }
      writeSensor(prefs)
      return prefs
    }
    return { keep: parsed.keep, apiUrl, token: openTokenBox(parsed.tokenBox) }
  } catch {
    return { keep: false, apiUrl: '', token: '' }
  }
}

function writeSensor(prefs: SensorPrefs): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  const file = sensorFile()
  writeFileSync(file, serializeSensor(prefs, sealToken(prefs.token)), { mode: 0o600 })
  chmodSync(file, 0o600)
}

function clearSavedDriveToken(): void {
  const prefs = readSensor()
  if (!prefs.token) return
  writeSensor({ keep: prefs.keep, apiUrl: prefs.apiUrl, token: '' })
}

function revokeRemote(token: string): Promise<void> {
  const origin = apiOrigin()
  const url = new URL('/api/sessions/end', origin)
  const body = '{}'
  return new Promise((resolve, reject) => {
    const req = httpsRequest({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || undefined,
      method: 'POST',
      path: url.pathname,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      agent: apiAgent ?? undefined,
      ...(localHost(url.hostname) ? { servername: 'localhost' } : {}),
    }, (res) => {
      res.resume()
      res.on('end', () => resolve())
    })
    req.setTimeout(3000, () => {
      req.destroy(new Error('session revoke timed out'))
    })
    req.on('error', reject)
    req.end(body)
  })
}

function signedInToken(): string {
  return rendererToken.trim()
}

function uploadToken(): string {
  if (authParked) return ''
  return signedInToken() || token.trim()
}

function uploadOrigin(): string {
  return apiUrl.startsWith('https://') ? apiUrl : apiOrigin()
}

/**
 * Uploads carry the signed-in bearer token and the whole survey. Only the
 * configured Observer.to origin may receive them: a renderer that has been
 * talked into another `https://` host must not redirect the drive.
 */
function uploadOriginAllowed(value: string): string | null {
  return trustedUploadOrigin(value, apiOrigin())
}

function ownedPending(): Promise<number> {
  const auth = uploadToken()
  return exclusive(() => scansForToken(store.unuploaded(), accountIdFromToken(auth), store.accountId()).length)
}

async function acceptRendererToken(next: string): Promise<void> {
  rendererToken = next.trim()
  if (!rendererToken) {
    authParked = true
    clearDrain()
    const waiting = await exclusive(() => store.pendingCount()).catch(() => 0)
    if (waiting > 0 && !permissionNotice(message)) {
      message = pendingStatus(waiting)
      sendToWindow('wardrive:queued', {})
    }
    return
  }
  const sub = accountIdFromToken(rendererToken)
  if (!sub) {
    authParked = true
    clearDrain()
    return
  }
  const decision = await exclusive(() => {
    const owner = store.accountId()
    return {
      owner,
      recorder: store.recorderAccount(),
      mine: store.unuploaded().some((scan) => (scan.accountId || owner) === sub),
    }
  })
  if (decision.owner && decision.owner !== sub && !decision.mine) {
    authParked = true
    clearDrain()
    return
  }
  await exclusive(() => {
    if (!store.accountId()) store.setAccountId(sub)
    if (running && (!store.recorderAccount() || store.recorderAccount() === sub)) store.setRecorder(sub)
  })
  await store.persist()
  if (!token || accountIdFromToken(token) === sub) token = rendererToken
  const prefs = readSensor()
  if (prefs.keep && (!prefs.token || accountIdFromToken(prefs.token) === sub)) {
    writeSensor({ keep: true, apiUrl: prefs.apiUrl || apiUrl, token: rendererToken })
  }
  authParked = false
  uploadedPicture = null
  scheduleDrain(0, true)
}

function clearDrain(): void {
  if (!drainTimer) return
  clearTimeout(drainTimer)
  drainTimer = null
}

function scheduleDrain(delayMs = 0, replace = false): void {
  if (authParked || !uploadToken()) {
    clearDrain()
    return
  }
  if (drainTimer && !replace) return
  if (replace) clearDrain()
  drainTimer = setTimeout(() => {
    drainTimer = null
    void flush().catch(() => {
      reportAppError('The drive could not upload.')
      if (uploadToken()) scheduleDrain(DRAIN_RETRY_MS, true)
    })
  }, delayMs)
}

async function clearRendererSession(): Promise<void> {
  rendererToken = ''
  clearDrain()
  const page = livePage(window)
  if (!page) return
  try {
    if (page.webContents.isDestroyed()) return
    await page.webContents.executeJavaScript('localStorage.removeItem("observer.session")').catch(() => undefined)
  } catch (error) {
    if (!destroyedObject(error)) throw error
  }
}

async function finishQuit(tokens: string[]): Promise<void> {
  token = ''
  await Promise.race([
    Promise.all(tokens.map((session) => revokeRemote(session).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : 'session revoke failed')
    }))),
    new Promise((resolve) => setTimeout(resolve, 4000)),
  ])
  clearSavedDriveToken()
  await clearRendererSession()
  holdAwake(false)
  await serverClose?.()
  allowQuit = true
  app.quit()
}

function beginDrive(nextUrl: string, nextToken: string): void {
  if (!armedSiteId && !viewerPass) throw new Error('Choose a site before sensing')
  const trusted = uploadOriginAllowed(nextUrl)
  if (!trusted) throw new Error('The upload address is not the Observer.to service.')
  if (!scanner) throw new Error('The Wi-Fi scanner is unavailable')
  apiUrl = trusted
  token = nextToken
  authParked = false
  promptedLocationStatus = null
  running = true
  const accountId = accountIdFromToken(nextToken)
  if (accountId) store.setRecorder(accountId)
  driveId = randomUUID()
  lastSpeed = null
  message = 'Scanning nearby networks.'
  holdAwake(true)
  attachScanner()
  const prefs = readSensor()
  if (prefs.keep) writeSensor({ keep: true, apiUrl: trusted, token: nextToken })
}

function signalScanIdle(): void {
  resolveScanIdle?.()
}

function waitForScanIdle(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (resolveScanIdle === finish) resolveScanIdle = null
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    resolveScanIdle = finish
  })
}

function noteSampleBacklog(): void {
  scanner?.setBacklog?.(sampleQueue.length)
}

function onScannerJson(json: string): void {
  sampleQueue.push(json)
  noteSampleBacklog()
  scheduleSampleDrain()
}

function scheduleSampleDrain(): void {
  if (sampleDraining) return
  sampleDraining = true
  const run = sampleChain.then(drainSamples, drainSamples)
  sampleChain = run.then(() => undefined, () => undefined)
}

async function drainSamples(): Promise<void> {
  try {
    while (sampleQueue.length > 0) {
      const json = sampleQueue.shift() ?? ''
      noteSampleBacklog()
      await handleQueuedSample(json)
      if (sampleQueue.length > 0) await new Promise((resolve) => setImmediate(resolve))
    }
  } finally {
    sampleDraining = false
    noteSampleBacklog()
    if (sampleQueue.length > 0) scheduleSampleDrain()
  }
}

async function handleQueuedSample(json: string): Promise<void> {
  let payload: NativeScan & { stopped?: boolean }
  try {
    payload = JSON.parse(json) as NativeScan & { stopped?: boolean }
  } catch {
    return
  }
  if (payload.stopped === true) {
    signalScanIdle()
    return
  }
  if (occupancyOn) publishSweep(payload)
  if (!running && !acceptingFinal) return
  if (acceptingFinal && occupancyOn) signalScanIdle()
  await onNativeScan(payload)
}

async function captureFinalReading(keep: boolean): Promise<void> {
  if (!scanner || !scannerAttached) return
  if (keep) acceptingFinal = true
  try {
    const idle = waitForScanIdle(30000)
    if (!occupancyOn) {
      scanner.stop()
      scannerAttached = false
      await idle
    } else {
      await idle
    }
    if (keep) await sampleChain
  } finally {
    acceptingFinal = false
  }
}

function attachScanner(): void {
  if (!scanner) throw new Error('The Wi-Fi scanner is unavailable')
  scanner.stop()
  scanner.start((json) => onScannerJson(json))
  scannerAttached = true
}

function detachScanner(): void {
  if (running || occupancyOn) return
  scanner?.stop()
  scannerAttached = false
}

function publishSweep(payload: unknown): void {
  sendToWindow('occupancy:sweep', {
    sweep: sweepFromNative(payload),
    radios: heardRadios(payload),
  })
}

interface OccupancyPrefs {
  allow: string[]
  baselines: Record<string, { mean: number; sigma: number }>
}

function occupancyFile(): string {
  return join(app.getPath('userData'), 'occupancy.json')
}

function readOccupancyPrefs(): OccupancyPrefs {
  try {
    const saved = JSON.parse(readFileSync(occupancyFile(), 'utf8')) as { allow?: unknown; baselines?: unknown }
    const baselines: OccupancyPrefs['baselines'] = {}
    if (saved.baselines && typeof saved.baselines === 'object') {
      for (const [nodeId, value] of Object.entries(saved.baselines)) {
        if (!value || typeof value !== 'object') continue
        const row = value as { mean?: unknown; sigma?: unknown }
        if (typeof row.mean !== 'number' || typeof row.sigma !== 'number') continue
        baselines[nodeId] = { mean: row.mean, sigma: row.sigma }
      }
    }
    return { allow: validAllow(saved.allow), baselines }
  } catch {
    return { allow: [], baselines: {} }
  }
}

function writeOccupancyPrefs(prefs: OccupancyPrefs): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(occupancyFile(), JSON.stringify(prefs))
}

const csi = new CsiListener(
  (frame) => {
    sendToWindow('occupancy:node', frame)
  },
  (nodeId, baseline) => {
    const prefs = readOccupancyPrefs()
    prefs.baselines[String(nodeId)] = baseline
    writeOccupancyPrefs(prefs)
  },
)

function scannerIdentity(): { scannerId: string; scannerLabel: string } {
  const file = join(app.getPath('userData'), 'scanner.json')
  let scannerId = ''
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { id?: unknown }
    if (typeof saved.id === 'string') scannerId = saved.id
  } catch {
    scannerId = ''
  }
  if (!scannerId) {
    scannerId = randomUUID()
    mkdirSync(app.getPath('userData'), { recursive: true })
    writeFileSync(file, JSON.stringify({ id: scannerId }))
  }
  return { scannerId, scannerLabel: hostname().slice(0, 80) || 'Mac' }
}

function noticeText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
}

function notifyEvilTwins(twins: ScanReply['evilTwins']): void {
  for (const twin of twins ?? []) {
    if (!twin?.bssid) continue
    try {
      new Notification({
        title: `${twin.site || 'Site'}: Evil twin`,
        body: `${twin.ssid || 'Network'} heard on ${twin.bssid}`,
      }).show()
    } catch {
      // A desktop notification is local and optional.
    }
  }
}

function notifyNewAdvertisers(rows: ScanReply['newAdvertisers']): void {
  for (const row of rows ?? []) {
    const site = noticeText(row?.site, 80) || 'Site'
    const body = noticeText(row?.name, 80) || 'Unnamed Bluetooth'
    try {
      new Notification({ title: `${site}: New Bluetooth`, body }).show()
    } catch {
      // A desktop notification is local and optional.
    }
    sendToWindow('wardrive:new-advertiser', { site, name: body })
  }
}

function exclusive<T>(fn: () => T): Promise<T> {
  const run = chain.then(fn, fn)
  chain = run.then(() => undefined, () => undefined)
  return run
}

function scannerPath(): string {
  const packed = join(process.resourcesPath, 'app.asar.unpacked', 'macos', 'addon', 'build', 'Release', 'scanner.node')
  const dev = join(app.getAppPath(), 'macos', 'addon', 'build', 'Release', 'scanner.node')
  return existsSync(packed) ? packed : dev
}

function apiOrigin(): string {
  const override = process.env.OBSERVER_API_ORIGIN?.trim().replace(/\/$/, '')
  if (override?.startsWith('https://')) return override
  return app.isPackaged ? CLOUD_API : LOCAL_API
}

function localHost(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost'
}

function readDevCa(): Buffer | undefined {
  const ca = caPath()
  return ca ? readFileSync(ca) : undefined
}

function caPath(): string | null {
  const candidates = [
    join(process.resourcesPath, 'ca.crt'),
    join(app.getAppPath(), 'certs', 'ca.crt'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

async function readJoinedNetwork(): Promise<{ ssid: string; bssid: string } | null> {
  const current = scanner ?? loadScanner()
  if (!current?.joinedNetwork) return null
  try {
    const joined = await current.joinedNetwork()
    const ssid = typeof joined?.ssid === 'string' ? joined.ssid : ''
    const bssid = typeof joined?.bssid === 'string' ? joined.bssid : ''
    if (!ssid && !bssid) return null
    return { ssid, bssid }
  } catch {
    return null
  }
}

interface NativeClip {
  error?: string
  stopped?: boolean
  seconds?: number
  videoBase64?: string
  stillBase64?: string
  seenAtMs?: number[]
  plateText?: string[]
}

function silentRoot(): string {
  return resolve(join(app.getPath('userData'), 'silent-video'))
}

function insideSilent(file: string): boolean {
  const resolved = resolve(file)
  const root = silentRoot()
  return resolved === root || resolved.startsWith(root + sep)
}

function ownedClipFile(workspaceId: string, clipId: string): string | null {
  const relative = clipOwnerPath(workspaceId, clipId)
  if (!relative) return null
  const file = resolve(silentRoot(), relative)
  if (!insideSilent(file)) return null
  return file
}

function discardPendingFile(): void {
  if (!pendingClipPath) return
  const file = pendingClipPath
  pendingClipPath = null
  if (insideSilent(file)) rmSync(file, { force: true })
}

function storePending(videoBase64: string): string {
  discardPendingFile()
  const dir = silentRoot()
  mkdirSync(dir, { recursive: true })
  const localPath = join(dir, `${randomUUID()}.mp4`)
  writeFileSync(localPath, Buffer.from(videoBase64, 'base64'))
  pendingClipPath = localPath
  return localPath
}

function clipPayload(parsed: NativeClip, seconds: number) {
  if (parsed.stopped) throw new Error('camera stopped')
  if (parsed.error) throw new Error(parsed.error)
  if (!parsed.videoBase64) throw new Error('clip could not be opened')
  return {
    seconds: parsed.seconds ?? seconds,
    videoBase64: parsed.videoBase64,
    stillBase64: parsed.stillBase64 ?? '',
    seenAtMs: Array.isArray(parsed.seenAtMs) ? parsed.seenAtMs : [],
    plateText: Array.isArray(parsed.plateText) ? parsed.plateText : [],
    localPath: storePending(parsed.videoBase64),
  }
}

function listLocalClips(workspaceId: string): string[] {
  if (!clipOwnerPath(workspaceId, workspaceId)) return []
  const dir = resolve(silentRoot(), workspaceId)
  if (!insideSilent(dir) || !existsSync(dir)) return []
  return readdirSync(dir).flatMap((name) => {
    const id = name.endsWith('.mp4') ? name.slice(0, -4) : ''
    return clipOwnerPath(workspaceId, id) ? [id] : []
  })
}

function loadScanner(): ScannerModule | null {
  if (process.platform === 'linux') return createLinuxScanner()
  try {
    return require(scannerPath()) as ScannerModule
  } catch (error) {
    console.error('scanner addon unavailable', error instanceof Error ? error.message : error)
    reportAppError('The Wi-Fi scanner is unavailable.')
    return null
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function applyPeriod(): void {
  scanner?.setPeriod(Math.round(scanPeriodFor(lastSpeed) * 1000))
}

function holdAwake(active: boolean): void {
  if (active) {
    if (!powerSaveBlocker.isStarted(sleepBlocker)) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension')
    return
  }
  if (powerSaveBlocker.isStarted(sleepBlocker)) powerSaveBlocker.stop(sleepBlocker)
  sleepBlocker = -1
}

function holdProbeAwake(active: boolean): void {
  if (active) {
    if (!powerSaveBlocker.isStarted(probeBlocker)) probeBlocker = powerSaveBlocker.start('prevent-app-suspension')
    useLive(window, (page) => {
      if (!page.webContents.isDestroyed()) page.webContents.setBackgroundThrottling(false)
    })
    return
  }
  if (powerSaveBlocker.isStarted(probeBlocker)) powerSaveBlocker.stop(probeBlocker)
  probeBlocker = -1
  useLive(window, (page) => {
    if (!page.webContents.isDestroyed()) page.webContents.setBackgroundThrottling(true)
  })
}

function pendingStatus(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  return `${count} ${noun} on this Mac still waiting to sync.`
}

function syncingStatus(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  return `Syncing. ${count} ${noun} still waiting.`
}

function discardRetiredMacFiles(): void {
  const directory = app.getPath('userData')
  for (const name of RETIRED_MAC_FILES) rmSync(join(directory, name), { force: true })
}

function permissionNotice(text: string | undefined): boolean {
  if (!text) return false
  return text.includes('Allow Location') || text.includes('Allow Bluetooth')
}

function focusObserver(): void {
  useLive(window, (page) => {
    page.show()
    page.focus()
  })
  app.focus({ steal: true })
}

function maybePromptLocation(text: string): void {
  if (!text.includes('Allow Location')) {
    promptedLocationStatus = null
    return
  }
  if (!scanner) return
  const status = scanner.locationStatus()
  if (status === 'granted' || status === promptedLocationStatus) return
  promptedLocationStatus = status
  focusObserver()
  scanner.promptLocation()
}

function freshCoordinates(payload: NativeScan): { lat: number | null; lon: number | null } {
  const lat = numberOrNull(payload.lat)
  const lon = numberOrNull(payload.lon)
  const age = numberOrNull(payload.locationAgeMs)
  if (age == null) return { lat, lon }
  if (!locationIsFresh({ ageMs: age, accuracyM: numberOrNull(payload.accuracy) })) return { lat: null, lon: null }
  return { lat, lon }
}

function toScan(payload: NativeScan): StoredScan {
  const fix = freshCoordinates(payload)
  return {
    scanId: randomUUID(),
    observedAt: new Date().toISOString(),
    lat: fix.lat,
    lon: fix.lon,
    accuracy: numberOrNull(payload.accuracy),
    altitudeM: numberOrNull(payload.altitudeM),
    verticalAccuracyM: numberOrNull(payload.verticalAccuracyM),
    relativeM: numberOrNull(payload.relativeM),
    speedMps: numberOrNull(payload.speedMps),
    wifiOn: Boolean(payload.wifiOn),
    bluetoothOn: Boolean(payload.bluetoothOn),
    cellOn: Boolean(payload.cellOn),
    networks: Array.isArray(payload.networks) ? payload.networks : [],
    devices: Array.isArray(payload.devices) ? payload.devices : [],
    cells: Array.isArray(payload.cells) ? payload.cells : [],
    interfaceNoise: numberOrNull(payload.interfaceNoise),
    interfaceBand: payload.interfaceBand === '2.4' || payload.interfaceBand === '5' ? payload.interfaceBand : null,
    interfaceChannel: numberOrNull(payload.interfaceChannel),
    ...scannerIdentity(),
    driveId,
    ...(armedSiteId ? { siteId: armedSiteId } : {}),
    ...(armedOrgId ? { orgId: armedOrgId } : {}),
  }
}

interface UploadResult {
  reply: ScanReply | null
  status: number | 'timeout' | 'error' | 'skipped'
}

function postJson(path: string, body: unknown, timeoutMs: number, orgId = ''): Promise<UploadResult> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (result: UploadResult) => {
      if (settled) return
      settled = true
      if (result.reply == null && result.status !== 'skipped') reportAppError(`Scan upload failed (${result.status}).`)
      resolve(result)
    }
    const auth = uploadToken()
    if (!auth) {
      finish({ reply: null, status: 'skipped' })
      return
    }
    let target: URL
    try {
      target = new URL(path, uploadOrigin())
    } catch {
      finish({ reply: null, status: 'error' })
      return
    }
    const payload = Buffer.from(JSON.stringify(body))
    const devCa = localHost(target.hostname) ? readDevCa() : undefined
    const req = httpsRequest({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth}`,
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        ...(orgId ? { 'X-Observer-Org': orgId } : {}),
      },
      rejectUnauthorized: true,
      ...(localHost(target.hostname) ? { servername: 'localhost' } : {}),
      ...(devCa ? { ca: devCa } : {}),
      timeout: timeoutMs,
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        if (res.statusCode !== 200) {
          finish({ reply: null, status: res.statusCode ?? 0 })
          return
        }
        try {
          finish({ reply: JSON.parse(Buffer.concat(chunks).toString('utf8')) as ScanReply, status: 200 })
        } catch {
          finish({ reply: null, status: 'error' })
        }
      })
    })
    req.on('error', () => finish({ reply: null, status: 'error' }))
    req.on('timeout', () => {
      req.destroy()
      finish({ reply: null, status: 'timeout' })
    })
    req.end(payload)
  })
}

function scanBody(scan: StoredScan): Omit<StoredScan, 'uploaded' | 'accountId'> {
  const { uploaded, accountId, ...body } = scan
  void uploaded
  void accountId
  return body
}

function retryableStatus(status: UploadResult['status']): boolean {
  return status === 'timeout' || status === 'error' || (typeof status === 'number' && status >= 500)
}

async function deliverBatches(batches: StoredScan[][], revision: number, orgId: string): Promise<{ ok: boolean; accepted: number }> {
  let accepted = 0
  const queue = [...batches]
  while (queue.length) {
    if (discarding || forceQuit) return { ok: false, accepted }
    const batch = queue.shift()
    if (!batch) break
    const result = await postJson('/api/scans/batch', { scans: batch.map(scanBody) }, 60000, orgId)
    if (!result.reply) {
      const followup = afterUpload(result.status)
      if (followup.parkToken) {
        authParked = true
        clearDrain()
        return { ok: false, accepted }
      }
      if (retryableStatus(result.status) && batch.length > 1) {
        const mid = Math.ceil(batch.length / 2)
        queue.unshift(batch.slice(0, mid), batch.slice(mid))
        continue
      }
      return { ok: false, accepted }
    }
    const synced: string[] = []
    for (const scan of batch) {
      for (const network of scan.networks) {
        const bssid = network.bssid?.trim().toLowerCase()
        if (bssid) synced.push(bssid)
      }
    }
    const wrote = await exclusive(() => {
      if (discarding || store.revision !== revision) return false
      store.markUploaded(batch.map((scan) => scan.scanId))
      store.addSynced(synced)
      return true
    })
    if (wrote) accepted += batch.length
    notifyEvilTwins(result.reply.evilTwins)
    notifyNewAdvertisers(result.reply.newAdvertisers)
    if (!permissionNotice(message)) {
      const left = await exclusive(() => store.pendingCount())
      if (left > 0) {
        message = syncingStatus(left)
        sendToWindow('wardrive:queued', {})
      }
    }
  }
  return { ok: true, accepted }
}

async function flush(): Promise<void> {
  try {
    await store.durableJournal()
  } catch {
    // The journal writer already recorded the disk error. Scans held in memory can still upload.
  }
  if (authParked) {
    const waiting = await exclusive(() => store.pendingCount())
    if (waiting > 0 && !permissionNotice(message)) {
      message = pendingStatus(waiting)
      sendToWindow('wardrive:queued', {})
    }
    return
  }
  if (flushing) {
    flushAgain = true
    return
  }
  flushing = true
  let accepted = 0
  let uploadFailed = false
  try {
    let again = true
    let stalled = ''
    while (again && !forceQuit && !authParked) {
      flushAgain = false
      const pending = await exclusive(() => {
        const batch = store.uploadBodies(SCAN_BATCH_COUNT)
        const auth = uploadToken()
        const chosen = partitionSweeps(scansForToken(batch, accountIdFromToken(auth), store.accountId()), uploadedPicture)
        const skipIds = chosen.skip.map((scan) => scan.scanId).filter(Boolean)
        if (skipIds.length > 0) store.markUploaded(skipIds)
        return {
          items: chosen.upload,
          picture: chosen.picture,
          revision: store.revision,
          waiting: store.pendingCount(),
          more: batch.length === SCAN_BATCH_COUNT,
          head: batch[0]?.scanId ?? '',
        }
      })
      if (pending.waiting > 0 && !permissionNotice(message)) {
        message = pending.items.length > 0 ? syncingStatus(pending.items.length) : pendingStatus(pending.waiting)
        sendToWindow('wardrive:queued', {})
      }
      if (pending.items.length === 0) {
        if (!pending.more || pending.head === stalled) break
        stalled = pending.head
        again = true
        continue
      }
      let failed = false
      for (const group of groupScansByOrg(pending.items)) {
        const batches = packScanBatches(group.scans, (batch) => JSON.stringify({ scans: batch.map(scanBody) }))
        const result = await deliverBatches(batches, pending.revision, group.orgId)
        accepted += result.accepted
        if (!result.ok) {
          failed = true
          break
        }
      }
      if (failed) {
        uploadFailed = true
        break
      }
      uploadedPicture = pending.picture
      stalled = ''
      again = flushAgain || pending.more
    }
  } finally {
    try {
      await store.durableJournal()
    } finally {
      flushing = false
    }
  }
  const pending = await exclusive(() => store.pendingCount())
  if (accepted > 0) {
    const noun = accepted === 1 ? 'scan' : 'scans'
    message = `Synced ${accepted} ${noun}.`
    sendToWindow('wardrive:synced', { count: accepted })
  } else if (pending > 0) {
    message = pendingStatus(pending)
    sendToWindow('wardrive:queued', {})
  }
  applyPeriod()
  const mine = await ownedPending()
  if (mine > 0 && !discarding && !quitting && !authParked) {
    scheduleDrain(uploadFailed ? DRAIN_RETRY_MS : UPLOAD_WINDOW_MS, uploadFailed)
  }
}

async function drainUntilEmpty(): Promise<void> {
  while (!forceQuit && !discarding && uploadToken()) {
    await flush()
    const pending = await ownedPending()
    if (pending === 0 || forceQuit || !uploadToken()) return
    await new Promise((resolve) => setTimeout(resolve, DRAIN_RETRY_MS))
  }
}

async function endDrive(): Promise<void> {
  const driving = running
  if (driving) acceptingFinal = true
  running = false
  if (driving) {
    driveId = null
    promptedLocationStatus = null
  }
  holdAwake(true)
  try {
    if (driving) await captureFinalReading(true)
    await sampleChain
    await store.persist()
    clearDrain()
    await flush()
    const pending = await exclusive(() => store.pendingCount())
    if (driving && pending === 0 && !message.startsWith('Synced')) message = 'Drive is stopped.'
    sendToWindow('wardrive:queued', {})
  } finally {
    acceptingFinal = false
    if (!quitting) holdAwake(false)
  }
}

async function shutdown(): Promise<void> {
  occupancyOn = false
  csi.stop()
  scanner?.stopWatch?.()
  if (stopProbeWatch) await stopProbeWatch()
  releaseHostBlock?.()
  const tokens = [...new Set([rendererToken, token, readSensor().token].filter((value) => value.length > 20))]
  holdAwake(true)
  try {
    await endDrive()
    if (scannerAttached) await captureFinalReading(false)
    await drainUntilEmpty()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
  }
  if (!forceQuit) {
    try {
      await store.persist()
    } catch (error) {
      console.error(error instanceof Error ? error.message : error)
    }
  }
  if (forceQuit) return
  await finishQuit(tokens)
}

async function onNativeScan(payload: NativeScan): Promise<void> {
  if (!running && !acceptingFinal) return
  if (payload.message) message = payload.message
  lastSpeed = numberOrNull(payload.speedMps)
  applyPeriod()
  const networks = (Array.isArray(payload.networks) ? payload.networks : []).flatMap((network) => (
    network.bssid?.trim() ? [{ bssid: network.bssid }] : []
  ))
  const devices = (Array.isArray(payload.devices) ? payload.devices : []).flatMap((device) => {
    if (!device || typeof device !== 'object') return []
    const address = (device as { address?: unknown }).address
    return typeof address === 'string' ? [{ address }] : []
  })
  const fix = freshCoordinates(payload)
  if (!keepSweep({ networks, devices, lat: fix.lat, lon: fix.lon })) {
    maybePromptLocation(message)
    sendToWindow('wardrive:queued', {})
    return
  }
  const pending = await exclusive(() => {
    if (discarding || (!running && !acceptingFinal)) return 0
    const scan = toScan(payload)
    const recorder = store.recorderAccount()
    if (recorder) scan.accountId = recorder
    store.append(scan)
    const count = store.pendingCount()
    if (!permissionNotice(message)) message = syncingStatus(count)
    return count
  })
  maybePromptLocation(message)
  sendToWindow('wardrive:queued', {})
  if (pending > 0) scheduleDrain(UPLOAD_WINDOW_MS)
}

function registerObserverProtocol(): void {
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient('observer', process.execPath, [resolve(process.argv[1])])
    return
  }
  app.setAsDefaultProtocolClient('observer')
}

function authToken(raw: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'observer:') return null
  if (parsed.hostname !== 'auth' || parsed.pathname !== '/verify') return null
  return parsed.searchParams.get('token') || null
}

async function deliverAuth(raw: string): Promise<void> {
  const next = authToken(raw)
  if (!next) return
  const page = livePage(window)
  if (!page || !uiPort) {
    pendingAuth = raw
    return
  }
  // A link that arrives while this app is signed in replaces that session, so
  // the app states that before it signs anyone in.
  if (uploadToken()) {
    let open = false
    try {
      const answer = await dialog.showMessageBox(page, {
        type: 'question',
        buttons: ['Keep the current session', 'Open the link'],
        defaultId: 0,
        cancelId: 0,
        message: 'A sign-in link opens a different account',
        detail: 'This app is already signed in. Opening the link ends that session and signs this app into the account the link belongs to.',
      })
      open = answer.response === 1
    } catch (error) {
      if (!destroyedObject(error)) console.error(errorText(error, 'sign-in link could not be confirmed'))
      open = false
    }
    if (!open) return
  }
  pendingAuth = null
  useLive(page, (live) => live.show())
  const url = `http://127.0.0.1:${uiPort}/auth/verify?token=${encodeURIComponent(next)}`
  try {
    void page.loadURL(url).catch((error: unknown) => {
      if (destroyedObject(error)) return
      console.error(errorText(error, 'auth page failed to load'))
    })
  } catch (error) {
    if (destroyedObject(error)) return
    console.error(errorText(error, 'auth page failed to load'))
  }
}

function registerIpc(): void {
  ipcMain.handle('app:log-recent', () => recentAppLog())
  ipcMain.handle('app:started', () => ({ startedAt: appStartedAt }))
  discardRetiredMacFiles()
  const remoteAccess = createRemoteAccess(() => app.getPath('userData'))
  releaseHostBlock = () => remoteAccess.release()
  remoteAccess.release()
  ipcMain.handle('remote-access:status', () => remoteAccess.status())
  ipcMain.handle('remote-access:update', async (_event, value: unknown) => remoteAccess.update(value))
  ipcMain.handle('remote-access:note', async (_event, options: { connections?: unknown; names?: unknown }) => (
    remoteAccess.note(options?.connections, options?.names)
  ))
  ipcMain.handle('session:set', async (_event, options: { token?: string }) => {
    await acceptRendererToken(typeof options?.token === 'string' ? options.token : '')
  })
  ipcMain.handle('security:scan', async () => {
    if (process.platform !== 'darwin') throw new Error('This Mac is available on macOS.')
    return scanThisMac()
  })
  ipcMain.handle('mac-security:read', async () => {
    if (process.platform !== 'darwin') throw new Error('This Mac is available on macOS.')
    return readMacSecurity()
  })
  ipcMain.handle('mac-security:apply', async () => {
    if (process.platform !== 'darwin') throw new Error('This Mac is available on macOS.')
    return applyMacSecurity()
  })
  ipcMain.handle('owned-lan:catalog', async () => catalogThisLan())
  let decoySession: DecoySession | null = null
  let decoyNames: { stop(): void } | null = null
  let decoyAddress: string | null = null
  function probeStatus() {
    return {
      listening: decoySession?.bound ?? [],
      address: decoyAddress,
      interfaceAddress: currentPrivateLan()?.address ?? null,
    }
  }
  async function stopDecoys(): Promise<void> {
    decoyNames?.stop()
    decoyNames = null
    if (decoySession) await decoySession.stop()
    decoySession = null
    decoyAddress = null
    holdProbeAwake(false)
  }
  stopProbeWatch = stopDecoys
  ipcMain.handle('probes:apply', async (_event, options: { decoys?: unknown }) => {
    const requested = Array.isArray(options?.decoys) ? options.decoys.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const row = item as { profileId?: unknown; name?: unknown }
      if (typeof row.profileId !== 'string') return []
      const name = row.name == null || row.name === '' ? null : typeof row.name === 'string' ? row.name : null
      if (row.name != null && row.name !== '' && typeof row.name !== 'string') return []
      return [{ profileId: row.profileId, name }]
    }).slice(0, 10) : []
    const lan = currentPrivateLan()
    if (!lan) throw new Error('Connect to a private network you own.')
    await stopDecoys()
    decoySession = await startDecoys({ address: lan.address, prefix: lan.prefix, decoys: requested })
    decoyAddress = lan.address
    decoyNames = announceDecoys(
      lan.name,
      announceOnce(decoySession.bound.flatMap((item) => (item.name ? [{ name: item.name, port: item.port, transport: item.transport }] : []))),
    )
    holdProbeAwake(true)
    await remoteAccess.setPorts(decoySession.bound.map((item) => item.port))
    return { listening: decoySession.bound, address: decoyAddress }
  })
  ipcMain.handle('probes:status', () => probeStatus())
  ipcMain.handle('probes:drain', () => decoySession?.drain() ?? [])
  ipcMain.handle('probes:stop', async () => {
    await stopDecoys()
    await remoteAccess.clear()
    return { listening: [] }
  })
  ipcMain.handle('wardrive:arm', async (_event, options: { orgId?: unknown; siteId?: unknown; viewer?: unknown }) => {
    await queueArm(async () => {
      if (options?.viewer === true) {
        if (running) await endDrive()
        viewerPass = true
        armedSiteId = ''
        armedOrgId = ''
        return
      }
      const siteId = typeof options?.siteId === 'string' ? options.siteId.trim() : ''
      const orgId = typeof options?.orgId === 'string' ? options.orgId.trim() : ''
      if (!SITE_ID.test(siteId)) throw new Error('Choose a site before sensing')
      if (orgId && !SITE_ID.test(orgId)) throw new Error('Choose a workspace before sensing')
      if (running && (armedSiteId !== siteId || armedOrgId !== orgId)) await endDrive()
      viewerPass = false
      armedSiteId = siteId
      armedOrgId = orgId
      scanner?.forgetLocation?.()
    })
  })
  ipcMain.handle('wardrive:disarm', async () => {
    await queueArm(async () => {
      if (running) await endDrive()
      viewerPass = false
      armedSiteId = ''
      armedOrgId = ''
    })
  })
  ipcMain.handle('wardrive:start', async (_event, options: { apiUrl?: string; token?: string }) => {
    beginDrive(options?.apiUrl ?? '', options?.token ?? '')
    await store.persist()
  })
  ipcMain.handle('wardrive:keep-status', async () => ({ keep: readSensor().keep }))
  ipcMain.handle('wardrive:keep-set', async (_event, options: { keep?: boolean; apiUrl?: string; token?: string }) => {
    if (options?.keep !== true) {
      writeSensor({ keep: false, apiUrl: '', token: '' })
      return { keep: false }
    }
    const current = readSensor()
    const requested = typeof options.apiUrl === 'string' ? uploadOriginAllowed(options.apiUrl) : null
    if (options.apiUrl && !requested) throw new Error('The upload address is not the Observer.to service.')
    const next = {
      keep: true,
      apiUrl: requested ?? current.apiUrl,
      token: options.token || current.token,
    }
    writeSensor(next)
    return { keep: true }
  })
  ipcMain.handle('wardrive:stop', async () => {
    await endDrive()
  })
  ipcMain.handle('occupancy:start', async (_event, options: { allow?: unknown }) => {
    if (!scanner) throw new Error('The Wi-Fi scanner is unavailable')
    const prefs = readOccupancyPrefs()
    const allow = validAllow(options?.allow ?? prefs.allow)
    prefs.allow = allow
    writeOccupancyPrefs(prefs)
    occupancyOn = true
    if (!scannerAttached) attachScanner()
    let udpError = ''
    try {
      await csi.start(allow, prefs.baselines)
    } catch (error) {
      udpError = error instanceof Error ? error.message : 'UDP 5005 is unavailable'
    }
    return { listening: csi.listening(), allow, udpError }
  })
  ipcMain.handle('occupancy:stop', async () => {
    occupancyOn = false
    csi.stop()
    detachScanner()
    return { listening: false }
  })
  ipcMain.handle('occupancy:allow', async (_event, options: { allow?: unknown }) => {
    const prefs = readOccupancyPrefs()
    prefs.allow = validAllow(options?.allow)
    writeOccupancyPrefs(prefs)
    csi.setAllow(prefs.allow)
    return { allow: prefs.allow }
  })
  ipcMain.handle('occupancy:calibrate', async (_event, options: { nodeId?: unknown }) => {
    if (typeof options?.nodeId !== 'number' || !Number.isInteger(options.nodeId)) throw new Error('node id is invalid')
    csi.calibrate(options.nodeId)
    return { ok: true }
  })
  ipcMain.handle('occupancy:status', async () => ({ listening: csi.listening(), allow: readOccupancyPrefs().allow }))
  ipcMain.handle('occupancy:notify', async (_event, options: { title?: unknown; body?: unknown }) => {
    const title = typeof options?.title === 'string' ? options.title.replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    const body = typeof options?.body === 'string' ? options.body.replace(/\s+/g, ' ').trim().slice(0, 180) : ''
    if (!title || !body) return
    try {
      new Notification({ title, body }).show()
    } catch {
      // A desktop notification is local and optional.
    }
  })
  ipcMain.handle('wardrive:prompt-location', () => {
    focusObserver()
    scanner?.promptLocation()
  })
  ipcMain.handle('wardrive:fresh-fix', async () => {
    if (!scanner?.freshFix) return null
    if (scanner.locationStatus() !== 'granted') {
      focusObserver()
      scanner.promptLocation()
    }
    scanner.requestLocation?.()
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const fix = scanner.freshFix()
      const lat = numberOrNull(fix?.lat)
      const lon = numberOrNull(fix?.lon)
      if (
        lat != null && lon != null
        && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
        && locationIsFresh({ ageMs: numberOrNull(fix?.locationAgeMs), accuracyM: numberOrNull(fix?.accuracy) })
      ) {
        return { lat, lon }
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    return null
  })
  ipcMain.handle('wardrive:status', async () => ({ running, message }))
  ipcMain.handle('wardrive:catalog', async () => exclusive(() => {
    const head = store.head()
    return {
      catalog: store.readCatalog(),
      journal: store.readJournal(),
      epoch: head.epoch,
      cursor: head.cursor,
    }
  }))
  ipcMain.handle('wardrive:journal-since', async (_event, options: { epoch?: unknown; cursor?: unknown }) => {
    const epoch = typeof options?.epoch === 'number' && Number.isFinite(options.epoch) ? Math.trunc(options.epoch) : -1
    const cursor = typeof options?.cursor === 'number' && Number.isFinite(options.cursor) ? options.cursor : -1
    return exclusive(() => store.journalSince(epoch, cursor))
  })
  ipcMain.handle('wardrive:save', async (_event, options: { catalog?: string }) => {
    await exclusive(() => store.saveCatalog(options?.catalog ?? ''))
    await store.persist()
  })
  ipcMain.handle('wardrive:uploaded', async (_event, options: { scanIds?: string }) => {
    const ids = JSON.parse(options?.scanIds || '[]') as string[]
    await exclusive(() => store.markUploaded(Array.isArray(ids) ? ids : []))
    await store.persist()
  })
  ipcMain.handle('wardrive:enqueue', async (_event, options: { scans?: string }) => {
    const scans = JSON.parse(options?.scans || '[]') as StoredScan[]
    await exclusive(() => store.enqueue(Array.isArray(scans) ? scans : []))
    await store.persist()
    sendToWindow('wardrive:queued', {})
    scheduleDrain(0, true)
  })
  ipcMain.handle('wardrive:replace', async (_event, options: { catalog?: string; journal?: string }) => {
    discarding = true
    try {
      await exclusive(() => store.replace(options?.catalog ?? '', options?.journal ?? '[]'))
      await store.persist()
    } finally {
      discarding = false
    }
  })
  ipcMain.handle('wardrive:joined', () => readJoinedNetwork())
  ipcMain.handle('camera:capture', async (_event, options: { seconds?: number }) => {
    const current = loadScanner()
    if (!current?.captureSilent) throw new Error('camera capture is unavailable')
    const seconds = Math.min(15, Math.max(1, Math.round(options?.seconds ?? 8)))
    const json = await new Promise<string>((resolve) => {
      current.captureSilent!(seconds, resolve)
    })
    return clipPayload(JSON.parse(json) as NativeClip, seconds)
  })
  ipcMain.handle('camera:watch', async (_event, options: { seconds?: number }) => {
    const current = loadScanner()
    if (!current?.watchSilent) throw new Error('camera capture is unavailable')
    const seconds = Math.min(15, Math.max(1, Math.round(options?.seconds ?? 8)))
    const json = await new Promise<string>((resolve) => {
      current.watchSilent!(seconds, resolve)
    })
    return clipPayload(JSON.parse(json) as NativeClip, seconds)
  })
  ipcMain.handle('camera:stop', () => {
    loadScanner()?.stopWatch?.()
    return { ok: true }
  })
  ipcMain.handle('camera:remember', (_event, options: { workspaceId?: unknown; clipId?: unknown }) => {
    const workspaceId = typeof options?.workspaceId === 'string' ? options.workspaceId : ''
    const clipId = typeof options?.clipId === 'string' ? options.clipId : ''
    const file = ownedClipFile(workspaceId, clipId)
    if (!file || !pendingClipPath || !insideSilent(pendingClipPath)) throw new Error('clip could not be kept')
    mkdirSync(resolve(silentRoot(), workspaceId), { recursive: true })
    renameSync(pendingClipPath, file)
    pendingClipPath = null
    return { ok: true }
  })
  ipcMain.handle('camera:forget', (_event, options: { workspaceId?: unknown; clipId?: unknown }) => {
    const workspaceId = typeof options?.workspaceId === 'string' ? options.workspaceId : ''
    const clipId = typeof options?.clipId === 'string' ? options.clipId : ''
    const file = ownedClipFile(workspaceId, clipId)
    if (!file) throw new Error('clip is invalid')
    rmSync(file, { force: true })
    return { ok: true }
  })
  ipcMain.handle('camera:discard', () => {
    discardPendingFile()
    return { ok: true }
  })
  ipcMain.handle('camera:local-ids', (_event, workspaceId: unknown) => ({
    ids: listLocalClips(typeof workspaceId === 'string' ? workspaceId : ''),
  }))
  ipcMain.handle('wardrive:api-origin', () => apiOrigin())
  ipcMain.handle('wardrive:clear', async () => {
    running = false
    acceptingFinal = false
    promptedLocationStatus = null
    message = 'Drive is stopped.'
    holdAwake(false)
    discarding = true
    scanner?.stop()
    scannerAttached = false
    clearDrain()
    try {
      while (flushing) {
        flushAgain = false
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await sampleChain
      uploadedPicture = null
      await exclusive(() => store.clear())
      await store.persist()
      discardRetiredMacFiles()
    } finally {
      discarding = false
      clearDrain()
    }
  })
}

function windowIcon() {
  const path = join(app.getAppPath(), 'build', 'icon.png')
  if (!existsSync(path)) return undefined
  const image = nativeImage.createFromPath(path)
  return image.isEmpty() ? undefined : image
}

async function openWindow(): Promise<void> {
  const directory = app.getPath('userData')
  mkdirSync(directory, { recursive: true })
  store = new CatalogStore(join(directory, 'catalog.json'), join(directory, 'journal.json'))
  scanner = loadScanner()
  const origin = apiOrigin()
  const hostname = new URL(origin).hostname
  const devCa = localHost(hostname) ? readDevCa() : undefined
  const agent = new Agent({
    rejectUnauthorized: true,
    ...(localHost(hostname) ? { servername: 'localhost' } : {}),
    ...(devCa ? { ca: devCa } : {}),
  })
  apiAgent = agent
  const ui = await listen(join(app.getAppPath(), 'dist'), origin, agent)
  serverClose = ui.close
  uiPort = ui.port
  const icon = windowIcon()
  if (icon && process.platform === 'darwin') app.dock?.setIcon(icon)
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Observer.to',
    backgroundColor: '#F3F1EC',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  setAppLogSink((entry) => {
    sendToWindow('app:log', entry)
  })
  const page = window
  const shellOrigin = `http://127.0.0.1:${ui.port}`
  page.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  page.webContents.on('will-navigate', (event, url) => {
    if (url === shellOrigin || url.startsWith(`${shellOrigin}/`)) return
    event.preventDefault()
  })
  page.on('closed', () => {
    if (window === page) window = null
  })
  page.on('close', (event) => {
    if (running && !quitting) {
      event.preventDefault()
      useLive(page, (live) => live.hide())
    }
  })
  const opening = pendingAuth
  pendingAuth = null
  const token = opening ? authToken(opening) : null
  await page.loadURL(token
    ? `http://127.0.0.1:${ui.port}/auth/verify?token=${encodeURIComponent(token)}`
    : `http://127.0.0.1:${ui.port}/`)
}

registerObserverProtocol()

app.on('open-url', (event, url) => {
  event.preventDefault()
  void deliverAuth(url)
})

app.whenReady().then(() => {
  registerIpc()
  return openWindow()
}).catch((error: unknown) => {
  console.error(errorText(error, 'The app could not open.'))
  app.quit()
})

app.on('activate', () => {
  useLive(window, (page) => page.show())
})

app.on('window-all-closed', () => {
  if (!running) app.quit()
})

app.on('before-quit', (event) => {
  if (allowQuit) return
  if (endingSession) {
    forceQuit = true
    allowQuit = true
    return
  }
  event.preventDefault()
  endingSession = true
  quitting = true
  void shutdown()
})
