import { useId } from 'react'
import { stateCode, unitedStateOptions, zipCode } from '../../shared/places'
import { asSiteAddress, type SiteAddress, type SitePlaceKind } from '../../shared/sites'

export interface SiteAddressInput {
  kind: '' | SitePlaceKind
  city: string
  region: string
  postal: string
}

const KINDS: { kind: SitePlaceKind; label: string }[] = [
  { kind: 'house', label: 'House' },
  { kind: 'business', label: 'Business' },
  { kind: 'apartment', label: 'Apartment' },
]

export function emptySiteAddressInput(): SiteAddressInput {
  return { kind: '', city: '', region: '', postal: '' }
}

export function siteAddressFromInput(input: SiteAddressInput): SiteAddress | null {
  return asSiteAddress({
    kind: input.kind,
    city: input.city,
    region: input.region,
    postal: input.postal,
  })
}

export function siteAddressGap(input: SiteAddressInput): string | null {
  if (siteAddressFromInput(input)) return null
  if (input.kind !== 'house' && input.kind !== 'business' && input.kind !== 'apartment') {
    return 'Say whether this is a house, a business, or an apartment'
  }
  if (!siteAddressFromInput({ ...input, region: 'CO', postal: '80202' })) return 'Enter the city'
  if (!stateCode(input.region)) return 'Choose a state'
  if (!input.postal.trim()) return 'Enter the ZIP'
  if (!zipCode(input.postal)) return 'Enter a 5-digit ZIP'
  return 'Enter the city, state, and ZIP'
}

export function SitePlaceCorrection({
  postal,
  region,
  onPostal,
  onRegion,
}: {
  postal?: string
  region?: string
  onPostal: (postal: string) => void
  onRegion: (region: string) => void
}) {
  if (!postal && !region) return null
  return (
    <div className="actions">
      {region && <button type="button" onClick={() => onRegion(region)}>Use {region}</button>}
      {postal && <button type="button" onClick={() => onPostal(postal)}>Use {postal}</button>}
    </div>
  )
}

export function SiteAddressFields({
  value,
  onChange,
}: {
  value: SiteAddressInput
  onChange: (next: SiteAddressInput) => void
}) {
  const group = useId()
  const states = unitedStateOptions()
  return (
    <fieldset className="site-address">
      <legend>What kind of place is this?</legend>
      <div className="place-kinds" role="radiogroup" aria-label="Place type">
        {KINDS.map((item) => (
          <label key={item.kind}>
            <input
              type="radio"
              name={group}
              value={item.kind}
              checked={value.kind === item.kind}
              onChange={() => onChange({ ...value, kind: item.kind })}
            />
            {item.label}
          </label>
        ))}
      </div>
      <label>
        City
        <input
          aria-label="City"
          autoComplete="address-level2"
          value={value.city}
          maxLength={80}
          onChange={(event) => onChange({ ...value, city: event.target.value })}
        />
      </label>
      <label>
        State
        <select
          aria-label="State"
          autoComplete="address-level1"
          value={value.region}
          onChange={(event) => onChange({ ...value, region: event.target.value })}
        >
          <option value="">Select a state</option>
          {states.map((state) => (
            <option key={state.code} value={state.code}>{state.name}</option>
          ))}
        </select>
      </label>
      <label>
        ZIP
        <input
          aria-label="ZIP"
          autoComplete="postal-code"
          inputMode="numeric"
          value={value.postal}
          maxLength={10}
          placeholder="12345"
          onChange={(event) => onChange({ ...value, postal: event.target.value })}
        />
      </label>
    </fieldset>
  )
}
