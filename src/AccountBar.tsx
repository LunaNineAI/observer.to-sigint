import { FormEvent, useEffect, useRef, useState } from 'react'
import { errorText, logError } from '../shared/outputLog'
import { useLoggedError } from './OutputLog'
import type { AccountScore } from '../shared/score'
import { api, type Account } from './api'
import { AccountProfileForm } from './AccountProfileForm'
import { track } from './analytics'
import { isDemoMode } from './demo'
import { clearSession, sessionToken } from './session'
import { Wardrive } from './native/drive'
import { SignInForm } from './SignInForm'
import { isCompEmail } from '../server/src/comp'
import type { UnitSystem } from '../shared/units'

const UPGRADE_DISMISSED = 'observer.upgrade.dismissed'

export function alertLabel(status: string): string {
  if (status === 'active') return 'Weekly alerts are on.'
  if (status === 'none') return 'Weekly alerts are off.'
  return 'Weekly alerts are paused.'
}

export function paidAccount(account: Account | null): boolean {
  return account?.alerts.status === 'active' && (account.alerts.plan === 'pro' || account.alerts.plan === 'team')
}

export function UpgradeBanner({ account }: { account: Account | null }) {
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(UPGRADE_DISMISSED) === '1')
  const [emailOpen, setEmailOpen] = useState(false)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)

  const visible = !dismissed && Boolean(account && account.alerts.status !== 'active')
  const shown = useRef(false)
  useEffect(() => {
    if (!visible || shown.current) return
    shown.current = true
    track('upgrade_shown', { plan: account?.alerts.plan ?? 'free' })
  }, [account, visible])

  if (!visible) return null

  function dismiss() {
    localStorage.setItem(UPGRADE_DISMISSED, '1')
    setDismissed(true)
    track('upgrade_dismissed')
  }

  async function upgrade() {
    if (!sessionToken()) {
      setEmailOpen(true)
      return
    }
    setBusy(true)
    setError('')
    track('upgrade_clicked', { plan: 'pro' })
    try {
      const url = await api.checkout()
      track('checkout_started', { plan: 'pro' })
      window.location.assign(url)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Billing is unavailable')
      setBusy(false)
    }
  }

  return (
    <aside className="upgrade" role="region" aria-label="Upgrade">
      <p>
        <strong>Pro is $35 per month.</strong> Reports, alerts, questions, Slack, Teams, PagerDuty, a signed webhook, a read API, and shared workspaces. Three viewers are included. Extra viewers are $10 per month. Operators are $25 per month.
      </p>
      <div className="upgrade-side">
        <div className="actions">
          {emailOpen ? (
            <SignInForm action="Send link" />
          ) : (
            <button type="button" onClick={() => void upgrade()} disabled={busy}>
              {busy ? 'Opening…' : 'Pro, $35'}
            </button>
          )}
          <button type="button" onClick={dismiss}>Dismiss</button>
        </div>
        {error && <p className="warn">{error}</p>}
      </div>
    </aside>
  )
}

