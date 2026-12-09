import { useEffect, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import { alarmArmed, validTimeZone, type OccupantSettings, type SiteAlarmHours } from '../../shared/occupancy'
import { api } from '../api'
import { offsiteSync } from '../offsitePref'

export function AlarmHours({ siteId }: { siteId: string }) {
  const [settings, setSettings] = useState<OccupantSettings | null>(null)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [now, setNow] = useState(() => new Date())
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const saved = settings?.siteHours?.[siteId]

  useEffect(() => {
    if (!offsiteSync()) return
    let stop = false
    void api.occupantSettings().then((next) => {
      if (stop) return
      setSettings(next)
      const hours = next.siteHours[siteId]
      setStart(hours ? clock(hours.startMinute) : '')
      setEnd(hours ? clock(hours.endMinute) : '')
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'Alarm hours could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [siteId])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  async function save(nextHours: SiteAlarmHours | null) {
    setBusy(true)
    setError('')
    try {
      const current = await api.occupantSettings()
      const siteHours = { ...current.siteHours }
      if (nextHours) siteHours[siteId] = nextHours
      else delete siteHours[siteId]
      const savedSettings = await api.saveOccupantSettings({ ...current, siteHours })
      setSettings(savedSettings)
      const hours = savedSettings.siteHours[siteId]
      setStart(hours ? clock(hours.startMinute) : '')
      setEnd(hours ? clock(hours.endMinute) : '')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Alarm hours could not be saved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="review-section">
      <h3>Normal hours</h3>
      <p className="owned-help">
        Outside this window the alarm is armed. Movement in a room sends one alert. A pet-like motion does not.
        The clock is this Mac&apos;s time zone{saved ? `, ${saved.timeZone}` : ''}. Listening starts when this Mac has an allowed node address. {label(saved, now)}.
      </p>
      <div className="actions">
        <label>
          From
          <input aria-label="Normal hours start" type="time" value={start} onChange={(event) => setStart(event.target.value)} />
        </label>
        <label>
          Until
          <input aria-label="Normal hours end" type="time" value={end} onChange={(event) => setEnd(event.target.value)} />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const startMinute = minutes(start)
            const endMinute = minutes(end)
            const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
            if (startMinute == null || endMinute == null) {
              setError('Choose a start and an end.')
              return
            }
            if (!validTimeZone(timeZone)) {
              setError('This Mac has no time zone the alarm can store.')
              return
            }
            void save({ startMinute, endMinute, timeZone })
          }}
        >
          Save hours
        </button>
        <button type="button" disabled={busy || !saved} onClick={() => void save(null)}>Clear hours</button>
      </div>
      {error && <p className="warn">{error}</p>}
    </section>
  )
}

function label(hours: SiteAlarmHours | undefined, now: Date): string {
  if (!hours || hours.startMinute === hours.endMinute) return 'The alarm is off'
  return alarmArmed(hours, now) ? 'The alarm is armed' : 'These hours are open'
}

function clock(minute: number): string {
  const hour = Math.floor(minute / 60)
  const rest = minute % 60
  return `${String(hour).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

function minutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}
