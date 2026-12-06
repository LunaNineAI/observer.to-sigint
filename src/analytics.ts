import { Capacitor } from '@capacitor/core'
import { isDemoMode, isEmbedMode } from './demo'
import { umamiBeforeSend, type UmamiPayload } from '../shared/umamiBeforeSend'

interface IdentifyAccount {
  id: string
  alerts: { plan?: string; status: string }
  workspaces?: { id: string; role: string }[]
  consent: { accepted: boolean }
  profile: {
    usecase: string
    industry: string
    companySize: string
    audience: string
    placeCount: string
  } | null
}

type TrackData = Record<string, string | number | boolean>
type UmamiFn = {
  (event: string, data?: TrackData): void
  (callback: (props: UmamiPayload) => UmamiPayload): void
}

type UmamiTrack = UmamiFn & {
  track: UmamiFn
  identify: (id: string | TrackData, data?: TrackData) => void
  captureException?: (error: unknown) => void
}

declare global {
  interface Window {
    umami?: UmamiTrack
    umamiConfig?: {
      websiteId: string
      hostUrl: string
      excludeSearch: boolean
      excludeHash: boolean
      performance: boolean
      errors: boolean
      beforeSend: (type: string, payload: UmamiPayload) => UmamiPayload | false
    }
  }
}

const HOST = import.meta.env.VITE_UMAMI_HOST || ''
const WEBSITE_ID = import.meta.env.VITE_UMAMI_WEBSITE_ID || ''

const queue: Array<() => void> = []
let installed = false

export function installTracker(): void {
  if (installed || typeof document === 'undefined') return
  installed = true
  if (!HOST || !WEBSITE_ID) return
  window.addEventListener('error', (event) => {
    captureException(event.error ?? event.message)
  })
  window.addEventListener('unhandledrejection', (event) => {
    captureException(event.reason)
  })
  window.umamiConfig = {
    websiteId: WEBSITE_ID,
    hostUrl: HOST,
    excludeSearch: true,
    excludeHash: true,
    performance: true,
    errors: true,
    beforeSend: (type, payload) => umamiBeforeSend(type, payload, isEmbedMode()),
  }
  const script = document.createElement('script')
  script.defer = true
  script.src = `${HOST.replace(/\/$/, '')}/o.js`
  script.onload = () => {
    if (isDemoMode()) tagDemo()
    const pending = queue.splice(0)
    for (const send of pending) send()
  }
  document.head.appendChild(script)
}

function send(run: () => void): void {
  if (!HOST || !WEBSITE_ID || isEmbedMode()) return
  if (window.umami) run()
  else queue.push(run)
}

export function tagDemo(): void {
  if (!isDemoMode()) return
  send(() => {
    window.umami?.identify({ mode: 'demo' })
  })
}

export function track(name: string, data?: TrackData): void {
  const props = data ? enumData(data) : undefined
  send(() => {
    if (props) window.umami?.track(name, props)
    else window.umami?.track(name)
  })
}

function enumData(data: TrackData): TrackData {
  const next: TrackData = {}
  for (const [key, value] of Object.entries(data)) {
    next[key] = typeof value === 'boolean' ? (value ? 'yes' : 'no') : value
  }
  return next
}

export function page(path: string, title: string): void {
  send(() => {
    window.umami?.track((props) => ({
      ...props,
      url: path,
      title,
      hostname: 'observer.to',
    }))
  })
}

export function observerClient(): 'web' | 'mac' | 'android' | 'linux' {
  if (typeof window !== 'undefined' && window.wifiMapping?.platform === 'linux') return 'linux'
  if (typeof window !== 'undefined' && window.wifiMapping) return 'mac'
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return 'android'
  return 'web'
}

export function identifyAccount(account: IdentifyAccount): void {
  if (!account.consent.accepted || isDemoMode()) return
  const selected = typeof localStorage !== 'undefined' ? localStorage.getItem('observer.org') : null
  const workspaces = account.workspaces ?? []
  const current = workspaces.find((workspace) => workspace.id === selected)
    ?? workspaces.find((workspace) => workspace.id === account.id)
    ?? workspaces[0]
  const profile = account.profile
  send(() => {
    window.umami?.identify(account.id, {
      plan: account.alerts.plan ?? 'free',
      status: account.alerts.status,
      client: observerClient(),
      role: current?.role ?? 'owner',
      usecase: profile?.usecase ?? '',
      industry: profile?.industry ?? '',
      companySize: profile?.companySize ?? '',
      audience: profile?.audience ?? '',
      placeCount: profile?.placeCount ?? '',
    })
  })
}

export function captureException(error: unknown): void {
  send(() => window.umami?.captureException?.(error))
}

export function countBand(count: number): string {
  if (count <= 0) return '0'
  if (count <= 10) return '1-10'
  if (count <= 50) return '11-50'
  return '51+'
}
