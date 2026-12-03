/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEVICE_API_URL?: string
  readonly VITE_UMAMI_HOST?: string
  readonly VITE_UMAMI_WEBSITE_ID?: string
}

interface MacWardriveBridge {
  startDrive(options: { apiUrl: string; token: string }): Promise<void>
  stopDrive(): Promise<void>
  setKeep(options: { keep: boolean; apiUrl: string; token: string }): Promise<{ keep: boolean }>
  keepStatus(): Promise<{ keep: boolean }>
  getStatus(): Promise<{ running: boolean; message: string }>
  getLocalCatalog(): Promise<{ catalog: string; journal: string }>
  saveLocalCatalog(options: { catalog: string }): Promise<void>
  markUploaded(options: { scanIds: string }): Promise<void>
  enqueue(options: { scans: string }): Promise<void>
  clearLocal(): Promise<void>
  replaceLocal(options: { catalog: string; journal: string }): Promise<void>
  apiOrigin(): Promise<string>
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  promptLocation(): Promise<void>
  addListener(eventName: 'scanQueued' | 'scansSynced', listener: (event?: { count?: number }) => void): Promise<{ remove: () => Promise<void> }>
}

interface MacOwnedLanBridge {
  catalog(): Promise<import('../shared/ownedNetwork').SubnetCatalog>
}

interface MacSecurityBridge {
  scan(): Promise<import('../shared/hostScan').HostScanReport>
  read(): Promise<import('../shared/macSecurity').SecurityReading[]>
  apply(): Promise<import('../shared/macSecurity').MacSecurityApplyResult>
}

interface MacOccupancyBridge {
  start(options: { allow: string[] }): Promise<{ listening: boolean; allow: string[]; udpError?: string }>
  stop(): Promise<{ listening: boolean }>
  setAllow(options: { allow: string[] }): Promise<{ allow: string[] }>
  calibrate(options: { nodeId: number }): Promise<{ ok: boolean }>
  status(): Promise<{ listening: boolean; allow: string[] }>
  addListener(eventName: 'node' | 'sweep', listener: (payload: unknown) => void): Promise<{ remove: () => Promise<void> }>
}

interface MacCameraBridge {
  capture(options: { seconds: number }): Promise<{
    seconds: number
    videoBase64: string
    stillBase64: string
    seenAtMs: number[]
    plateText: string[]
    localPath: string
  }>
}

interface Window {
  wifiMapping?: {
    wardrive: MacWardriveBridge
    security?: MacSecurityBridge
    ownedLan?: MacOwnedLanBridge
    occupancy?: MacOccupancyBridge
    camera?: MacCameraBridge
    session?: {
      set(options: { token: string }): Promise<void>
    }
  }
}
