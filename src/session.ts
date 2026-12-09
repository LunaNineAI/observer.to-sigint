import { Capacitor } from '@capacitor/core'
import { LOCAL_OPERATOR_ID } from '../shared/localOperator'
import { Wardrive } from './native/drive'

interface SessionBridge {
  set(options: { token: string }): Promise<void>
}

function sessionBridge(): SessionBridge | undefined {
  const host = globalThis as { wifiMapping?: { session?: SessionBridge } }
  return host.wifiMapping?.session
}

export function sessionToken(): string {
  return ''
}

export function localAccountId(): string {
  return LOCAL_OPERATOR_ID
}

export function publishSession(_token = sessionToken()): void {
  void sessionBridge()?.set({ token: '' })
  if (Capacitor.getPlatform() === 'android') {
    void Wardrive.setSession({ token: '' }).catch(() => undefined)
  }
}

export function setSession(_token: string): void {
  publishSession()
}

export function clearSession(): void {
  publishSession()
}