export function AccountBar({
  account: incoming,
  units,
  onUnits,
}: {
  account: Account
  units: UnitSystem
  onUnits: (units: UnitSystem) => void
}) {
  const [account, setAccount] = useState(incoming)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const [score, setScore] = useState<AccountScore | null>(null)
  const [sessions, setSessions] = useState<{ id: string; client: string; label: string; createdAt: string; lastSeenAt: string }[]>([])
  const [current, setCurrent] = useState<string | null>(null)
  const [observationDays, setObservationDays] = useState(90)
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const staff = isCompEmail(account.email) && !isDemoMode()
  const canManage = account.alerts.portal
  const plan = account.alerts.status === 'active' ? 'Pro is on.' : alertLabel(account.alerts.status)

  useEffect(() => {
    setAccount(incoming)
  }, [incoming])

  useEffect(() => {
    if (isDemoMode()) return
    let stop = false
    void api.score().then((next) => {
      if (!stop) setScore(next)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The score could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [account.id])

  useEffect(() => {
    let stop = false
    void Promise.all([api.sessions(), api.retention()]).then(([listed, retention]) => {
      if (stop) return
      setSessions(listed.sessions)
      setCurrent(listed.current)
      setObservationDays(retention.observationDays)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'Sessions could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [account.id])

  async function revoke(id: string) {
    await api.revokeSession(id)
    track('session_revoked')
    if (id === current) {
      await signOut()
      return
    }
    const listed = await api.sessions()
    setSessions(listed.sessions)
    setCurrent(listed.current)
  }

  async function revokeAll() {
    await api.revokeAllSessions()
    track('signed_out_everywhere')
    await signOut()
  }

  async function saveWindow(days: number) {
    const saved = await api.setRetention(days)
    setObservationDays(saved.observationDays)
    track('retention_changed', { days: saved.observationDays })
  }

  async function saveUnits(next: UnitSystem) {
    if (next === units) return
    const previous = units
    onUnits(next)
    setError('')
    try {
      const saved = await api.setUnits(next)
      onUnits(saved.units === 'imperial' ? 'imperial' : 'metric')
    } catch (reason: unknown) {
      onUnits(previous)
      setError(reason instanceof Error ? reason.message : 'Units could not be saved')
    }
  }

  async function openPortal() {
    setBusy(true)
    setError('')
    try {
      const url = await api.portal()
      track('portal_opened')
      window.location.assign(url)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Billing is unavailable')
      setBusy(false)
    }
  }

  async function openAnalytics() {
    setError('')
    try {
      const url = await api.openAnalytics()
      const opened = window.open(url, '_blank')
      if (opened) opened.opener = null
      else window.location.assign(url)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Analytics could not be opened')
      setOpen(true)
    }
  }

  async function signOut() {
    await Wardrive.stopDrive().catch(() => undefined)
    await api.endSession().catch(() => undefined)
    await Wardrive.setKeep({ keep: false, apiUrl: '', token: '' }).catch(() => undefined)
    clearSession()
    window.location.assign('/')
  }

  return (
    <div className="account">
      <div className="account-bar">
        <span>{account.email}</span>
        <span>{plan}</span>
        {score && !isDemoMode() && <span>{score.points} points · {score.title}</span>}
        {staff && <button type="button" onClick={() => void openAnalytics()}>Analytics</button>}
        {!isDemoMode() && <button type="button" onClick={() => setProfileOpen((value) => !value)}>Profile</button>}
        <button type="button" aria-expanded={open} aria-controls="account-panel" onClick={() => setOpen((value) => !value)}>Account</button>
        <button type="button" onClick={() => void signOut()}>Sign out</button>
      </div>
      {account.suspended && <p className="warn">This account is suspended.</p>}
      {open && (
        <div className="account-panel" id="account-panel">
          <WorkspaceControls account={account} />
          {canManage && (
            <button type="button" onClick={() => void openPortal()} disabled={busy}>Manage subscription</button>
          )}
          <label>
            Observation window
            <select aria-label="Observation window" value={observationDays} onChange={(event) => void saveWindow(Number(event.target.value))}>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
            </select>
          </label>
          <label>
            Units
            <select aria-label="Units" value={units} onChange={(event) => void saveUnits(event.target.value === 'imperial' ? 'imperial' : 'metric')}>
              <option value="metric">Metric</option>
              <option value="imperial">Imperial</option>
            </select>
          </label>
          {sessions.length > 0 && (
            <ul className="diff-list">
              {sessions.map((session) => (
                <li key={session.id}>
                  <span>
                    {session.label} · {session.client} · last seen {new Date(session.lastSeenAt).toLocaleString()}
                    {session.id === current ? ' · this session' : ''}
                  </span>
                  <button type="button" onClick={() => void revoke(session.id)}>Revoke</button>
                </li>
              ))}
            </ul>
          )}
          <button type="button" onClick={() => void revokeAll()}>Sign out everywhere</button>
          {!isDemoMode() && <BackupCodes />}
          {error && <p className="warn">{error}</p>}
        </div>
      )}
      {profileOpen && (
        <section className="account-profiles" aria-label="Your profile">
          <div className="log-head">
            <h2>Your profile</h2>
            <button type="button" onClick={() => setProfileOpen(false)}>Close</button>
          </div>
          <AccountProfileForm
            account={account}
            initial={account.profile}
            onSaved={(saved) => {
              setAccount((current) => ({ ...current, profile: saved, profileCompleted: true }))
              setProfileOpen(false)
            }}
          />
        </section>
      )}
    </div>
  )
}

function BackupCodes() {
  const [code, setCode] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      setCodes(await api.replaceBackupCodes(code))
      setCode('')
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : ''
      setError(message === 'unauthorized' ? 'That authenticator code was not accepted.' : (message || 'Backup codes could not be replaced.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="signin" onSubmit={(event) => void submit(event)}>
      <p className="note">Authenticator is on. Enter the current 6-digit code to replace the backup codes.</p>
      <label>
        Current authenticator code
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </label>
      <button type="submit" disabled={busy}>{busy ? 'Replacing…' : 'Replace backup codes'}</button>
      {codes && (
        <ul className="backup-codes">
          {codes.map((item) => <li key={item}><code>{item}</code></li>)}
        </ul>
      )}
      {error && <p className="warn">{error}</p>}
    </form>
  )
}

function WorkspaceControls({ account }: { account: Account }) {
  const workspaces = account.workspaces ?? []
  const selected = typeof localStorage !== 'undefined' ? localStorage.getItem('observer.org') : null
  const current = workspaces.find((workspace) => workspace.id === selected) ?? workspaces.find((workspace) => workspace.id === account.id) ?? workspaces[0]
  const paid = paidAccount(account)
  const legacy = account.alerts.legacy === true || (account.alerts.legacy == null && account.alerts.plan === 'team')
  const owner = current?.role === 'owner'
  const [operators, setOperators] = useState(account.alerts.operatorQuantity ?? 0)
  const [extraViewers, setExtraViewers] = useState(account.alerts.viewerAddonQuantity ?? 0)
  const [members, setMembers] = useState<{ userId: string; email: string; role: 'owner' | 'operator' | 'viewer' }[]>([])
  const [invites, setInvites] = useState<{ id: string; email: string; role: 'operator' | 'viewer' }[]>([])
  const [seatBusy, setSeatBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<'operator' | 'viewer'>('viewer')
  const [clientName, setClientName] = useState('')
  const [kind, setKind] = useState('slack')
  const [target, setTarget] = useState('')
  const [secret, setSecret] = useState('')
  const [token, setToken] = useState('')
  const [label, setLabel] = useState('Read API')
  const [error, setError] = useLoggedError()
  const [destinations, setDestinations] = useState<{ id: string; kind: string; lastError: string | null }[]>([])
  const [tokens, setTokens] = useState<{ label: string; createdAt: string }[]>([])

  useEffect(() => {
    if (!paidAccount(account) || !current || current.role === 'viewer') return
    let stop = false
    void api.destinations().then((rows) => {
      if (!stop) setDestinations(rows)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'Destinations could not be loaded'))
    })
    if (owner) {
      void api.apiTokens().then((rows) => {
        if (!stop) setTokens(rows)
      }).catch((reason: unknown) => {
        if (!stop) logError(errorText(reason, 'Read tokens could not be loaded'))
      })
      void api.roster().then((roster) => {
        if (stop) return
        setMembers(roster.members)
        setInvites(roster.invites)
      }).catch((reason: unknown) => {
        if (!stop) logError(errorText(reason, 'The roster could not be loaded'))
      })
    }
    return () => {
      stop = true
    }
  }, [account, current, owner])

  async function choose(id: string) {
    await Wardrive.disarmSite().catch(() => undefined)
    await Wardrive.stopDrive().catch(() => undefined)
    if (id === account.id) localStorage.removeItem('observer.org')
    else localStorage.setItem('observer.org', id)
    window.location.reload()
  }

  async function invite() {
    setError('')
    try {
      await api.inviteMember(email, role)
      track('invite_sent', { role })
      setEmail('')
      const roster = await api.roster()
      setMembers(roster.members)
      setInvites(roster.invites)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The invite could not be sent')
    }
  }

  async function saveSeats() {
    setError('')
    setSeatBusy(true)
    try {
      await api.updateAddons(operators, extraViewers)
      window.location.reload()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The seats could not be updated')
      setSeatBusy(false)
    }
  }

  async function refreshRoster() {
    const roster = await api.roster()
    setMembers(roster.members)
    setInvites(roster.invites)
  }

  async function addClient() {
    setError('')
    try {
      await api.addClientWorkspace(clientName)
      track('client_workspace_created')
      setClientName('')
      window.location.reload()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The workspace could not be added')
    }
  }

  async function addDestination() {
    setError('')
    setSecret('')
    try {
      const saved = await api.addDestination(kind, target)
      track('destination_added', { kind })
      setTarget('')
      if (saved.secret) setSecret(saved.secret)
      setDestinations(await api.destinations())
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The destination could not be saved')
    }
  }

  async function createToken() {
    setError('')
    try {
      const saved = await api.createApiToken(label)
      track('api_token_created')
      setToken(saved.token)
      setTokens(await api.apiTokens())
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The token could not be created')
    }
  }

  if (workspaces.length === 0) return null
  return (
    <div className="workspace-controls">
      {workspaces.length > 1 && (
        <label>
          Workspace
          <select aria-label="Workspace" value={current?.id ?? ''} onChange={(event) => void choose(event.target.value)}>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>{workspace.name} ({workspace.role})</option>
            ))}
          </select>
        </label>
      )}
      {paid && owner && (
        <>
          {!legacy && (
            <div className="account-row">
              <label>
                Operators, $25
                <input aria-label="Operator seats" type="number" min={0} max={100} value={operators} onChange={(event) => setOperators(Number(event.target.value))} />
              </label>
              <label>
                Extra viewers, $10
                <input aria-label="Extra viewer seats" type="number" min={0} max={100} value={extraViewers} onChange={(event) => setExtraViewers(Number(event.target.value))} />
              </label>
              <button type="button" onClick={() => void saveSeats()} disabled={seatBusy}>{seatBusy ? 'Saving…' : 'Update seats'}</button>
            </div>
          )}
          <div className="account-row">
            <label>
              Invite
              <input aria-label="Invite email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="email" />
            </label>
            <label>
              Role
              <select aria-label="Invite role" value={role} onChange={(event) => setRole(event.target.value === 'operator' ? 'operator' : 'viewer')}>
                <option value="viewer">Viewer</option>
                <option value="operator">Operator</option>
              </select>
            </label>
            <button type="button" onClick={() => void invite()}>Send invite</button>
          </div>
          <p className="note">
            {legacy
              ? 'This subscription keeps its earlier seat count. The owner counts as a seat. An invite past that quantity asks you to add a seat in the billing portal.'
              : `Three viewers are included${extraViewers > 0 ? `, plus ${extraViewers} paid` : ''}. Operators on this subscription: ${operators}. An invite does not add a seat by itself.`}
          </p>
          {(members.some((member) => member.role !== 'owner') || invites.length > 0) && (
            <ul className="diff-list">
              {members.filter((member) => member.role !== 'owner').map((member) => (
                <li key={member.userId}>
                  {member.email} · {member.role}
                  <button type="button" onClick={() => void api.removeMember(member.userId).then(refreshRoster).catch((reason: unknown) => {
                    setError(reason instanceof Error ? reason.message : 'The member could not be removed')
                  })}>Remove</button>
                </li>
              ))}
              {invites.map((invite) => (
                <li key={invite.id}>
                  {invite.email} · {invite.role} invite
                  <button type="button" onClick={() => void api.cancelInvite(invite.id).then(refreshRoster).catch((reason: unknown) => {
                    setError(reason instanceof Error ? reason.message : 'The invite could not be canceled')
                  })}>Cancel</button>
                </li>
              ))}
            </ul>
          )}
          <div className="account-row">
            <label>
              Client workspace
              <input aria-label="Client workspace name" value={clientName} onChange={(event) => setClientName(event.target.value)} />
            </label>
            <button type="button" onClick={() => void addClient()}>Add client</button>
          </div>
        </>
      )}
      {paidAccount(account) && current && current.role !== 'viewer' && (
        <>
          <div className="account-row">
            <label>
              Destination
              <select aria-label="Destination kind" value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="slack">Slack</option>
                <option value="teams">Teams</option>
                <option value="pagerduty">PagerDuty</option>
                <option value="generic">Signed webhook</option>
              </select>
            </label>
            <label>
              {kind === 'pagerduty' ? 'Routing key' : 'HTTPS URL'}
              <input aria-label="Destination target" value={target} onChange={(event) => setTarget(event.target.value)} />
            </label>
            <button type="button" onClick={() => void addDestination()}>Add destination</button>
          </div>
          {destinations.length > 0 && (
            <ul className="diff-list">
              {destinations.map((row) => (
                <li key={row.id}>
                  {row.kind}{row.lastError ? ` · ${row.lastError}` : ''}
                  <button type="button" onClick={() => void api.removeDestination(row.id).then(() => {
                    track('destination_removed', { kind: row.kind })
                    return api.destinations().then(setDestinations)
                  })}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {secret && <p className="note">Webhook secret, shown once: {secret}</p>}
        </>
      )}
      {paidAccount(account) && owner && (
        <>
          <div className="account-row">
            <label>
              API token label
              <input aria-label="API token label" value={label} onChange={(event) => setLabel(event.target.value)} />
            </label>
            <button type="button" onClick={() => void createToken()}>Create read token</button>
          </div>
          {token && <p className="note">Token, shown once: {token}</p>}
          {tokens.length > 0 && (
            <ul className="diff-list">
              {tokens.map((row) => (
                <li key={row.label}>
                  {row.label}
                  <button type="button" onClick={() => void api.revokeApiToken(row.label).then(() => api.apiTokens().then(setTokens))}>Revoke</button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p className="warn">{error}</p>}
    </div>
  )
}

export function useAccount(): Account | null {
  const [account, setAccount] = useState<Account | null>(null)
  useEffect(() => {
    if (!sessionToken()) return
    let stop = false
    void api.me().then((next) => {
      if (!stop) setAccount(next)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The account could not be loaded.'))
    })
    return () => {
      stop = true
    }
  }, [])
  return account
}
