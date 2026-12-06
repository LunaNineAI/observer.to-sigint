import { signalOrientation, type NearbyBusiness } from '../../shared/nearbyBusiness'
import { WindowedList } from '../WindowedList'
import { formatFixedLength } from '../../shared/units'
import { useUnitSystem } from '../unitSystem'
import { postalLabel } from '../../shared/postal'
import { openRowId } from '../../shared/search'
import type { SignalRow } from '../../shared/sources'
import { useScrollToSearch } from '../searchFocus'
import { SignalLegend, SignalStack } from '../SignalStack'
import type { OpenRow } from '../types'

export function OpenList({
  focusId = null,
  rows,
  businesses = [],
  onShow,
  nameFor,
  draftFor,
  rename,
}: {
  focusId?: string | null
  rows: OpenRow[]
  businesses?: NearbyBusiness[]
  onShow: (row: OpenRow) => void
  nameFor: (id: string, fallback: string) => string
  draftFor: (id: string, fallback: string) => string
  rename: (id: string, value: string) => void
}) {
  const system = useUnitSystem()
  useScrollToSearch(focusId)
  if (rows.length === 0) return <p className="empty">No open or Enhanced Open networks saved yet.</p>
  return (
    <div className="panel">
      <SignalLegend />
      <WindowedList
        items={rows}
        estimateSize={180}
        getKey={(row) => openRowId(row)}
        focusId={focusId}
        matchesFocus={(row, id) => openRowId(row) === id}
        renderItem={(row) => {
          const id = openRowId(row)
          const orientation = signalOrientation({
            wifi: row.bssids.map((bssid) => ({ bssid, ssid: row.ssid, hidden: row.hidden })),
            businesses,
          })
          const signals: SignalRow[] = [{ kind: 'wifi', title: row.label, detail: `${row.bestRssi} dBm · ${row.bssidCount} radio${row.bssidCount === 1 ? '' : 's'}` }]
          if (row.lat != null && row.lon != null) signals.push({ kind: 'gps', title: 'Fix', detail: `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}` })
          return (
            <div className="open-card" data-search-id={id}>
              <SignalStack
                id={id}
                fallback={row.label}
                signals={signals}
                assumed={orientation.assumed}
                business={orientation.business}
                draftFor={draftFor}
                rename={rename}
              />
              <p>{row.security === 'owe' ? 'Enhanced Open' : 'Open'} · channels {row.channels.join(', ') || 'unknown'}</p>
              <p>{row.address ?? 'Open a place card on the map to save an address.'}</p>
              {row.elevationM != null && <p>Ground elevation {formatFixedLength(row.elevationM, system)} (Open-Meteo)</p>}
              {postalLabel(row.postalCodes) && <p>{postalLabel(row.postalCodes)}</p>}
              {row.floor != null && <p>Floor {row.floor}</p>}
              {row.lat != null && row.lon != null && (
                <button type="button" onClick={() => onShow({ ...row, label: nameFor(id, row.label) })}>Show on map</button>
              )}
            </div>
          )
        }}
      />
    </div>
  )
}
