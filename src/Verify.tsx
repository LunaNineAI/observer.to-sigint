import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { api } from './api'
import { observerClient, page, track } from './analytics'
import { clearDemo } from './demo'
import { setSession } from './session'
import { BrandMark } from './BrandMark'

function clientKind(): 'web' | 'mac' | 'android' {
  if (window.wifiMapping) return 'mac'
  if (Capacitor.getPlatform() === 'android') return 'android'
  return 'web'
}

const pending = new Map<string, Promise<{ token: string; email: string }>>()

function verifyOnce(token: string): Promise<{ token: string; email: string }> {
  const existing = pending.get(token)
  if (existing) return existing
  const promise = api.verify(token, clientKind())
  pending.set(token, promise)
  promise.catch(() => pending.delete(token))
  return promise
}

export function Verify() {
  const [message, setMessage] = useState('Signing in…')

  useEffect(() => {
    page('/auth/verify', 'Verify')
    const token = new URLSearchParams(window.location.search).get('token') ?? ''
    if (!token) {
      setMessage('This sign-in link is missing a token.')
      return
    }
    let stop = false
    void verifyOnce(token).then((session) => {
      if (stop) return
      setSession(session.token)
      clearDemo()
      track('magic_link_verified', { client: observerClient() })
      window.location.assign('/app')
    }).catch(() => {
      if (!stop) setMessage('This sign-in link is invalid or expired.')
    })
    return () => {
      stop = true
    }
  }, [])

  return (
    <main className="home">
      <header>
        <BrandMark eyebrow="Legal purple team" />
      </header>
      <p className="lede">{message}</p>
    </main>
  )
}
