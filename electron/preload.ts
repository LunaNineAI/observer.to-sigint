import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

contextBridge.exposeInMainWorld('wifiMapping', {
  platform: process.platform,
  app: {
    started: async (): Promise<{ startedAt: number }> => {
      const value: unknown = await ipcRenderer.invoke('app:started')
      if (!value || typeof value !== 'object' || !('startedAt' in value)) return { startedAt: Number.NaN }
      const startedAt = (value as { startedAt?: unknown }).startedAt
      return { startedAt: typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : Number.NaN }
    },
  },
  session: {
    set: (options: { token: string }) => ipcRenderer.invoke('session:set', options),
  },
  security: {
    scan: () => ipcRenderer.invoke('security:scan'),
    read: () => ipcRenderer.invoke('mac-security:read'),
    apply: () => ipcRenderer.invoke('mac-security:apply'),
  },
  ownedLan: {
    catalog: () => ipcRenderer.invoke('owned-lan:catalog'),
  },
  remoteAccess: {
    status: () => ipcRenderer.invoke('remote-access:status'),
    update: (value: { brute?: boolean; addresses?: boolean; alerts?: boolean; exclusions?: string[] }) => ipcRenderer.invoke('remote-access:update', value),
    note: (options: { connections: unknown[]; names?: { ip: string; name: string | null }[] }) => ipcRenderer.invoke('remote-access:note', options),
  },
  probes: {
    apply: (options: { decoys: { profileId: string; name: string | null }[] }) => ipcRenderer.invoke('probes:apply', options),
    status: () => ipcRenderer.invoke('probes:status'),
    drain: () => ipcRenderer.invoke('probes:drain'),
    stop: () => ipcRenderer.invoke('probes:stop'),
  },
  wardrive: {
    armSite: (options: { orgId?: string; siteId?: string; viewer?: boolean }) => ipcRenderer.invoke('wardrive:arm', options),
    disarmSite: () => ipcRenderer.invoke('wardrive:disarm'),
    startDrive: (options: { apiUrl: string; token: string }) => ipcRenderer.invoke('wardrive:start', options),
    stopDrive: () => ipcRenderer.invoke('wardrive:stop'),
    setKeep: (options: { keep: boolean; apiUrl: string; token: string }) => ipcRenderer.invoke('wardrive:keep-set', options),
    keepStatus: () => ipcRenderer.invoke('wardrive:keep-status'),
    setOffsite: (options: { on: boolean }) => ipcRenderer.invoke('wardrive:sync-set', options),
    offsiteStatus: () => ipcRenderer.invoke('wardrive:sync-status'),
    getStatus: () => ipcRenderer.invoke('wardrive:status'),
    getLocalCatalog: () => ipcRenderer.invoke('wardrive:catalog'),
    journalSince: (options: { epoch: number; cursor: number }) => ipcRenderer.invoke('wardrive:journal-since', options),
    saveLocalCatalog: (options: { catalog: string }) => ipcRenderer.invoke('wardrive:save', options),
    markUploaded: (options: { scanIds: string }) => ipcRenderer.invoke('wardrive:uploaded', options),
    enqueue: (options: { scans: string }) => ipcRenderer.invoke('wardrive:enqueue', options),
    clearLocal: () => ipcRenderer.invoke('wardrive:clear'),
    replaceLocal: (options: { catalog: string; journal: string }) => ipcRenderer.invoke('wardrive:replace', options),
    apiOrigin: () => ipcRenderer.invoke('wardrive:api-origin'),
    joinedNetwork: () => ipcRenderer.invoke('wardrive:joined'),
    promptLocation: () => ipcRenderer.invoke('wardrive:prompt-location'),
    freshFix: () => ipcRenderer.invoke('wardrive:fresh-fix'),
    addListener: (eventName: 'scanQueued' | 'scansSynced' | 'newAdvertiser', listener: (event?: { count?: number; site?: string; name?: string }) => void) => {
      const channel = eventName === 'scansSynced'
        ? 'wardrive:synced'
        : eventName === 'newAdvertiser'
          ? 'wardrive:new-advertiser'
          : 'wardrive:queued'
      const wrapped = (_event: IpcRendererEvent, payload: { count?: number; site?: string; name?: string }) => listener(payload ?? {})
      ipcRenderer.on(channel, wrapped)
      return Promise.resolve({
        remove: () => {
          ipcRenderer.removeListener(channel, wrapped)
          return Promise.resolve()
        },
      })
    },
  },
  camera: {
    capture: (options: { seconds: number }) => ipcRenderer.invoke('camera:capture', options),
    watch: (options: { seconds: number }) => ipcRenderer.invoke('camera:watch', options),
    stop: () => ipcRenderer.invoke('camera:stop'),
    remember: (options: { workspaceId: string; clipId: string }) => ipcRenderer.invoke('camera:remember', options),
    forget: (options: { workspaceId: string; clipId: string }) => ipcRenderer.invoke('camera:forget', options),
    discardPending: () => ipcRenderer.invoke('camera:discard'),
    localIds: (workspaceId: string) => ipcRenderer.invoke('camera:local-ids', workspaceId),
  },
  log: {
    recent: () => ipcRenderer.invoke('app:log-recent'),
    addListener: (listener: (event: { id: number; level: 'error' | 'output'; message: string }) => void) => {
      const wrapped = (_event: IpcRendererEvent, payload: { id?: unknown; level?: unknown; message?: unknown }) => {
        if (!payload || typeof payload !== 'object') return
        listener({
          id: typeof payload.id === 'number' ? payload.id : Number.NaN,
          level: payload.level === 'output' ? 'output' : 'error',
          message: typeof payload.message === 'string' ? payload.message : '',
        })
      }
      ipcRenderer.on('app:log', wrapped)
      return Promise.resolve({
        remove: () => {
          ipcRenderer.removeListener('app:log', wrapped)
          return Promise.resolve()
        },
      })
    },
  },
  occupancy: {
    start: (options: { allow: string[] }) => ipcRenderer.invoke('occupancy:start', options),
    stop: () => ipcRenderer.invoke('occupancy:stop'),
    setAllow: (options: { allow: string[] }) => ipcRenderer.invoke('occupancy:allow', options),
    calibrate: (options: { nodeId: number }) => ipcRenderer.invoke('occupancy:calibrate', options),
    status: () => ipcRenderer.invoke('occupancy:status'),
    notify: (options: { title: string; body: string }) => ipcRenderer.invoke('occupancy:notify', options),
    addListener: (eventName: 'node' | 'sweep', listener: (payload: unknown) => void) => {
      const channel = eventName === 'node' ? 'occupancy:node' : 'occupancy:sweep'
      const wrapped = (_event: IpcRendererEvent, payload: unknown) => listener(payload)
      ipcRenderer.on(channel, wrapped)
      return Promise.resolve({
        remove: () => {
          ipcRenderer.removeListener(channel, wrapped)
          return Promise.resolve()
        },
      })
    },
  },
})
