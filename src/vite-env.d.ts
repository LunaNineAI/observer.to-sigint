/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_DEVICE_API_URL?: string
  readonly VITE_UMAMI_HOST?: string
  readonly VITE_UMAMI_WEBSITE_ID?: string
}

interface MacWardriveBridge {
  armSite(options: { orgId?: string; siteId?: string; viewer?: boolean }): Promise<void>
  disarmSite(): Promise<void>
  startDrive(options: { apiUrl: string; token: string }): Promise<void>
  stopDrive(): Promise<void>
  setKeep(options: { keep: boolean; apiUrl: string; token: string }): Promise<{ keep: boolean }>
  keepStatus(): Promise<{ keep: boolean }>
  setOffsite(options: { on: boolean }): Promise<{ on: boolean }>
  offsiteStatus(): Promise<{ on: boolean }>
  getStatus(): Promise<{ running: boolean; message: string }>
  getLocalCatalog(): Promise<{ catalog: string; journal: string; epoch?: number; cursor?: number }>
  journalSince(options: { epoch: number; cursor: number }): Promise<{
    reset: boolean
    epoch: number
    cursor: number
    waiting: number
    scans: import('../shared/catalog').JournalScan[]
    catalog?: string
    journal?: string
  }>
  saveLocalCatalog(options: { catalog: string }): Promise<void>
  markUploaded(options: { scanIds: string }): Promise<void>
  enqueue(options: { scans: string }): Promise<void>
  clearLocal(): Promise<void>
  replaceLocal(options: { catalog: string; journal: string }): Promise<void>
  apiOrigin(): Promise<string>
  joinedNetwork(): Promise<{ ssid?: string; bssid?: string } | null>
  promptLocation(): Promise<void>
  freshFix(): Promise<{ lat?: number; lon?: number } | null>
  addListener(eventName: 'scanQueued' | 'scansSynced' | 'newAdvertiser', listener: (event?: { count?: number; site?: string; name?: string }) => void): Promise<{ remove: () => Promise<void> }>
}

interface MacOwnedLanBridge {
  catalog(): Promise<import('../shared/ownedNetwork').SubnetCatalog>
}

interface MacProbeBridge {
  apply(options: { decoys: { profileId: string; name: string | null }[] }): Promise<{ listening: { profileId: string; name: string | null; port: number; transport: 'tcp' | 'udp' }[]; address: string | null }>
  status(): Promise<{ listening: { profileId: string; name: string | null; port: number; transport: 'tcp' | 'udp' }[]; address: string | null; interfaceAddress: string | null }>
  drain(): Promise<{ at: string; ip: string; profileId: string; decoyName: string; port: number; outcome: 'attempted' | 'hit'; bytes: number; transport: 'tcp' | 'udp' }[]>
  stop(): Promise<{ listening: [] }>
}

interface RemoteAccessStatus {
  brute: boolean
  addresses: boolean
  alerts: boolean
  exclusions: string[]
  note: string
  blocks: {
    ip: string
    pattern: 'sweep' | 'brute'
    until: number
    name: string | null
    summary: string
    applied: boolean
  }[]
}

interface RemoteAccessBridge {
  status(): Promise<RemoteAccessStatus>
  update(value: { brute?: boolean; addresses?: boolean; alerts?: boolean; exclusions?: string[] }): Promise<RemoteAccessStatus>
  note(options: { connections: unknown[]; names?: { ip: string; name: string | null }[] }): Promise<RemoteAccessStatus>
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
  notify(options: { title: string; body: string }): Promise<void>
  addListener(eventName: 'node' | 'sweep', listener: (payload: unknown) => void): Promise<{ remove: () => Promise<void> }>
}

interface MacSilentClip {
  seconds: number
  videoBase64: string
  stillBase64: string
  seenAtMs: number[]
  plateText: string[]
  localPath: string
}

interface MacCameraBridge {
  capture(options: { seconds: number }): Promise<MacSilentClip>
  watch(options: { seconds: number }): Promise<MacSilentClip>
  stop(): Promise<void>
  remember(options: { workspaceId: string; clipId: string }): Promise<void>
  forget(options: { workspaceId: string; clipId: string }): Promise<void>
  discardPending(): Promise<void>
  localIds(workspaceId: string): Promise<{ ids: string[] }>
}

interface Window {
  wifiMapping?: {
    platform?: string
    app?: {
      started(): Promise<{ startedAt: number }>
    }
    wardrive: MacWardriveBridge
    security?: MacSecurityBridge
    remoteAccess?: RemoteAccessBridge
    ownedLan?: MacOwnedLanBridge
    probes?: MacProbeBridge
    occupancy?: MacOccupancyBridge
    camera?: MacCameraBridge
    session?: {
      set(options: { token: string }): Promise<void>
    }
    log?: {
      recent(): Promise<{ id: number; level: 'error' | 'output'; message: string }[]>
      addListener(listener: (event: { id: number; level: 'error' | 'output'; message: string }) => void): Promise<{ remove: () => Promise<void> }>
    }
  }
}
