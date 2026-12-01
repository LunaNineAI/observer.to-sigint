import { bssidHmac } from '../crypto.js'
import type { EnrichmentInput } from './input.js'

export type DeepSeekCallKind = 'search' | 'fetch' | 'response'

export interface DeepSeekCallCache {
  get(kind: DeepSeekCallKind, request: unknown): Promise<unknown | null>
  put(kind: DeepSeekCallKind, request: unknown, response: unknown): Promise<void>
}

export interface EnrichmentCallTrace {
  kind: DeepSeekCallKind
  target: string
  cacheHit: boolean
  ok: boolean
  at: string
}

export interface EnrichmentLookupRecord {
  identity: string
  input: EnrichmentInput
  model: string
  startedAt: string
  finishedAt: string
  outcome: 'complete' | 'failed'
  error: string | null
  calls: EnrichmentCallTrace[]
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return `{${Object.keys(record).sort().flatMap((key) => {
      if (record[key] === undefined) return []
      return [`${JSON.stringify(key)}:${canonicalJson(record[key])}`]
    }).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function deepSeekCallHmac(kind: DeepSeekCallKind, request: unknown): Buffer {
  return bssidHmac(`deepseek-call:v1:${kind}:${canonicalJson(request)}`)
}
