import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Agent } from 'node:https'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'
import { request as httpsRequest } from 'node:https'
import { app, BrowserWindow, ipcMain, nativeImage, Notification, powerSaveBlocker } from 'electron'
import { heardRadios, sweepFromNative } from '../shared/channel.js'
import { scanPeriodFor } from '../shared/dwell.js'
import { packScanBatches } from '../shared/scanBatch.js'
import { CatalogStore, type StoredScan } from './catalog'
import { scanThisMac } from './hostScan'
import { CsiListener, validAllow } from './occupancy'
import { applyMacSecurity, readMacSecurity } from './macSecurity'
import { catalogLocalSubnet, localDeviceDetails } from './ownedNetwork'
import { listen } from './server'

const require = createRequire(__filename)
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
]

interface ScannerModule {
  start(callback: (json: string) => void): void
  stop(): void
  setPeriod(ms: number): void
  promptLocation(): void
  locationStatus(): string
  joinedNetwork?: () => { ssid?: string; bssid?: string } | null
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
  evilTwins?: { site?: string; ssid?: string; bssid?: string }[]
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
let message = 'Drive is stopped.'
let apiUrl = ''
let token = ''
let lastSpeed: number | null = null
let flushing = false
let flushAgain = false
let discarding = false
let chain = Promise.resolve()
let serverClose: (() => Promise<void>) | null = null
let apiAgent: Agent | null = null
let rendererToken = ''
let endingSession = false
let promptedLocationStatus: string | null = null
let driveId: string | null = null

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

async function clearRendererSession(): Promise<void> {
  rendererToken = ''
  const page = window
  if (!page || page.isDestroyed()) return
  await page.webContents.executeJavaScript('localStorage.removeItem("observer.session")').catch(() => undefined)
}

async function finishQuit(tokens: string[]): Promise<void> {
  await Promise.race([
    Promise.all(tokens.map((token) => revokeRemote(token).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : 'session revoke failed')
    }))),
    new Promise((resolve) => setTimeout(resolve, 4000)),
  ])
  clearSavedDriveToken()
  await clearRendererSession()
  app.quit()
}

function beginDrive(nextUrl: string, nextToken: string): void {
  if (!nextUrl.startsWith('https://')) throw new Error('apiUrl must be https')
  if (!scanner) throw new Error('The Wi-Fi scanner is unavailable')
  apiUrl = nextUrl
  token = nextToken
  promptedLocationStatus = null
  running = true
  driveId = randomUUID()
  lastSpeed = null
  message = 'Scanning nearby networks.'
  holdAwake(true)
  attachScanner()
  const prefs = readSensor()
  if (prefs.keep) writeSensor({ keep: true, apiUrl: nextUrl, token: nextToken })
}

function onScannerJson(json: string): void {
  if (occupancyOn) publishSweep(json)
  if (running) void onNativeScan(json)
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

function publishSweep(json: string): void {
  let payload: unknown
  try {
    payload = JSON.parse(json) as unknown
  } catch {
    return
  }
  window?.webContents.send('occupancy:sweep', {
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
    window?.webContents.send('occupancy:node', frame)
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

function readJoinedNetwork(): { ssid: string; bssid: string } | null {
  const current = scanner ?? loadScanner()
  if (!current?.joinedNetwork) return null
  try {
    const joined = current.joinedNetwork()
    const ssid = typeof joined?.ssid === 'string' ? joined.ssid : ''
    const bssid = typeof joined?.bssid === 'string' ? joined.bssid : ''
    if (!ssid && !bssid) return null
    return { ssid, bssid }
  } catch {
    return null
  }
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

function pendingStatus(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  return `${count} ${noun} on this Mac still waiting to sync.`
}

function syncingStatus(count: number): string {
  const noun = count === 1 ? 'scan' : 'scans'
  return `Syncing. ${count} ${noun} still waiting.`
}

function ownedPrefsPath(): string {
  return join(app.getPath('userData'), 'owned-prefs.json')
}

function discardRetiredMacFiles(): void {
  const directory = app.getPath('userData')
  for (const name of RETIRED_MAC_FILES) rmSync(join(directory, name), { force: true })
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

function postJson(path: string, body: unknown, timeoutMs: number): Promise<ScanReply | null> {
  return new Promise((resolve) => {
    if (!token) {
      resolve(null)
      return
    }
    let target: URL
    try {
      target = new URL(path, apiUrl)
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
      timeout: timeoutMs,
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

function scanBody(scan: StoredScan): Omit<StoredScan, 'uploaded'> {
  const { uploaded, ...body } = scan
  void uploaded
  return body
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
      if (pending.items.length > 0 && !permissionNotice(message)) {
        message = syncingStatus(pending.items.length)
        window?.webContents.send('wardrive:queued', {})
      }
      const batches = packScanBatches(pending.items, (batch) => JSON.stringify({ scans: batch.map(scanBody) }))
      for (const batch of batches) {
        if (discarding) {
          failed = true
          break
        }
        const response = await postJson('/api/scans/batch', { scans: batch.map(scanBody) }, 60000)
        if (!response) {
          failed = true
          break
        }
        for (const scan of batch) {
          uploadedIds.push(scan.scanId)
          for (const network of scan.networks) {
            const bssid = network.bssid?.trim().toLowerCase()
            if (bssid) synced.push(bssid)
          }
        }
        notifyEvilTwins(response.evilTwins)
        const left = pending.items.length - uploadedIds.length
        if (left > 0 && !permissionNotice(message)) {
          message = syncingStatus(left)
          window?.webContents.send('wardrive:queued', {})
        }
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
    if (pending > 0) message = pendingStatus(pending)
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
  const pending = await exclusive(() => {
    if (!running || discarding) return 0
    const scan = toScan(payload)
    store.append(scan)
    const count = store.unuploaded().length
    if (!permissionNotice(message)) message = syncingStatus(count)
    return count
  })
  maybePromptLocation(message)
  window?.webContents.send('wardrive:queued', {})
  if (pending > 0) await flush()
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
  discardRetiredMacFiles()
  ipcMain.handle('session:set', (_event, options: { token?: string }) => {
    rendererToken = typeof options?.token === 'string' ? options.token : ''
  })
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
    detachScanner()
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
  ipcMain.handle('wardrive:joined', () => readJoinedNetwork())
  ipcMain.handle('wardrive:api-origin', () => apiOrigin())
  ipcMain.handle('wardrive:owned-get', () => readOwnedChoice())
  ipcMain.handle('wardrive:owned-set', (_event, options: { addresses?: boolean; details?: boolean }) => writeOwnedChoice(options ?? {}))
  ipcMain.handle('wardrive:owned-clear', () => {
    rmSync(ownedPrefsPath(), { force: true })
  })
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
      discardRetiredMacFiles()
    } finally {
      discarding = false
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

app.on('before-quit', (event) => {
  if (!endingSession) {
    const tokens = [...new Set([rendererToken, readSensor().token].filter((token) => token.length > 20))]
    quitting = true
    running = false
    occupancyOn = false
    holdAwake(false)
    csi.stop()
    scanner?.stop()
    if (tokens.length > 0 || window) {
      event.preventDefault()
      endingSession = true
      void finishQuit(tokens)
      return
    }
    clearSavedDriveToken()
  }
  quitting = true
  running = false
  occupancyOn = false
  holdAwake(false)
  csi.stop()
  scanner?.stop()
  void serverClose?.()
})
