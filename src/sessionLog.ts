import { errorText, logError, logOutput } from '../shared/outputLog'

interface MacLogEntry {
  id?: number
  level?: string
  message?: string
}

let installed = false
const seenMac = new Set<number>()

function takeMac(entry: MacLogEntry): void {
  if (typeof entry.id !== 'number' || !Number.isFinite(entry.id)) return
  if (seenMac.has(entry.id)) return
  seenMac.add(entry.id)
  if (typeof entry.message !== 'string' || !entry.message) return
  if (entry.level === 'output') logOutput(entry.message)
  else if (entry.level === 'error') logError(entry.message)
}

export function installOutputLog(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (event) => {
    const message = event.error instanceof Error ? event.error.message : event.message
    logError(typeof message === 'string' && message ? message : 'Something went wrong.')
  })
  window.addEventListener('unhandledrejection', (event) => {
    logError(errorText(event.reason, 'Something went wrong.'))
  })
  const bridge = window.wifiMapping?.log
  if (!bridge) return
  void bridge.addListener(takeMac).then(() => bridge.recent()).then((rows) => {
    if (!Array.isArray(rows)) return
    for (const row of rows) takeMac(row)
  }).catch((reason: unknown) => {
    logError(errorText(reason, 'The Mac log could not be read.'))
  })
}
