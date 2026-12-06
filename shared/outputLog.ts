export type OutputLevel = 'error' | 'output'

export interface OutputLine {
  id: number
  at: string
  level: OutputLevel
  message: string
}

const CAP = 200
const MAX_MESSAGE = 300

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
const BEARER = /\b(?:bearer|token)\s+[A-Za-z0-9._~+/-]{8,}/gi
const QUERY = /([?&#](?:token|access_token|refresh_token|session|code)=)[^&\s]+/gi
const OPAQUE = /\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{32,}\b/g
const REMOTE = /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/

let lines: OutputLine[] = []
let nextId = 1
const listeners = new Set<() => void>()

export function scrubMessage(raw: string): string {
  const text = raw
    .replace(REMOTE, '')
    .replace(JWT, '[token]')
    .replace(BEARER, (match) => (match.toLowerCase().startsWith('bearer') ? 'bearer [token]' : 'token [token]'))
    .replace(QUERY, '$1[token]')
    .replace(OPAQUE, '[token]')
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= MAX_MESSAGE) return text
  return `${text.slice(0, MAX_MESSAGE - 1)}…`
}

export function errorText(reason: unknown, fallback: string): string {
  const raw = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ''
  return scrubMessage(raw) || fallback
}

function emit(): void {
  for (const listener of listeners) listener()
}

export function appendOutput(level: OutputLevel, message: string): OutputLine | null {
  const text = scrubMessage(message)
  if (!text) return null
  const last = lines[lines.length - 1]
  if (last && last.level === level && last.message === text) return last
  const line: OutputLine = { id: nextId++, at: new Date().toISOString(), level, message: text }
  lines = [...lines, line].slice(-CAP)
  emit()
  return line
}

export function logError(message: string): void {
  appendOutput('error', message)
}

export function logOutput(message: string): void {
  appendOutput('output', message)
}

export function outputLines(): readonly OutputLine[] {
  return lines
}

export function clearOutput(): void {
  if (lines.length === 0) return
  lines = []
  emit()
}

export function subscribeOutput(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetOutputLog(): void {
  lines = []
  nextId = 1
}
