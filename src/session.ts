import { Capacitor } from '@capacitor/core'
import { Wardrive } from './native/drive'

const KEY = 'observer.session'

interface SessionBridge {
  set(options: { token: string }): Promise<void>
}

function sessionBridge(): SessionBridge | undefined {
  const host = globalThis as { wifiMapping?: { session?: SessionBridge } }
  return host.wifiMapping?.session
}

export function sessionToken(): string {
  if (typeof localStorage === 'undefined') return ''
  return localStorage.getItem(KEY) ?? ''
}

export function publishSession(token = sessionToken()): void {
  void sessionBridge()?.set({ token })
  if (Capacitor.getPlatform() === 'android') {
    void Wardrive.setSession({ token }).catch(() => undefined)
  }
}

export function setSession(token: string): void {
  localStorage.setItem(KEY, token)
  publishSession(token)
}

export function clearSession(): void {
  localStorage.removeItem(KEY)
  publishSession('')
}
