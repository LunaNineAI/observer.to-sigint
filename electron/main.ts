import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Agent } from 'node:https'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'
import { request as httpsRequest } from 'node:https'
import { app, BrowserWindow, ipcMain, nativeImage, Notification, powerSaveBlocker } from 'electron'
import { CatalogStore, type StoredScan } from './catalog'
import { bindBaselineFiles, discardBaselineFile } from './baseline'
import { clearStoredConnections, readSecureConnections, readStoredConnections, reviewStoredConnections } from './connections'
import { scanThisMac } from './hostScan'
import { applyMacSecurity, readMacSecurity } from './macSecurity'
import { catalogLocalSubnet, localDeviceDetails } from './ownedNetwork'
import {
  allowProcessName,
  clearStoredProcesses,
  collectProcesses,
  dismissStoredProcess,
  readLoggingChoice,
  readProcessSnapshot,
  saveAllowlist,
  writeLoggingChoice,
  type ProcessFiles,
} from './processes'
import { listen } from './server'
import type { ProcessAlert } from '../shared/processCatalog.js'

const require = createRequire(__filename)
const CLOUD_API = 'https://observer.to'
const LOCAL_API = 'https://127.0.0.1:9453'
const MIN_PERIOD_MS = 30_000
const V_SLOW = 0.82
const V_MAX = 44.704
const PROCESS_POLL_MS = 2_000

interface ScannerModule {
  start(callback: (json: string) => void): void
  stop(): void
  setPeriod(ms: number): void
  promptLocation(): void
  locationStatus(): string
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
  wifiOn?: boolean
  bluetoothOn?: boolean
  cellOn?: boolean
  networks?: { bssid?: string; rssi?: number }[]
  devices?: unknown[]
  cells?: unknown[]
}

interface ScanReply {
  radiusM?: number
  evilTwins?: { site?: string; ssid?: string; bssid?: string }[]
}

let window: BrowserWindow | null = null
let uiPort = 0
let pendingAuth: string | null = null
let store: CatalogStore
let scanner: ScannerModule | null = null
let running = false
let quitting = false
let sleepBlocker = -1
let message = 'Drive is stopped.'
let apiUrl = ''
let token = ''
let radiusM = 91.4
let lastSpeed: number | null = null
let flushing = false
let flushAgain = false
let discarding = false
let chain = Promise.resolve()
let serverClose: (() => Promise<void>) | null = null
let promptedLocationStatus: string | null = null
let driveId: string | null = null
let processTimer: ReturnType<typeof setInterval> | null = null
let processPollBusy = false

interface SensorPrefs {
  keep: boolean
  apiUrl: string
  token: string
}

function sensorFile(): string {
  return join(app.getPath('userData'), 'sensor.json')
}

function readSensor(): SensorPrefs {
  try {
    const saved = JSON.parse(readFileSync(sensorFile(), 'utf8')) as { keep?: unknown; apiUrl?: unknown; token?: unknown }
    return {
      keep: saved.keep === true,
      apiUrl: typeof saved.apiUrl === 'string' ? saved.apiUrl : '',
      token: typeof saved.token === 'string' ? saved.token : '',
    }
  } catch {
    return { keep: false, apiUrl: '', token: '' }
  }
}

function writeSensor(prefs: SensorPrefs): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(sensorFile(), JSON.stringify(prefs))
}

function beginDrive(nextUrl: string, nextToken: string): void {
  if (!nextUrl.startsWith('https://')) throw new Error('apiUrl must be https')
  if (!scanner) throw new Error('The Wi-Fi scanner is unavailable')
  apiUrl = nextUrl
  token = nextToken
  promptedLocationStatus = null
  running = true
  driveId = randomUUID()
  radiusM = 91.4
  lastSpeed = null
  message = 'Scanning nearby networks.'
  holdAwake(true)
  scanner.stop()
  scanner.start((json) => {
    void onNativeScan(json)
  })
  const prefs = readSensor()
  if (prefs.keep) writeSensor({ keep: true, apiUrl: nextUrl, token: nextToken })
}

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

