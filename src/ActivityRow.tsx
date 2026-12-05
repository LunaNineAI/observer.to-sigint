import { useEffect, useState, type ReactNode } from 'react'
import { shortWhen } from '../shared/seen'

export { shortWhen }

export function ActivityRow({
  searchId,
  text,
  when,
  chip,
  critical = false,
  forceOpen = false,
  details,
}: {
  searchId?: string | null
  text: string
  when?: string | null
  chip?: string | null
  critical?: boolean
  forceOpen?: boolean
  details?: ReactNode
}) {
  const time = when ? shortWhen(when) : null
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (forceOpen) setOpen(true)
  }, [forceOpen])
  const expandable = details != null
  return (
    <li
      className={critical ? 'activity-row critical' : 'activity-row'}
      data-search-id={searchId ?? undefined}
    >
      {expandable ? (
        <button
          type="button"
          className="activity-toggle"
          aria-expanded={open}
          title={time?.full}
          onClick={() => setOpen((current) => !current)}
        >
          <span className="activity-text">{text}</span>
          {chip && <span className="activity-chip">{chip}</span>}
          {time && <time dateTime={when ?? undefined}>{time.short}</time>}
        </button>
      ) : (
        <div className="activity-toggle static" title={time?.full}>
          <span className="activity-text">{text}</span>
          {chip && <span className="activity-chip">{chip}</span>}
          {time && <time dateTime={when ?? undefined}>{time.short}</time>}
        </div>
      )}
      {open && expandable && <div className="activity-details">{details}</div>}
    </li>
  )
}
