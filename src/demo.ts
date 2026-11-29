import { sessionToken } from './session'

const KEY = 'observer.demo'
const EMBED = 'observer.embed'

export function isDemoMode(): boolean {
  if (typeof localStorage === 'undefined') return false
  if (sessionToken()) return false
  return localStorage.getItem(KEY) === '1'
}

export function isEmbedMode(): boolean {
  if (typeof localStorage === 'undefined') return false
  return isDemoMode() && localStorage.getItem(EMBED) === '1'
}

export function enterDemo(): void {
  localStorage.setItem(KEY, '1')
}

export function clearDemo(): void {
  localStorage.removeItem(KEY)
}

export function leaveDemo(): void {
  clearDemo()
  localStorage.removeItem(EMBED)
  window.location.assign(window.location.pathname || '/')
}

export function captureDemoQuery(): void {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  if (params.get('demo') !== '1') return
  if (!sessionToken()) {
    localStorage.setItem(KEY, '1')
    if (params.get('embed') === '1') localStorage.setItem(EMBED, '1')
    else localStorage.removeItem(EMBED)
  }
  params.delete('demo')
  params.delete('embed')
  const search = params.toString()
  const next = `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`
  window.history.replaceState(null, '', next)
}