function notifyProcessAlerts(alerts: ProcessAlert[]): void {
  const first = alerts[0]
  if (!first) return
  const title = alerts.length === 1
    ? (first.reason === 'changed' ? `${first.name} no longer matches the baseline` : `New process: ${first.name}`)
    : `${alerts.length} processes are outside the baseline`
  const body = alerts.length === 1 ? first.path : alerts.slice(0, 4).map((item) => item.name).join(', ')
  try {
    const note = new Notification({ title, body })
    note.on('click', () => focusObserver())
    note.show()
  } catch {
    // A desktop notification is local and optional.
  }
  focusObserver()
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

function loadScanner(): ScannerModule | null {
  try {
    return require(scannerPath()) as ScannerModule
  } catch (error) {
    console.error('scanner addon unavailable', error instanceof Error ? error.message : error)
    return null
  }
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function periodFor(radius: number, speedMps: number | null): number {
  const speed = speedMps == null ? V_MAX : Math.min(V_MAX, Math.max(V_SLOW, speedMps))
  return Math.max((2 * radius / speed) * 1000, MIN_PERIOD_MS)
}

function applyPeriod(): void {
  scanner?.setPeriod(Math.round(periodFor(radiusM, lastSpeed)))
}

function holdAwake(active: boolean): void {
  if (active) {
    if (!powerSaveBlocker.isStarted(sleepBlocker)) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension')
    return
  }
  if (powerSaveBlocker.isStarted(sleepBlocker)) powerSaveBlocker.stop(sleepBlocker)
  sleepBlocker = -1
}

function waitingStatus(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  const pronoun = count === 1 ? 'It' : 'They'
  return `${count} ${noun} on this Mac. ${pronoun} will sync when a saved network is in range.`
}

function ownedPrefsPath(): string {
  return join(app.getPath('userData'), 'owned-prefs.json')
}

function secureLinksPath(): string {
  return join(app.getPath('userData'), 'secure-links.json')
}

function connectionsPath(): string {
  return join(app.getPath('userData'), 'connections.json')
}

function processFileSet(): ProcessFiles {
  const directory = app.getPath('userData')
  return {
    catalog: join(directory, 'processes.json'),
    allowlist: join(directory, 'allowlist.md'),
    logging: join(directory, 'process-logging.json'),
  }
}

function bindProcessBaseline(): void {
  const directory = app.getPath('userData')
  bindBaselineFiles({
    processes: join(directory, 'processes.json'),
    connections: connectionsPath(),
    baseline: join(directory, 'baseline.md'),
  })
}

function startProcessPoller(): void {
  if (processTimer) return
  void pollMacProcesses()
  processTimer = setInterval(() => {
    void pollMacProcesses()
  }, PROCESS_POLL_MS)
}

function stopProcessPoller(): void {
  if (!processTimer) return
  clearInterval(processTimer)
  processTimer = null
}

async function pollMacProcesses(): Promise<void> {
  if (processPollBusy) return
  const files = processFileSet()
  if (!readLoggingChoice(files.logging).allowed) return
  processPollBusy = true
  try {
    const result = await collectProcesses(files, () => readLoggingChoice(files.logging).allowed)
    if (result.alerts.length > 0) notifyProcessAlerts(result.alerts)
    window?.webContents.send('processes:snapshot', result.snapshot)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The process table could not be read.'
    window?.webContents.send('processes:snapshot', { ...readProcessSnapshot(files), error: message })
  } finally {
    processPollBusy = false
  }
}

function readSecureChoice(): { allowed: boolean } {
  try {
    const value = JSON.parse(readFileSync(secureLinksPath(), 'utf8')) as { allowed?: unknown }
    return { allowed: value.allowed === true }
  } catch {
    return { allowed: false }
  }
}

function writeSecureChoice(allowed: boolean): { allowed: boolean } {
  const directory = app.getPath('userData')
  mkdirSync(directory, { recursive: true })
  const choice = { allowed: allowed === true }
  writeFileSync(secureLinksPath(), JSON.stringify(choice))
  return choice
}

function readOwnedChoice(): { addresses: boolean; details: boolean } | null {
  try {
    const value = JSON.parse(readFileSync(ownedPrefsPath(), 'utf8')) as { addresses?: unknown; details?: unknown }
    const addresses = value.addresses === true
    return { addresses, details: addresses && value.details === true }
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    if (code === 'ENOENT') return null
    return { addresses: false, details: false }
  }
}

function writeOwnedChoice(options: { addresses?: boolean; details?: boolean }): { addresses: boolean; details: boolean } {
  const addresses = options?.addresses === true
  const details = addresses && options?.details === true
  const directory = app.getPath('userData')
  mkdirSync(directory, { recursive: true })
  const choice = { addresses, details }
  writeFileSync(ownedPrefsPath(), JSON.stringify(choice))
  return choice
}

function permissionNotice(text: string | undefined): boolean {
  if (!text) return false
  return text.includes('Allow Location') || text.includes('Allow Bluetooth')
}

function focusObserver(): void {
  window?.show()
  window?.focus()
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

function hearsSaved(networks: { bssid?: string }[], saved: string[]): boolean {
  if (!saved.length) return false
  const known = new Set(saved)
  return networks.some((network) => {
    const bssid = network.bssid?.trim().toLowerCase()
    return Boolean(bssid && known.has(bssid))
  })
}

function toScan(payload: NativeScan): StoredScan {
  return {
    scanId: randomUUID(),
    observedAt: new Date().toISOString(),
    lat: numberOrNull(payload.lat),
    lon: numberOrNull(payload.lon),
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
    ...scannerIdentity(),
    driveId,
  }
}

function postScan(scan: StoredScan): Promise<ScanReply | null> {
  const { uploaded, ...body } = scan
  void uploaded
  return new Promise((resolve) => {
    if (!token) {
      resolve(null)
      return
    }
    let target: URL
    try {
      target = new URL('/api/scans', apiUrl)
    } catch {
      resolve(null)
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
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
      rejectUnauthorized: true,
      ...(localHost(target.hostname) ? { servername: 'localhost' } : {}),
      ...(devCa ? { ca: devCa } : {}),
      timeout: 15000,
    }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        if (res.statusCode !== 200) {
          resolve(null)
          return
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as ScanReply)
        } catch {
          resolve(null)
        }
      })
    })
    req.on('error', () => resolve(null))
    req.on('timeout', () => {
      req.destroy()
      resolve(null)
    })
    req.end(payload)
  })
}

