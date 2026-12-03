import type { MotionFilter } from '../shared/mobility'
import { SIGNAL_COLORS, SIGNAL_KINDS, SIGNAL_NAMES, type SignalKind } from '../shared/sources'
import type { SecurityLabel } from '../shared/types'
import { SECURITY_COLORS } from './types'

export const SITE_FILTER_COLOR = '#e6b15c'

export function ViewFilterBar({
  kinds,
  onToggleKind,
  showSites,
  onToggleSites,
  motion,
  motionCounts,
  onToggleMotion,
  showQuiet,
  quietCount,
  onToggleQuiet,
  showReach,
  onToggleReach,
  securities,
  hidden,
  onToggleSecurity,
}: {
  kinds: ReadonlySet<SignalKind>
  onToggleKind: (kind: SignalKind) => void
  showSites: boolean
  onToggleSites: () => void
  motion: ReadonlySet<MotionFilter>
  motionCounts: { static: number; moving: number }
  onToggleMotion: (kind: MotionFilter) => void
  showQuiet: boolean
  quietCount: number
  onToggleQuiet: () => void
  showReach: boolean
  onToggleReach: () => void
  securities: readonly { label: SecurityLabel; count: number }[]
  hidden: ReadonlySet<SecurityLabel>
  onToggleSecurity: (label: SecurityLabel) => void
}) {
  return (
    <div className="view-filters" role="group" aria-label="Signal filters">
      {SIGNAL_KINDS.map((kind) => {
        const on = kinds.has(kind)
        return (
          <button
            key={kind}
            type="button"
            className={on ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={on}
            onClick={() => onToggleKind(kind)}
          >
            <i style={{ background: SIGNAL_COLORS[kind] }} />
            {SIGNAL_NAMES[kind]}
          </button>
        )
      })}
      <button
        type="button"
        className={showSites ? 'filter-chip active' : 'filter-chip'}
        aria-pressed={showSites}
        onClick={onToggleSites}
      >
        <i style={{ background: SITE_FILTER_COLOR }} />
        Sites
      </button>
      {(['static', 'moving'] as const).map((kind) => {
        const on = motion.has(kind)
        return (
          <button
            key={kind}
            type="button"
            className={on ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={on}
            onClick={() => onToggleMotion(kind)}
          >
            {kind === 'static' ? 'Static' : 'Moving'}
            <span>{motionCounts[kind]}</span>
          </button>
        )
      })}
      <button
        type="button"
        className={showQuiet ? 'filter-chip active' : 'filter-chip'}
        aria-pressed={showQuiet}
        onClick={onToggleQuiet}
      >
        Not broadcasting
        <span>{quietCount}</span>
      </button>
      <button
        type="button"
        className={showReach ? 'filter-chip active' : 'filter-chip'}
        aria-pressed={showReach}
        onClick={onToggleReach}
      >
        Reach
      </button>
      {securities.map((item) => {
        const on = !hidden.has(item.label)
        return (
          <button
            key={item.label}
            type="button"
            className={on ? 'filter-chip active' : 'filter-chip'}
            aria-pressed={on}
            onClick={() => onToggleSecurity(item.label)}
          >
            <i style={{ background: SECURITY_COLORS[item.label] }} />
            {item.label}
            <span>{item.count}</span>
          </button>
        )
      })}
    </div>
  )
}
