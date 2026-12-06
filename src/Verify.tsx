import { FormEvent, useEffect, useState } from 'react'
import { useLoggedError } from './OutputLog'
import { Capacitor } from '@capacitor/core'
import { api } from './api'
import { observerClient, page, track } from './analytics'
import { onLinuxApp } from './native/drive'
import { clearDemo } from './demo'
import { sessionToken, setSession } from './session'
import { useSessionPresence } from './sessionPresence'
import { AppVersion } from './AppVersion'
import { BrandMark } from './BrandMark'

const CHALLENGE_KEY = 'observer.login.challenge'
const STEP_KEY = 'observer.login.step'
const CODES_KEY = 'observer.login.codes'

function clientKind(): 'web' | 'mac' | 'android' | 'linux' {
  if (onLinuxApp()) return 'linux'
  if (window.wifiMapping) return 'mac'
  if (Capacitor.getPlatform() === 'android') return 'android'
  return 'web'
}

const pending = new Map<string, Promise<{ challenge: string; email: string; step: 'enroll' | 'code' }>>()

function verifyOnce(token: string): Promise<{ challenge: string; email: string; step: 'enroll' | 'code' }> {
  const existing = pending.get(token)
  if (existing) return existing
  const promise = api.verify(token)
  pending.set(token, promise)
  promise.catch(() => pending.delete(token))
  return promise
}

function rememberChallenge(challenge: string, step: 'enroll' | 'code'): void {
  sessionStorage.setItem(CHALLENGE_KEY, challenge)
  sessionStorage.setItem(STEP_KEY, step)
}

function storedChallenge(): { challenge: string; step: 'enroll' | 'code' } | null {
  const challenge = sessionStorage.getItem(CHALLENGE_KEY) ?? ''
  const step = sessionStorage.getItem(STEP_KEY)
  if (!challenge || (step !== 'enroll' && step !== 'code')) return null
  return { challenge, step }
}

function clearChallenge(): void {
  sessionStorage.removeItem(CHALLENGE_KEY)
  sessionStorage.removeItem(STEP_KEY)
}

function codeError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : ''
  if (!message || message === 'unauthorized') return 'That code was not accepted.'
  return message
}

export function Verify() {
  const [message, setMessage] = useState('Signing in…')
  const [secret, setSecret] = useState('')
  const [otpauth, setOtpauth] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useLoggedError()
  const [step, setStep] = useState<'wait' | 'enroll' | 'code' | 'backup'>('wait')
  const [challenge, setChallenge] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [signedIn, setSignedIn] = useState(() => Boolean(sessionToken()))
  useSessionPresence(signedIn)

  useEffect(() => {
    page('/auth/verify', 'Verify')
    const token = new URLSearchParams(window.location.search).get('token') ?? ''
    if (token) {
      let stop = false
      void verifyOnce(token).then(async (next) => {
        if (stop) return
        window.history.replaceState({}, '', '/auth/verify')
        rememberChallenge(next.challenge, next.step)
        setChallenge(next.challenge)
        if (next.step === 'code') {
          setStep('code')
          setMessage('Enter the code from your authenticator app, or a backup code.')
          return
        }
        const setup = await api.setupTotp(next.challenge)
        if (stop) return
        setSecret(setup.secret)
        setOtpauth(setup.otpauth)
        setStep('enroll')
        setMessage('Add Observer.to to your authenticator app, then enter the 6-digit code.')
      }).catch(() => {
        if (!stop) {
          clearChallenge()
          setMessage('This sign-in link is invalid or expired.')
        }
      })
      return () => {
        stop = true
      }
    }

    const savedCodes = sessionStorage.getItem(CODES_KEY)
    if (savedCodes && sessionToken()) {
      try {
        const parsed = JSON.parse(savedCodes) as unknown
        if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string') && parsed.length > 0) {
          setCodes(parsed)
          setStep('backup')
          setSignedIn(true)
          setMessage('Save these backup codes. Each one works once.')
          return
        }
      } catch {
        sessionStorage.removeItem(CODES_KEY)
      }
    }

    const saved = storedChallenge()
    if (!saved) {
      if (sessionToken()) {
        window.location.assign('/app')
        return
      }
      setMessage('This sign-in link is missing a token.')
      return
    }
    setChallenge(saved.challenge)
    if (saved.step === 'code') {
      setStep('code')
      setMessage('Enter the code from your authenticator app, or a backup code.')
      return
    }
    let stop = false
    void api.setupTotp(saved.challenge).then((setup) => {
      if (stop) return
      setSecret(setup.secret)
      setOtpauth(setup.otpauth)
      setStep('enroll')
      setMessage('Add Observer.to to your authenticator app, then enter the 6-digit code.')
    }).catch(() => {
      if (!stop) {
        clearChallenge()
        setMessage('This sign-in step expired. Request a new link.')
      }
    })
    return () => {
      stop = true
    }
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      if (step === 'enroll') {
        const session = await api.confirmTotp(challenge, code, clientKind())
        setSession(session.token)
        setSignedIn(true)
        sessionStorage.setItem(CODES_KEY, JSON.stringify(session.backupCodes))
        clearChallenge()
        setCodes(session.backupCodes)
        setStep('backup')
        setMessage('Save these backup codes. Each one works once.')
        track('authenticator_enrolled', { client: observerClient() })
        return
      }
      const session = await api.finishTotp(challenge, code, clientKind())
      setSession(session.token)
      clearChallenge()
      clearDemo()
      track('magic_link_verified', { client: observerClient() })
      window.location.assign('/app')
    } catch (reason: unknown) {
      setError(codeError(reason))
    } finally {
      setBusy(false)
    }
  }

  function continueIn() {
    sessionStorage.removeItem(CODES_KEY)
    clearDemo()
    window.location.assign('/app')
  }

  return (
    <main className="home">
      <header>
        <BrandMark eyebrow="Legal purple team" />
      </header>
      <p className="lede">{message}</p>
      {step === 'enroll' && (
        <form className="signin-block" onSubmit={(event) => void submit(event)}>
          <label>
            Authenticator secret
            <input readOnly value={secret} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <p className="note">If the app asks for a link, use <span className="secret">{otpauth}</span></p>
          <label>
            6-digit code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy}>{busy ? 'Checking…' : 'Confirm'}</button>
          {error && <p className="warn">{error}</p>}
        </form>
      )}
      {step === 'code' && (
        <form className="signin-block" onSubmit={(event) => void submit(event)}>
          <label>
            Authenticator code
            <input
              inputMode="text"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy}>{busy ? 'Checking…' : 'Continue'}</button>
          {error && <p className="warn">{error}</p>}
        </form>
      )}
      {step === 'backup' && (
        <div className="signin-block">
          <ul className="backup-codes">
            {codes.map((item) => <li key={item}><code>{item}</code></li>)}
          </ul>
          <button type="button" onClick={continueIn}>I saved these codes</button>
        </div>
      )}
      <AppVersion />
    </main>
  )
}
