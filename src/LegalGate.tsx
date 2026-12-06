import { useEffect, useState, type ReactNode } from 'react'
import { errorText, logError } from '../shared/outputLog'
import { useLoggedError } from './OutputLog'
import { api, type Account, type LegalDocuments } from './api'
import { page, tagDemo, track } from './analytics'
import { AccountProfileForm } from './AccountProfileForm'
import { enterDemo, isDemoMode } from './demo'
import { SignInForm } from './SignInForm'
import { AppVersion } from './AppVersion'
import { BrandMark } from './BrandMark'
import { ThemeSelect } from './ThemeSelect'
import { clearSession, sessionToken } from './session'
import { useSessionPresence } from './sessionPresence'
import { isAdult } from '../shared/legal'
import { profileUnlocksApp } from '../shared/profile'
import type { AccountProfile } from '../shared/profile'

export function LegalGate({ children }: { children: ReactNode }) {
  useSessionPresence()
  const [documents, setDocuments] = useState<LegalDocuments | null>(null)
  const [demo, setDemo] = useState(isDemoMode)
  const [accepted, setAccepted] = useState<boolean | null>(sessionToken() ? null : false)
  const [profileCompleted, setProfileCompleted] = useState<boolean | null>(sessionToken() ? null : true)
  const [account, setAccount] = useState<Account | null>(null)
  const [storedBornOn, setStoredBornOn] = useState<string | null>(null)
  const [bornOn, setBornOn] = useState('')
  const [error, setError] = useLoggedError()
  const [refused, setRefused] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!sessionToken()) return
    let stop = false
    void api.me().then((next) => {
      if (stop) return
      setAccount(next)
      setAccepted(next.consent.accepted)
      setProfileCompleted(next.profileCompleted)
      setStoredBornOn(next.consent.bornOn)
      if (next.consent.bornOn) setBornOn(next.consent.bornOn)
    }).catch((reason: unknown) => {
      if (!stop) {
        setAccepted(false)
        setProfileCompleted(false)
        logError(errorText(reason, 'The account could not be loaded.'))
      }
    })
    return () => { stop = true }
  }, [])

  useEffect(() => {
    if (accepted !== false || !sessionToken()) return
    let stop = false
    void api.legal().then((next) => {
      if (!stop) setDocuments(next)
    }).catch(() => {
      if (!stop) setError('The Terms and Privacy Policy could not be loaded.')
    })
    return () => { stop = true }
  }, [accepted])

  useEffect(() => {
    if (demo) return
    if (!sessionToken()) page('/app/sign-in', 'Sign in')
    else if (accepted === false) page('/app/legal', 'Legal')
    else if (accepted && profileCompleted === false) page('/app/survey', 'Profile')
  }, [accepted, demo, profileCompleted])

  if (demo || profileUnlocksApp(accepted, profileCompleted)) return children
  if (!sessionToken() || refused) {
    return (
      <main className="legal-gate">
        <header>
          <div className="header-lead">
            <BrandMark eyebrow="Legal purple team" />
            <ThemeSelect />
          </div>
        </header>
        <p className="lede">Sign in with your email. The next step is a code from your authenticator app.</p>
        {refused && (
          <section className="confirm" role="alert">
            <div>
              <h2>Observer.to is for adults</h2>
              <p>This date of birth is under 18. The account was deleted and nothing was kept.</p>
            </div>
          </section>
        )}
        {error && <p className="warn">{error}</p>}
        {!refused && (
          <SignInForm
            action="Email me a link"
            onDemo={() => {
              enterDemo()
              tagDemo()
              setDemo(true)
            }}
          />
        )}
        <AppVersion />
      </main>
    )
  }
  if (accepted === null || (accepted && profileCompleted === null)) {
    return <main><p className="note">Checking this account.</p></main>
  }
  if (accepted && account && profileCompleted === false) {
    return (
      <main className="legal-gate">
        <header>
          <div className="header-lead">
            <BrandMark eyebrow="Legal purple team" />
            <ThemeSelect />
          </div>
        </header>
        <p className="lede">Tell us who you are, the business, and how you plan to use Observer.</p>
        <AccountProfileForm
          account={account}
          initial={account.profile}
          onSaved={(saved: AccountProfile) => {
            setAccount({ ...account, profile: saved, profileCompleted: true })
            setProfileCompleted(true)
          }}
        />
      </main>
    )
  }

  const knownAdult = Boolean(storedBornOn && isAdult(storedBornOn))
  const adultDate = isAdult(bornOn)
  const canAccept = Boolean(documents && !busy && (knownAdult || adultDate))

  async function accept() {
    if (!documents) return
    const date = knownAdult && storedBornOn ? storedBornOn : bornOn
    setBusy(true)
    setError('')
    try {
      await api.acceptLegal({
        bornOn: date,
        tosVersion: documents.tosVersion,
        privacyVersion: documents.privacyVersion,
      })
      track('legal_accepted')
      const next = await api.me()
      setAccount(next)
      setAccepted(next.consent.accepted)
      setProfileCompleted(next.profileCompleted)
      setStoredBornOn(next.consent.bornOn)
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : 'The acceptance could not be saved'
      if (message === 'age restricted') {
        clearSession()
        setRefused(true)
        setAccepted(false)
      } else {
        setError(message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="legal-gate">
      <header>
        <div className="header-lead">
          <BrandMark eyebrow="Legal purple team" />
          <ThemeSelect />
        </div>
      </header>
      <p className="lede">
        {knownAdult
          ? 'The Terms of Service or the Privacy Policy has changed. Read both, then accept to continue.'
          : 'Read the Terms of Service and the Privacy Policy. Enter your date of birth, then accept to open the observer.'}
      </p>
      {error && <p className="warn">{error}</p>}
      {!documents && !error && <p className="note">Loading the Terms and Privacy Policy.</p>}
      {documents && (
        <div className="legal-columns">
          <section>
            <h2>Terms of Service</h2>
            <article className="legal-scroll" tabIndex={0}>{documents.terms}</article>
          </section>
          <section>
            <h2>Privacy Policy</h2>
            <article className="legal-scroll" tabIndex={0}>{documents.privacy}</article>
          </section>
        </div>
      )}
      <form className="signin" onSubmit={(event) => { event.preventDefault(); void accept() }}>
        {!knownAdult && (
          <label>
            Date of birth
            <input type="date" value={bornOn} required onChange={(event) => setBornOn(event.target.value)} />
          </label>
        )}
        {bornOn && !knownAdult && !adultDate && <p className="warn">Observer.to does not allow accounts for anyone under 18.</p>}
        <button type="submit" disabled={!canAccept}>{busy ? 'Saving…' : 'Accept and continue'}</button>
      </form>
    </main>
  )
}
