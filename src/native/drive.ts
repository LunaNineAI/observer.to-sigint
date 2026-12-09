import { Capacitor, WebPlugin, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { JournalScan, LocalCatalog } from '../../shared/catalog'

export interface DriveStatus {
  running: boolean
  message: string
}

export interface LocalCatalogFile {
  catalog: string
  journal: string
  epoch?: number
  cursor?: number
}

export interface JournalSinceResult {
  reset: boolean
  epoch: number
  cursor: number
  waiting: number
  scans: JournalScan[]
  catalog?: string
  journal?: string
}

export interface SilentClip {
  seconds: number
  videoBase64: string
  stillBase64: string
  seenAtMs: number[]
  plateText: string[]
}

interface WardrivePlugin {
  armSite(options: { orgId?: string; siteId?: string; viewer?: boolean }): Promise<void>
  disarmSite(): Promise<void>
  startDrive(options: { apiUrl: string; token: string }): Promise<void>
  stopDrive(): Promise<void>
  setSession(options: { token: string }): Promise<void>
  setKeep(options: { keep: boolean; apiUrl: string; token: string }): Promise<{ keep: boolean }>
  keepStatus(): Promise<{ keep: boolean }>
  setOffsite(options: { on: boolean }): Promise<{ on: boolean }>
  offsiteStatus(): Promise<{ on: boolean }>
  getStatus(): Promise<DriveStatus>
  getLocalCatalog(): Promise<LocalCatalogFile>
  journalSince(options: { epoch: number; cursor: number }): Promise<JournalSinceResult>
  saveLocalCatalog(options: { catalog: string }): Promise<void>
  markUploaded(options: { scanIds: string }): Promise<void>
  enqueue(options: { scans: string }): Promise<void>
  clearLocal(): Promise<void>
  replaceLocal(options: { catalog: string; journal: string }): Promise<void>
  apiOrigin(): Promise<string>
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  freshFix(): Promise<{ lat?: number; lon?: number } | null>
  captureSilent(options: { seconds: number }): Promise<SilentClip>
  watchSilent(options: { seconds: number }): Promise<SilentClip>
  stopWatch(): Promise<void>
  rememberClip(options: { workspaceId: string; clipId: string }): Promise<void>
  forgetClip(options: { workspaceId: string; clipId: string }): Promise<void>
  discardPendingClip(): Promise<void>
  localClipIds(options: { workspaceId: string }): Promise<{ ids: string[] }>
  addListener(eventName: 'scanQueued', listenerFunc: () => void): Promise<PluginListenerHandle>
  addListener(eventName: 'scansSynced', listenerFunc: (event: { count: number }) => void): Promise<PluginListenerHandle>
}

class WardriveWeb extends WebPlugin implements WardrivePlugin {
  private running = false
  private catalog = ''
  private journal = '[]'
  private epoch = 0
  private cursor = 0
  private cursorOf = new Map<string, number>()

  async captureSilent(_options: { seconds: number }): Promise<SilentClip> {
    throw new Error('camera capture is available on the Mac and Android apps')
  }

  async watchSilent(_options: { seconds: number }): Promise<SilentClip> {
    throw new Error('camera capture is available on the Mac and Android apps')
  }

  async stopWatch(): Promise<void> {
    return undefined
  }

  async rememberClip(_options: { workspaceId: string; clipId: string }): Promise<void> {
    return undefined
  }

  async forgetClip(_options: { workspaceId: string; clipId: string }): Promise<void> {
    return undefined
  }

  async discardPendingClip(): Promise<void> {
    return undefined
  }

  async localClipIds(_options: { workspaceId: string }): Promise<{ ids: string[] }> {
    return { ids: [] }
  }

  async apiOrigin(): Promise<string> {
    const configured = import.meta.env.VITE_DEVICE_API_URL
    if (configured?.startsWith('https://')) return configured
    return import.meta.env.DEV ? 'https://127.0.0.1:9453' : 'https://observer.to'
  }

  async armSite(): Promise<void> {
    return undefined
  }

  async disarmSite(): Promise<void> {
    return undefined
  }

  async startDrive(): Promise<void> {
    this.running = true
  }

  async stopDrive(): Promise<void> {
    this.running = false
  }

  async setSession(_options: { token: string }): Promise<void> {
    return undefined
  }

  async setKeep(): Promise<{ keep: boolean }> {
    return { keep: false }
  }

  async keepStatus(): Promise<{ keep: boolean }> {
    return { keep: false }
  }

  async setOffsite(options: { on: boolean }): Promise<{ on: boolean }> {
    return { on: options.on }
  }

  async offsiteStatus(): Promise<{ on: boolean }> {
    return { on: false }
  }

  async getStatus(): Promise<DriveStatus> {
    return {
      running: this.running,
      message: this.running
        ? 'This browser cannot scan Wi-Fi. Use Load sample drive, or run the Android app.'
        : 'Drive is stopped.',
    }
  }

  async getLocalCatalog(): Promise<LocalCatalogFile> {
    this.indexJournal()
    return { catalog: this.catalog, journal: this.journal, epoch: this.epoch, cursor: this.cursor }
  }

  async journalSince(options: { epoch: number; cursor: number }): Promise<JournalSinceResult> {
    this.indexJournal()
    const items = parseJournal(this.journal)
    const waiting = items.filter((item) => !item.uploaded).length
    const epoch = Number.isFinite(options.epoch) ? Math.trunc(options.epoch) : -1
    const cursor = Number.isFinite(options.cursor) ? options.cursor : -1
    if (epoch !== this.epoch) {
      return {
        reset: true,
        epoch: this.epoch,
        cursor: this.cursor,
        waiting,
        scans: [],
        catalog: this.catalog,
        journal: this.journal,
      }
    }
    return {
      reset: false,
      epoch: this.epoch,
      cursor: this.cursor,
      waiting,
      scans: items.filter((item) => (this.cursorOf.get(item.scanId) ?? 0) > cursor),
    }
  }

  async saveLocalCatalog(options: { catalog: string }): Promise<void> {
    this.catalog = options.catalog
    const folded = new Set(foldedIds(options.catalog))
    const items = parseJournal(this.journal)
    this.journal = JSON.stringify(items.filter((item) => !(item.uploaded && item.scanId && folded.has(item.scanId))))
  }

  async markUploaded(options: { scanIds: string }): Promise<void> {
    const ids = new Set(JSON.parse(options.scanIds) as string[])
    const items = parseJournal(this.journal)
    this.journal = JSON.stringify(items.map((item) => ids.has(item.scanId) ? { ...item, uploaded: true } : item))
  }

  async enqueue(options: { scans: string }): Promise<void> {
    const items = parseJournal(this.journal)
    const added = parseJournal(options.scans)
    items.push(...added)
    for (const scan of added) this.cursor = noteScan(this.cursorOf, scan.scanId, this.cursor)
    this.journal = JSON.stringify(items)
    this.notifyListeners('scanQueued', {})
  }

  async clearLocal(): Promise<void> {
    this.running = false
    this.catalog = ''
    this.journal = '[]'
    this.epoch += 1
    this.cursor = 0
    this.cursorOf.clear()
  }

  async replaceLocal(options: { catalog: string; journal: string }): Promise<void> {
    this.catalog = options.catalog
    this.journal = options.journal.trim() ? options.journal : '[]'
    this.epoch += 1
    this.cursor = 0
    this.cursorOf.clear()
    this.indexJournal()
  }

  async joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null> {
    return null
  }

  async freshFix(): Promise<{ lat?: number; lon?: number } | null> {
    return null
  }

  private indexJournal(): void {
    for (const scan of parseJournal(this.journal)) {
      this.cursor = noteScan(this.cursorOf, scan.scanId, this.cursor)
    }
  }
}

function noteScan(cursorOf: Map<string, number>, scanId: string, cursor: number): number {
  if (!scanId || cursorOf.has(scanId)) return cursor
  const next = cursor + 1
  cursorOf.set(scanId, next)
  return next
}

function parseJournal(text: string): JournalScan[] {
  if (!text.trim()) return []
  const value = JSON.parse(text) as JournalScan[]
  return Array.isArray(value) ? value : []
}

function foldedIds(catalog: string): string[] {
  if (!catalog.trim()) return []
  const value = JSON.parse(catalog) as LocalCatalog
  return Array.isArray(value.foldedScanIds) ? value.foldedScanIds : []
}

interface MacBridge {
  armSite(options: { orgId?: string; siteId?: string; viewer?: boolean }): Promise<void>
  disarmSite(): Promise<void>
  startDrive(options: { apiUrl: string; token: string }): Promise<void>
  stopDrive(): Promise<void>
  setKeep(options: { keep: boolean; apiUrl: string; token: string }): Promise<{ keep: boolean }>
  keepStatus(): Promise<{ keep: boolean }>
  setOffsite(options: { on: boolean }): Promise<{ on: boolean }>
  offsiteStatus(): Promise<{ on: boolean }>
  getStatus(): Promise<DriveStatus>
  getLocalCatalog(): Promise<LocalCatalogFile>
  journalSince(options: { epoch: number; cursor: number }): Promise<JournalSinceResult>
  saveLocalCatalog(options: { catalog: string }): Promise<void>
  markUploaded(options: { scanIds: string }): Promise<void>
  enqueue(options: { scans: string }): Promise<void>
  clearLocal(): Promise<void>
  replaceLocal(options: { catalog: string; journal: string }): Promise<void>
  apiOrigin(): Promise<string>
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  promptLocation(): Promise<void>
  freshFix(): Promise<{ lat?: number; lon?: number } | null>
  addListener(eventName: 'scanQueued' | 'scansSynced', listener: (event?: { count?: number }) => void): Promise<PluginListenerHandle>
}

class WardriveMac extends WebPlugin {
  constructor(private readonly bridge: MacBridge) {
    super()
  }

  armSite(options: { orgId?: string; siteId?: string; viewer?: boolean }): Promise<void> {
    return this.bridge.armSite(options)
  }

  disarmSite(): Promise<void> {
    return this.bridge.disarmSite()
  }

  startDrive(options: { apiUrl: string; token: string }): Promise<void> {
    return this.bridge.startDrive(options)
  }

  stopDrive(): Promise<void> {
    return this.bridge.stopDrive()
  }

  setSession(_options: { token: string }): Promise<void> {
    return Promise.resolve()
  }

  setKeep(options: { keep: boolean; apiUrl: string; token: string }): Promise<{ keep: boolean }> {
    return this.bridge.setKeep(options)
  }

  keepStatus(): Promise<{ keep: boolean }> {
    return this.bridge.keepStatus()
  }

  setOffsite(options: { on: boolean }): Promise<{ on: boolean }> {
    return this.bridge.setOffsite(options)
  }

  offsiteStatus(): Promise<{ on: boolean }> {
    return this.bridge.offsiteStatus()
  }

  getStatus(): Promise<DriveStatus> {
    return this.bridge.getStatus()
  }

  getLocalCatalog(): Promise<LocalCatalogFile> {
    return this.bridge.getLocalCatalog()
  }

  journalSince(options: { epoch: number; cursor: number }): Promise<JournalSinceResult> {
    return this.bridge.journalSince(options)
  }

  saveLocalCatalog(options: { catalog: string }): Promise<void> {
    return this.bridge.saveLocalCatalog(options)
  }

  markUploaded(options: { scanIds: string }): Promise<void> {
    return this.bridge.markUploaded(options)
  }

  enqueue(options: { scans: string }): Promise<void> {
    return this.bridge.enqueue(options)
  }

  clearLocal(): Promise<void> {
    return this.bridge.clearLocal()
  }

  replaceLocal(options: { catalog: string; journal: string }): Promise<void> {
    return this.bridge.replaceLocal(options)
  }

  apiOrigin(): Promise<string> {
    return this.bridge.apiOrigin()
  }

  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null> {
    return this.bridge.joinedNetwork()
  }

  freshFix(): Promise<{ lat?: number; lon?: number } | null> {
    return this.bridge.freshFix()
  }

  captureSilent(options: { seconds: number }): Promise<SilentClip> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.reject(new Error('camera capture is unavailable'))
    return camera.capture(options)
  }

  watchSilent(options: { seconds: number }): Promise<SilentClip> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.reject(new Error('camera capture is unavailable'))
    return camera.watch(options)
  }

  stopWatch(): Promise<void> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.resolve()
    return camera.stop()
  }

  rememberClip(options: { workspaceId: string; clipId: string }): Promise<void> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.reject(new Error('camera capture is unavailable'))
    return camera.remember(options)
  }

  forgetClip(options: { workspaceId: string; clipId: string }): Promise<void> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.reject(new Error('camera capture is unavailable'))
    return camera.forget(options)
  }

  discardPendingClip(): Promise<void> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.resolve()
    return camera.discardPending()
  }

  localClipIds(options: { workspaceId: string }): Promise<{ ids: string[] }> {
    const camera = window.wifiMapping?.camera
    if (!camera) return Promise.resolve({ ids: [] })
    return camera.localIds(options.workspaceId)
  }

  addListener(eventName: 'scanQueued' | 'scansSynced', listenerFunc: (event?: { count?: number }) => void): Promise<PluginListenerHandle> {
    return this.bridge.addListener(eventName, listenerFunc)
  }
}

function macBridge(): MacBridge | null {
  if (typeof window === 'undefined') return null
  return window.wifiMapping?.wardrive ?? null
}

const desktop = macBridge()

export const Wardrive: WardrivePlugin = desktop
  ? new WardriveMac(desktop) as WardrivePlugin
  : registerPlugin<WardrivePlugin>('Wardrive', { web: () => new WardriveWeb() })

export function promptLocation(): void {
  void macBridge()?.promptLocation().catch(() => undefined)
}

export function onDevice(): boolean {
  return Capacitor.isNativePlatform() || desktop != null
}

export function onDesktopApp(): boolean {
  return desktop != null
}

function desktopPlatform(): string {
  if (typeof window === 'undefined') return ''
  return window.wifiMapping?.platform ?? ''
}

export function onMacApp(): boolean {
  return onDesktopApp() && desktopPlatform() === 'darwin'
}

export function onLinuxApp(): boolean {
  return onDesktopApp() && desktopPlatform() === 'linux'
}
