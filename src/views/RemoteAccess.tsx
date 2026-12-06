import { useEffect, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import { EXCLUSION_CAP } from '../../shared/hostBlock'
import { isPrivateIpv4 } from '../../shared/subnet'

interface BlockRow {
  ip: string
  pattern: 'sweep' | 'brute'
  until: number
  name: string | null
  summary: string
  applied: boolean
}

interface RemoteState {
  brute: boolean
  addresses: boolean
  alerts: boolean
  exclusions: string[]
  note: string
  blocks: BlockRow[]
}

export function RemoteAccess() {
  const bridge = window.wifiMapping?.remoteAccess
  const [state, setState] = useState<RemoteState | null>(null)
  const [address, setAddress] = useState('')
  const [error, setError] = useLoggedError()

  useEffect(() => {
    if (!bridge) return
    let stop = false
    const load = () => {
      void bridge.status().then((next) => {
        if (!stop) setState(next)
      }).catch(() => {
        if (!stop) setError('Remote access protection could not be read.')
      })
    }
    load()
    const timer = window.setInterval(load, 5_000)
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [bridge])

  async function save(patch: { brute?: boolean; addresses?: boolean; alerts?: boolean; exclusions?: string[] }) {
    if (!bridge) return
    setError('')
    try {
      setState(await bridge.update(patch))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The setting could not be saved.')
    }
  }

  if (!bridge) return <p className="note">Remote access protection runs in the Observer Mac app.</p>

  return (
    <div>
      <h3>Remote access protection</h3>
      <p>Blocks an address on this Mac after it sweeps the decoys or repeats one decoy port. The decoy ports stay open, so the scan can still be profiled.</p>
      {!state && !error && <p>Reading this Mac.</p>}
      {state && (
        <>
          <ul className="diff-list">
            <li>
              <label>
                <input type="checkbox" checked={state.brute} onChange={(event) => void save({ brute: event.target.checked })} />
                {' '}Block brute-force attacks
              </label>
            </li>
            <li>
              <label>
                <input type="checkbox" checked={state.addresses} onChange={(event) => void save({ addresses: event.target.checked })} />
                {' '}Block malicious addresses
              </label>
            </li>
            <li>
              <label>
                <input type="checkbox" checked={state.alerts} onChange={(event) => void save({ alerts: event.target.checked })} />
                {' '}Real-time detection alerts
              </label>
            </li>
          </ul>
          <h3>Blocked connections</h3>
          {state.blocks.length === 0 ? <p>No address is blocked on this Mac.</p> : (
            <ul className="diff-list">
              {state.blocks.map((block) => (
                <li key={block.ip}>
                  <strong>{block.name || block.ip}</strong>
                  {block.name ? ` · ${block.ip}` : ''}
                  <p>{block.pattern === 'sweep' ? 'Port sweep' : 'Repeated port'}. {block.summary}</p>
                  <p>Until {new Date(block.until).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
                  {!block.applied && <p>This Mac did not apply the block. The decoy ports stay open.</p>}
                </li>
              ))}
            </ul>
          )}
          <h3>Exclusions</h3>
          <p>An excluded private address is still profiled. It is not blocked.</p>
          <form onSubmit={(event) => {
            event.preventDefault()
            const ip = address.trim()
            if (!isPrivateIpv4(ip)) {
              setError('Enter a private address on this network.')
              return
            }
            if (state.exclusions.includes(ip) || state.exclusions.length >= EXCLUSION_CAP) return
            setAddress('')
            void save({ exclusions: [...state.exclusions, ip] })
          }}>
            <input
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              placeholder="10.0.0.20"
              aria-label="Address to exclude"
              inputMode="decimal"
            />
            <button type="submit" disabled={state.exclusions.length >= EXCLUSION_CAP}>Exclude</button>
          </form>
          {state.exclusions.length > 0 && (
            <ul className="diff-list">
              {state.exclusions.map((ip) => (
                <li key={ip}>
                  {ip}
                  <button type="button" onClick={() => void save({ exclusions: state.exclusions.filter((item) => item !== ip) })}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          {state.note && <p className="note">{state.note}</p>}
        </>
      )}
      {error && <p className="warn">{error}</p>}
    </div>
  )
}
