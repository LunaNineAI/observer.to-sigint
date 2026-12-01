import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'

contextBridge.exposeInMainWorld('wifiMapping', {
  session: {
    set: (options: { token: string }) => ipcRenderer.invoke('session:set', options),
  },
  security: {
    scan: () => ipcRenderer.invoke('security:scan'),
    read: () => ipcRenderer.invoke('mac-security:read'),
    apply: () => ipcRenderer.invoke('mac-security:apply'),
  },
  wardrive: {
    startDrive: (options: { apiUrl: string; token: string }) => ipcRenderer.invoke('wardrive:start', options),
    stopDrive: () => ipcRenderer.invoke('wardrive:stop'),
    setKeep: (options: { keep: boolean; apiUrl: string; token: string }) => ipcRenderer.invoke('wardrive:keep-set', options),
    keepStatus: () => ipcRenderer.invoke('wardrive:keep-status'),
    getStatus: () => ipcRenderer.invoke('wardrive:status'),
    getLocalCatalog: () => ipcRenderer.invoke('wardrive:catalog'),
    saveLocalCatalog: (options: { catalog: string }) => ipcRenderer.invoke('wardrive:save', options),
    markUploaded: (options: { scanIds: string }) => ipcRenderer.invoke('wardrive:uploaded', options),
    enqueue: (options: { scans: string }) => ipcRenderer.invoke('wardrive:enqueue', options),
    clearLocal: () => ipcRenderer.invoke('wardrive:clear'),
    replaceLocal: (options: { catalog: string; journal: string }) => ipcRenderer.invoke('wardrive:replace', options),
    catalogSubnet: (options: { consent: boolean }) => ipcRenderer.invoke('wardrive:subnet', options),
    deviceDetails: (options: { consent: boolean; browser: string }) => ipcRenderer.invoke('wardrive:details', options),
    getOwnedPrefs: () => ipcRenderer.invoke('wardrive:owned-get'),
    setOwnedPrefs: (options: { addresses: boolean; details: boolean }) => ipcRenderer.invoke('wardrive:owned-set', options),
    clearOwnedPrefs: () => ipcRenderer.invoke('wardrive:owned-clear'),
    apiOrigin: () => ipcRenderer.invoke('wardrive:api-origin'),
    joinedNetwork: () => ipcRenderer.invoke('wardrive:joined'),
    promptLocation: () => ipcRenderer.invoke('wardrive:prompt-location'),
    addListener: (eventName: 'scanQueued' | 'scansSynced', listener: (event?: { count?: number }) => void) => {
      const channel = eventName === 'scansSynced' ? 'wardrive:synced' : 'wardrive:queued'
      const wrapped = (_event: IpcRendererEvent, payload: { count?: number }) => listener(payload ?? {})
      ipcRenderer.on(channel, wrapped)
      return Promise.resolve({
        remove: () => {
          ipcRenderer.removeListener(channel, wrapped)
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
