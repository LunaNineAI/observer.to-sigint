export const SIGINT_SCHEMA = 'observer.to/sigint/1'

const MAC = /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i

export interface SigintRecord {
  kind: string
  id?: string
  label?: string
  ssid?: string
  bssid?: string
  security?: string
  channel?: number
  rssi?: number
  lat?: number
  lon?: number
  firstSeen?: string
  lastSeen?: string
  site?: string
  severity?: string
  cisaKev?: boolean
  risk?: string
}

export function macId(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const trimmed = value.trim().toLowerCase()
  return MAC.test(trimmed) ? trimmed : undefined
}

type SigintInput = {
  [K in keyof SigintRecord]: SigintRecord[K] | null
}

export function sigintRecord(input: SigintInput): SigintRecord {
  const record: SigintRecord = { kind: clean(input.kind ?? '') || 'unknown' }
  for (const [key, value] of Object.entries(input) as [keyof SigintRecord, SigintRecord[keyof SigintRecord]][]) {
    if (key === 'kind' || value == null || value === '') continue
    if (typeof value === 'number' && !Number.isFinite(value)) continue
    if (typeof value === 'string') {
      const text = clean(value)
      if (!text) continue
      Object.assign(record, { [key]: text })
      continue
    }
    Object.assign(record, { [key]: value })
  }
  return record
}

export function sigintFence(document: { kind: string; generatedAt: string; records: SigintRecord[] }): string {
  const body = {
    schema: SIGINT_SCHEMA,
    kind: document.kind,
    generatedAt: document.generatedAt,
    records: document.records.map((record) => sigintRecord(record)),
  }
  return ['```json', JSON.stringify(body, null, 2), '```'].join('\n')
}

function clean(value: string): string {
  return value.replace(/[`\r\n]+/g, ' ').trim()
}
