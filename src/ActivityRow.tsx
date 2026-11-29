import { useEffect, useState, type ReactNode } from 'react'

export function shortWhen(iso: string): { short: string; full: string } {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return { short: iso, full: iso }
  const full = date.toLocaleString()
  const now = new Date()
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
  const short = sameDay
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return { short, full }
}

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
