import { useEffect, useState } from 'react'
import { api } from './api'
import {
  AUDIENCE_LABELS,
  COMPANY_SIZE_LABELS,
  INDUSTRY_LABELS,
  PLACE_COUNT_LABELS,
  USECASE_LABELS,
  type Audience,
  type CompanySize,
  type Industry,
  type PlaceCount,
  type Usecase,
} from '../shared/profile'

type Row = Awaited<ReturnType<typeof api.adminProfiles>>[number]

export function AccountProfiles({ onClose }: { onClose: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let stop = false
    void api.adminProfiles().then((profiles) => {
      if (!stop) setRows(profiles)
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'The profiles could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [])

  return (
    <section className="account-profiles" aria-label="Account profiles">
      <div className="log-head">
        <h2>Accounts</h2>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      {error && <p className="warn">{error}</p>}
      {!rows && !error && <p className="note">Loading accounts.</p>}
      {rows && rows.length === 0 && <p className="empty">No accounts yet.</p>}
      {rows && rows.map((row) => {
        const profile = row.profile
        return (
          <article key={row.id} className="card">
            <h3>{profile ? `${profile.firstName} ${profile.lastName}` : row.email}</h3>
            <p>{row.email}</p>
            <p>{row.plan} · {row.status} · joined {new Date(row.createdAt).toLocaleDateString()}</p>
            {profile ? (
              <>
                <p>{profile.title} at {profile.company}</p>
                <p>{INDUSTRY_LABELS[profile.industry as Industry]} · {COMPANY_SIZE_LABELS[profile.companySize as CompanySize]}</p>
                <p>{USECASE_LABELS[profile.usecase as Usecase]} · {AUDIENCE_LABELS[profile.audience as Audience]} · {PLACE_COUNT_LABELS[profile.placeCount as PlaceCount]} places</p>
                {profile.website && <p>{profile.website}</p>}
                {profile.linkedin && <p>{profile.linkedin}</p>}
                {profile.x && <p>@{profile.x}</p>}
                {profile.planNote && <p>{profile.planNote}</p>}
              </>
            ) : <p className="note">Profile not completed.</p>}
          </article>
        )
      })}
    </section>
  )
}
