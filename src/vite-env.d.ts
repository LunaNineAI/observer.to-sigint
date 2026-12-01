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
  catalogSubnet(options: { consent: boolean }): Promise<{
    cidr: string
    interfacePrefix: number
    limited: boolean
    checked: number
    internetRoute: boolean
    hosts: { ip: string; role: 'network' | 'broadcast' | 'device' | 'host'; present: boolean; mac: string | null; name: string | null; services: string[]; ports: number[] }[]
  }>
  deviceDetails(options: { consent: boolean; browser: string }): Promise<{
    os: string
    browser: string
    ramBytes: number
    cpu: string
    hostname: string
    collectedAt: string
  }>
  apiOrigin(): Promise<string>
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  getOwnedPrefs(): Promise<{ addresses: boolean; details: boolean } | null>
  setOwnedPrefs(options: { addresses: boolean; details: boolean }): Promise<{ addresses: boolean; details: boolean }>
  clearOwnedPrefs(): Promise<void>
  promptLocation(): Promise<void>
  addListener(eventName: 'scanQueued' | 'scansSynced', listener: (event?: { count?: number }) => void): Promise<{ remove: () => Promise<void> }>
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

interface Window {
  wifiMapping?: {
    wardrive: MacWardriveBridge
    security?: MacSecurityBridge
    occupancy?: MacOccupancyBridge
    session?: {
      set(options: { token: string }): Promise<void>
    }
  }
}
