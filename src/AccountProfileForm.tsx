import { useState, type FormEvent } from 'react'
import { useLoggedError } from './OutputLog'
import { api } from './api'
import { identifyAccount, track } from './analytics'
import {
  AUDIENCES,
  AUDIENCE_LABELS,
  COMPANY_SIZES,
  COMPANY_SIZE_LABELS,
  INDUSTRIES,
  INDUSTRY_LABELS,
  PLACE_COUNTS,
  PLACE_COUNT_LABELS,
  USECASES,
  USECASE_LABELS,
  type AccountProfile,
  type Audience,
  type CompanySize,
  type Industry,
  type PlaceCount,
  type Usecase,
} from '../shared/profile'
import type { Account } from './api'

const EMPTY: AccountProfile = {
  firstName: '',
  lastName: '',
  title: '',
  company: '',
  website: '',
  industry: 'firm',
  companySize: '1',
  linkedin: '',
  x: '',
  usecase: 'walk',
  audience: 'organization',
  placeCount: '1',
  planNote: '',
}

export function AccountProfileForm({
  account,
  initial,
  onSaved,
}: {
  account: Pick<Account, 'id' | 'email' | 'alerts' | 'workspaces' | 'consent'>
  initial: AccountProfile | null
  onSaved: (profile: AccountProfile) => void
}) {
  const [draft, setDraft] = useState<AccountProfile>(initial ?? EMPTY)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)

  function set<K extends keyof AccountProfile>(key: K, value: AccountProfile[K]) {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveProfile(draft)
      if (!saved) throw new Error('The profile could not be saved')
      track('survey_completed', {
        usecase: saved.usecase,
        industry: saved.industry,
        companySize: saved.companySize,
        audience: saved.audience,
        placeCount: saved.placeCount,
      })
      identifyAccount({ ...account, consent: { ...account.consent, accepted: true }, profile: saved })
      onSaved(saved)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The profile could not be saved')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="profile-form" onSubmit={(event) => void submit(event)}>
      <fieldset>
        <legend>You</legend>
        <label>
          First name
          <input value={draft.firstName} required maxLength={80} onChange={(event) => set('firstName', event.target.value)} />
        </label>
        <label>
          Last name
          <input value={draft.lastName} required maxLength={80} onChange={(event) => set('lastName', event.target.value)} />
        </label>
        <label>
          Title
          <input value={draft.title} required maxLength={80} onChange={(event) => set('title', event.target.value)} />
        </label>
        <label>
          Email
          <input value={account.email} readOnly />
        </label>
        <label>
          Date of birth
          <input type="date" value={account.consent.bornOn ?? ''} readOnly />
        </label>
        <label>
          LinkedIn
          <input value={draft.linkedin} maxLength={200} placeholder="https://www.linkedin.com/in/…" onChange={(event) => set('linkedin', event.target.value)} />
        </label>
        <label>
          X
          <input value={draft.x} maxLength={16} placeholder="handle" onChange={(event) => set('x', event.target.value)} />
        </label>
      </fieldset>
      <fieldset>
        <legend>Your business</legend>
        <label>
          Company
          <input value={draft.company} required maxLength={120} onChange={(event) => set('company', event.target.value)} />
        </label>
        <label>
          Company website
          <input value={draft.website} maxLength={200} placeholder="https://" onChange={(event) => set('website', event.target.value)} />
        </label>
        <label>
          Industry
          <select value={draft.industry} onChange={(event) => set('industry', event.target.value as Industry)}>
            {INDUSTRIES.map((item) => <option key={item} value={item}>{INDUSTRY_LABELS[item]}</option>)}
          </select>
        </label>
        <label>
          Company size
          <select value={draft.companySize} onChange={(event) => set('companySize', event.target.value as CompanySize)}>
            {COMPANY_SIZES.map((item) => <option key={item} value={item}>{COMPANY_SIZE_LABELS[item]}</option>)}
          </select>
        </label>
      </fieldset>
      <fieldset>
        <legend>How you plan to use Observer</legend>
        <label>
          Primary use
          <select value={draft.usecase} onChange={(event) => set('usecase', event.target.value as Usecase)}>
            {USECASES.map((item) => <option key={item} value={item}>{USECASE_LABELS[item]}</option>)}
          </select>
        </label>
        <label>
          Whose places
          <select value={draft.audience} onChange={(event) => set('audience', event.target.value as Audience)}>
            {AUDIENCES.map((item) => <option key={item} value={item}>{AUDIENCE_LABELS[item]}</option>)}
          </select>
        </label>
        <label>
          Places in the next year
          <select value={draft.placeCount} onChange={(event) => set('placeCount', event.target.value as PlaceCount)}>
            {PLACE_COUNTS.map((item) => <option key={item} value={item}>{PLACE_COUNT_LABELS[item]}</option>)}
          </select>
        </label>
        <label>
          What should the first walks answer?
          <textarea value={draft.planNote} maxLength={500} rows={4} onChange={(event) => set('planNote', event.target.value)} />
        </label>
      </fieldset>
      {error && <p className="warn">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'}</button>
    </form>
  )
}