async function flush(): Promise<void> {
  if (flushing) {
    flushAgain = true
    return
  }
  flushing = true
  let accepted = 0
  try {
    let again = true
    while (again) {
      flushAgain = false
      const pending = await exclusive(() => ({ items: store.unuploaded(), revision: store.revision }))
      const uploadedIds: string[] = []
      const synced: string[] = []
      let failed = false
      for (const scan of pending.items) {
        if (discarding) {
          failed = true
          break
        }
        const response = await postScan(scan)
        if (!response) {
          failed = true
          break
        }
        uploadedIds.push(scan.scanId)
        for (const network of scan.networks) {
          const bssid = network.bssid?.trim().toLowerCase()
          if (bssid) synced.push(bssid)
        }
        if (typeof response.radiusM === 'number' && response.radiusM > 0) radiusM = response.radiusM
        notifyEvilTwins(response.evilTwins)
      }
      if (uploadedIds.length) {
        const wrote = await exclusive(() => {
          if (discarding || store.revision !== pending.revision) return false
          store.markUploaded(uploadedIds)
          store.addSynced(synced)
          return true
        })
        if (wrote) accepted += uploadedIds.length
      }
      if (failed) break
      again = flushAgain
    }
  } finally {
    flushing = false
  }
  if (accepted > 0) {
    const noun = accepted === 1 ? 'scan' : 'scans'
    message = `Synced ${accepted} ${noun}.`
    window?.webContents.send('wardrive:synced', { count: accepted })
  } else {
    const pending = await exclusive(() => store.unuploaded().length)
    if (pending > 0) message = waitingStatus(pending)
  }
  applyPeriod()
}

