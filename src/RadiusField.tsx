import { useEffect, useState } from 'react'
import { MAX_SITE_RADIUS_M, MIN_SITE_RADIUS_M } from '../shared/sites'
import { displayRadius, radiusFromInput, radiusInputBounds } from '../shared/units'
import { useUnitSystem } from './unitSystem'

export function RadiusField({
  meters,
  onMeters,
}: {
  meters: number
  onMeters: (meters: number) => void
}) {
  const system = useUnitSystem()
  const bounds = radiusInputBounds(system, MIN_SITE_RADIUS_M, MAX_SITE_RADIUS_M)
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => {
    setDraft(null)
  }, [system])
  return (
    <label>
      Radius ({system === 'imperial' ? 'ft' : 'm'})
      <input
        aria-label={system === 'imperial' ? 'Site radius in feet' : 'Site radius in meters'}
        type="number"
        min={bounds.min}
        max={bounds.max}
        value={draft ?? String(displayRadius(meters, system))}
        onChange={(event) => {
          const raw = event.target.value
          setDraft(raw)
          const parsed = Number(raw)
          if (Number.isFinite(parsed)) onMeters(radiusFromInput(parsed, system, MIN_SITE_RADIUS_M, MAX_SITE_RADIUS_M))
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  )
}
