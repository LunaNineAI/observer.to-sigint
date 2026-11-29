export interface UmamiPayload {
  hostname?: string
  url?: string
  [key: string]: unknown
}

export function umamiBeforeSend(type: string, payload: UmamiPayload | null | undefined, embed: boolean): UmamiPayload | false {
  const QUERY = /[?#][^\s'")\]]*/g
  function pathOnly(value: string): string {
    try {
      const url = new URL(value, 'https://observer.to')
      return url.pathname || '/'
    } catch {
      const cut = value.split('?')[0]?.split('#')[0]
      return cut || '/'
    }
  }
  function scrub(value: unknown, depth: number): void {
    if (!value || typeof value !== 'object' || depth > 4) return
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (typeof item === 'string') (value as Record<string, unknown>)[key] = item.replace(QUERY, '')
      else if (item && typeof item === 'object') scrub(item, depth + 1)
    }
  }
  if (embed || !payload || typeof payload !== 'object') return false
  const next: UmamiPayload = { ...payload }
  if (next.hostname === '127.0.0.1' || next.hostname === 'localhost') next.hostname = 'observer.to'
  if (typeof next.url === 'string') next.url = pathOnly(next.url)
  if (type === 'error') scrub(next, 0)
  return next
}

