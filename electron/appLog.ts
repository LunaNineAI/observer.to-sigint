export interface AppLogEntry {
  id: number
  level: 'error' | 'output'
  message: string
}

const CAP = 50
const MAX_MESSAGE = 300

let nextId = 1
let recent: AppLogEntry[] = []
let sink: ((entry: AppLogEntry) => void) | null = null

function safeMessage(message: string): string {
  const text = message.replace(/\s+/g, ' ').trim()
  if (text.length <= MAX_MESSAGE) return text
  return `${text.slice(0, MAX_MESSAGE - 1)}…`
}

export function setAppLogSink(next: ((entry: AppLogEntry) => void) | null): void {
  sink = next
}

export function recentAppLog(): AppLogEntry[] {
  return recent.slice()
}

export function reportAppError(message: string): void {
  const text = safeMessage(message)
  if (!text) return
  console.error(text)
  const entry: AppLogEntry = { id: nextId++, level: 'error', message: text }
  recent = [...recent, entry].slice(-CAP)
  sink?.(entry)
}
