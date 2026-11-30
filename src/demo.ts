import { sessionToken } from './session'

const KEY = 'observer.demo'
const EMBED = 'observer.embed'

export type DemoStorage = {
  demo: boolean
  embed: boolean
}

export type DemoQueryDecision = {
  preview: boolean
  demo: boolean
  storage: DemoStorage | null
}

let previewDocument = false

export function decideDemoQuery(search: string, signedIn: boolean): DemoQueryDecision {
  const params = new URLSearchParams(search)
  if (params.get('embed') === '1') {
    return { preview: true, demo: true, storage: null }
  }
  const demo = params.get('demo') === '1' && !signedIn
  return {
    preview: false,
    demo,
    storage: { demo, embed: false },
  }
}

export function isDemoMode(): boolean {
  if (previewDocument) return true
  if (typeof localStorage === 'undefined') return false
  if (sessionToken()) return false
  return localStorage.getItem(KEY) === '1'
}

export function isEmbedMode(): boolean {
  return previewDocument
}

export function enterDemo(): void {
  localStorage.setItem(KEY, '1')
  localStorage.removeItem(EMBED)
  const url = new URL(window.location.href)
  url.searchParams.set('demo', '1')
  url.searchParams.delete('embed')
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
}

export function clearDemo(): void {
  localStorage.removeItem(KEY)
  localStorage.removeItem(EMBED)
}

export function leaveDemo(): void {
  clearDemo()
  window.location.assign(window.location.pathname || '/')
}

export function captureDemoQuery(): void {
  if (typeof window === 'undefined') return
  const search = window.location.search
  if (new URLSearchParams(search).get('embed') === '1') {
    // The homepage frame is same-origin. This preview stays in the document and does not touch localStorage.
    previewDocument = true
    return
  }
  const decision = decideDemoQuery(search, Boolean(sessionToken()))
  previewDocument = false
  if (!decision.storage) return
  if (decision.storage.demo) localStorage.setItem(KEY, '1')
  else localStorage.removeItem(KEY)
  localStorage.removeItem(EMBED)
}
