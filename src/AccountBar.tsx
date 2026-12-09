import { useEffect, useState } from 'react'
import { errorText, logError } from '../shared/outputLog'
import { useLoggedError } from './OutputLog'
import type { AccountScore } from '../shared/score'
import { api, machineAccount, type Account } from './api'
import { track } from './analytics'
import { isDemoMode } from './demo'
import { useOffsiteSync } from './offsitePref'
import { Wardrive } from './native/drive'
import type { UnitSystem } from '../shared/units'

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
  const [score, setScore] = useState<AccountScore | null>(null)
  const [observationDays, setObservationDays] = useState(90)
  const [open, setOpen] = useState(false)
  const [sync] = useOffsiteSync()
  const staff = account.staff === true && !isDemoMode()

  useEffect(() => {
    setAccount(incoming)
  }, [incoming])

  useEffect(() => {
    if (isDemoMode() || !sync) return
    let stop = false
    void api.score().then((next) => {
      if (!stop) setScore(next)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The score could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [account.id, sync])

  useEffect(() => {
    let stop = false
    void api.retention().then((retention) => {
      if (!stop) setObservationDays(retention.observationDays)
    }).catch((reason: unknown) => {
      if (!stop) logError(errorText(reason, 'The observation window could not be loaded'))
    })
    return () => {
      stop = true
    }
  }, [account.id])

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

  return (
    <div className="account">
      <div className="account-bar">
        {score && !isDemoMode() && <span>{score.points} points · {score.title}</span>}
        {staff && <button type="button" onClick={() => void openAnalytics()}>Analytics</button>}
        <button type="button" aria-expanded={open} aria-controls="account-panel" onClick={() => setOpen((value) => !value)}>Account</button>
      </div>
      {account.suspended && <p className="warn">This account is suspended.</p>}
      {open && (
        <div className="account-panel" id="account-panel">
          <WorkspaceControls account={account} />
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
          {error && <p className="warn">{error}</p>}
        </div>
      )}
    </div>
  )
}

function WorkspaceControls({ account }: { account: Account }) {
  const workspaces = account.workspaces ?? []
  const selected = typeof localStorage !== 'undefined' ? localStorage.getItem('observer.org') : null
  const current = workspaces.find((workspace) => workspace.id === selected) ?? workspaces.find((workspace) => workspace.id === account.id) ?? workspaces[0]
  const owner = current?.role === 'owner'
  const [clientName, setClientName] = useState('')
  const [kind, setKind] = useState('slack')
  const [target, setTarget] = useState('')
  const [secret, setSecret] = useState('')
  const [token, setToken] = useState('')
  const [label, setLabel] = useState('Read API')
  const [error, setError] = useLoggedError()
  const [destinations, setDestinations] = useState<{ id: string; kind: string; lastError: string | null }[]>([])
  const [tokens, setTokens] = useState<{ label: string; createdAt: string }[]>([])
  const [sync] = useOffsiteSync()

  useEffect(() => {
    if (!sync || !current || current.role === 'viewer') return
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
    }
    return () => {
      stop = true
    }
  }, [account, current, owner, sync])

  async function choose(id: string) {
    await Wardrive.disarmSite().catch(() => undefined)
    await Wardrive.stopDrive().catch(() => undefined)
    if (id === account.id) localStorage.removeItem('observer.org')
    else localStorage.setItem('observer.org', id)
    window.location.reload()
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

  if (!sync) {
    return <p className="note">Destinations and read tokens are used when offsite sync is on.</p>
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
      {owner && (
        <>
          <div className="account-row">
            <label>
              Client workspace
              <input aria-label="Client workspace name" value={clientName} onChange={(event) => setClientName(event.target.value)} />
            </label>
            <button type="button" onClick={() => void addClient()}>Add client</button>
          </div>
        </>
      )}
      {current && current.role !== 'viewer' && (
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
      {owner && (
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
  const [sync] = useOffsiteSync()
  const [account, setAccount] = useState<Account | null>(null)
  useEffect(() => {
    if (isDemoMode()) return
    let stop = false
    void api.me().then((next) => {
      if (!stop) setAccount(next)
    }).catch((reason: unknown) => {
      if (stop) return
      setAccount(machineAccount())
      logError(errorText(reason, 'The server could not be reached. This machine keeps its own journal.'))
    })
    return () => {
      stop = true
    }
  }, [sync])
  return account
}