async function onNativeScan(json: string): Promise<void> {
  if (!running) return
  let payload: NativeScan
  try {
    payload = JSON.parse(json) as NativeScan
  } catch {
    return
  }
  if (payload.message) message = payload.message
  lastSpeed = numberOrNull(payload.speedMps)
  applyPeriod()
  const networks = (Array.isArray(payload.networks) ? payload.networks : []).filter((network) => network.bssid?.trim())
  if (!networks.length) {
    maybePromptLocation(message)
    window?.webContents.send('wardrive:queued', {})
    return
  }
  const saved = await exclusive(() => {
    if (!running || discarding) return false
    const scan = toScan(payload)
    store.append(scan)
    const heard = hearsSaved(networks, store.syncedBssids())
    if (!heard && !permissionNotice(message)) message = waitingStatus(store.unuploaded().length)
    return heard
  })
  maybePromptLocation(message)
  window?.webContents.send('wardrive:queued', {})
  if (saved) await flush()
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

function deliverAuth(raw: string): void {
  const token = authToken(raw)
  if (!token) return
  if (!window || !uiPort) {
    pendingAuth = raw
    return
  }
  pendingAuth = null
  window.show()
  void window.loadURL(`http://127.0.0.1:${uiPort}/auth/verify?token=${encodeURIComponent(token)}`)
}

function registerIpc(): void {
  bindProcessBaseline()
  if (readLoggingChoice(processFileSet().logging).allowed) startProcessPoller()
  ipcMain.handle('security:scan', async () => scanThisMac())
  ipcMain.handle('mac-security:read', async () => readMacSecurity())
  ipcMain.handle('mac-security:apply', async () => applyMacSecurity())
  ipcMain.handle('wardrive:start', async (_event, options: { apiUrl?: string; token?: string }) => {
    beginDrive(options?.apiUrl ?? '', options?.token ?? '')
  })
  ipcMain.handle('wardrive:keep-status', async () => ({ keep: readSensor().keep }))
  ipcMain.handle('wardrive:keep-set', async (_event, options: { keep?: boolean; apiUrl?: string; token?: string }) => {
    if (options?.keep !== true) {
      writeSensor({ keep: false, apiUrl: '', token: '' })
      return { keep: false }
    }
    const current = readSensor()
    const next = {
      keep: true,
      apiUrl: options.apiUrl?.startsWith('https://') ? options.apiUrl : current.apiUrl,
      token: options.token || current.token,
    }
    writeSensor(next)
    return { keep: true }
  })
  ipcMain.handle('wardrive:stop', async () => {
    running = false
    driveId = null
    promptedLocationStatus = null
    message = 'Drive is stopped.'
    holdAwake(false)
    scanner?.stop()
  })
  ipcMain.handle('wardrive:prompt-location', () => {
    focusObserver()
    scanner?.promptLocation()
  })
  ipcMain.handle('wardrive:status', async () => ({ running, message }))
  ipcMain.handle('wardrive:catalog', async () => exclusive(() => ({
    catalog: store.readCatalog(),
    journal: store.readJournal(),
  })))
  ipcMain.handle('wardrive:save', async (_event, options: { catalog?: string }) => {
    await exclusive(() => store.saveCatalog(options?.catalog ?? ''))
  })
  ipcMain.handle('wardrive:uploaded', async (_event, options: { scanIds?: string }) => {
    const ids = JSON.parse(options?.scanIds || '[]') as string[]
    await exclusive(() => store.markUploaded(Array.isArray(ids) ? ids : []))
  })
  ipcMain.handle('wardrive:enqueue', async (_event, options: { scans?: string }) => {
    const scans = JSON.parse(options?.scans || '[]') as StoredScan[]
    await exclusive(() => store.enqueue(Array.isArray(scans) ? scans : []))
    window?.webContents.send('wardrive:queued', {})
  })
  ipcMain.handle('wardrive:replace', async (_event, options: { catalog?: string; journal?: string }) => {
    discarding = true
    try {
      await exclusive(() => store.replace(options?.catalog ?? '', options?.journal ?? '[]'))
    } finally {
      discarding = false
    }
  })
  ipcMain.handle('wardrive:subnet', async (_event, options: { consent?: boolean }) => {
    if (options?.consent !== true) throw new Error('Cataloging IP addresses stays off until you allow it for a network you own.')
    return catalogLocalSubnet()
  })
  ipcMain.handle('wardrive:details', async (_event, options: { consent?: boolean; browser?: string }) => {
    if (options?.consent !== true) throw new Error('Device details stay off until you allow them for a network you own.')
    return localDeviceDetails(options?.browser ?? '')
  })
  ipcMain.handle('wardrive:api-origin', () => apiOrigin())
  ipcMain.handle('wardrive:owned-get', () => readOwnedChoice())
  ipcMain.handle('wardrive:owned-set', (_event, options: { addresses?: boolean; details?: boolean }) => writeOwnedChoice(options ?? {}))
  ipcMain.handle('wardrive:owned-clear', () => {
    rmSync(ownedPrefsPath(), { force: true })
  })
  ipcMain.handle('wardrive:secure-get', () => readSecureChoice())
  ipcMain.handle('wardrive:secure-set', (_event, options: { allowed?: boolean }) => writeSecureChoice(options?.allowed === true))
  ipcMain.handle('wardrive:connections', async (_event, options: { consent?: boolean }) => {
    if (options?.consent !== true) throw new Error('Connection listing stays off until you allow it on this Mac.')
    return readSecureConnections(connectionsPath(), () => readSecureChoice().allowed)
  })
  ipcMain.handle('wardrive:connections-catalog', () => readStoredConnections(connectionsPath()))
  ipcMain.handle('wardrive:connections-review', () => reviewStoredConnections(connectionsPath()))
  ipcMain.handle('wardrive:connections-clear', () => clearStoredConnections(connectionsPath()))
  ipcMain.handle('wardrive:clear', async () => {
    running = false
    promptedLocationStatus = null
    message = 'Drive is stopped.'
    holdAwake(false)
    scanner?.stop()
    discarding = true
    try {
      while (flushing) {
        flushAgain = false
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      await exclusive(() => store.clear())
      await clearStoredConnections(connectionsPath())
      await clearStoredProcesses(processFileSet())
      discardBaselineFile()
    } finally {
      discarding = false
    }
  })
  ipcMain.handle('processes:get', () => readProcessSnapshot(processFileSet()))
  ipcMain.handle('processes:set-allowed', (_event, options: { allowed?: boolean }) => {
    const choice = writeLoggingChoice(processFileSet().logging, options?.allowed === true)
    if (choice.allowed) startProcessPoller()
    else stopProcessPoller()
    return choice
  })
  ipcMain.handle('processes:allow-set', (_event, options: { text?: string }) => saveAllowlist(processFileSet(), options?.text ?? ''))
  ipcMain.handle('processes:allow-name', (_event, options: { name?: string }) => allowProcessName(processFileSet(), options?.name ?? ''))
  ipcMain.handle('processes:dismiss', (_event, options: { path?: string; fingerprint?: string }) => (
    dismissStoredProcess(processFileSet(), options?.path ?? '', options?.fingerprint ?? '')
  ))
  ipcMain.handle('processes:clear', () => clearStoredProcesses(processFileSet()))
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
  const ui = await listen(join(app.getAppPath(), 'dist'), origin, agent)
  serverClose = ui.close
  uiPort = ui.port
  const icon = windowIcon()
  if (icon && process.platform === 'darwin') app.dock?.setIcon(icon)
  window = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Observer.to',
    backgroundColor: '#111214',
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  window.on('close', (event) => {
    if (running && !quitting) {
      event.preventDefault()
      window?.hide()
    }
  })
  const opening = pendingAuth
  pendingAuth = null
  const token = opening ? authToken(opening) : null
  await window.loadURL(token
    ? `http://127.0.0.1:${ui.port}/auth/verify?token=${encodeURIComponent(token)}`
    : `http://127.0.0.1:${ui.port}/`)
  const sensing = readSensor()
  if (sensing.keep && sensing.apiUrl && sensing.token) {
    try {
      beginDrive(sensing.apiUrl, sensing.token)
    } catch (error) {
      console.error(error instanceof Error ? error.message : error)
    }
  }
}

registerObserverProtocol()

app.on('open-url', (event, url) => {
  event.preventDefault()
  deliverAuth(url)
})

app.whenReady().then(() => {
  registerIpc()
  return openWindow()
}).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  app.quit()
})

app.on('activate', () => {
  window?.show()
})

app.on('window-all-closed', () => {
  if (!running) app.quit()
})

app.on('before-quit', () => {
  quitting = true
  running = false
  holdAwake(false)
  stopProcessPoller()
  scanner?.stop()
  void serverClose?.()
})
