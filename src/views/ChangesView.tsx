import { useEffect, useState } from 'react'
import { dispositionLabel, type Disposition, type DispositionKind, type DispositionStatus } from '../../shared/disposition'
import type { ReviewOpen, ReviewRadio, ReviewSiteEvent, WeeklyReview } from '../../shared/review'
import {
  changeEventSearchId,
  changeFindingSearchId,
  changeOccupantSearchId,
  changeOpenSearchId,
  changeOwnedSearchId,
  changeRadioSearchId,
  changeRiskSearchId,
  changeWalkSearchId,
} from '../../shared/search'
import { api } from '../api'
import { track } from '../analytics'
import { ActivityRow, shortWhen } from '../ActivityRow'
import { useScrollToSearch } from '../searchFocus'
import { isDemoMode } from '../demo'
import { demoReview } from '../demoData'
import { DispositionControl } from '../DispositionControl'
import { sessionToken } from '../session'

export function ChangesView({
  focusId = null,
  paid = false,
  dispositions,
  onDisposition,
  onOpen,
}: {
  focusId?: string | null
  paid?: boolean
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
  onOpen: (radio: ReviewRadio) => void
}) {
  const [sample] = useState(() => (isDemoMode() ? demoReview() : null))
  const [reviewId, setReviewId] = useState<string | null>(sample?.id ?? null)
  const [history, setHistory] = useState<{ id: string; builtAt: string }[]>(sample ? [{ id: sample.id, builtAt: sample.builtAt }] : [])
  const [builtAt, setBuiltAt] = useState<string | null>(sample?.builtAt ?? null)
  const [digest, setDigest] = useState<WeeklyReview | null>(sample?.digest ?? null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const signedIn = Boolean(sessionToken())
  useScrollToSearch(focusId)

  async function load(id?: string) {
    const [review, reviews] = await Promise.all([api.review(id), api.reviews()])
    setHistory(reviews)
    setReviewId(review.id ?? id ?? reviews[0]?.id ?? null)
    setBuiltAt(review.builtAt)
    setDigest(review.digest)
    if (review.digest) track('review_opened')
  }

  useEffect(() => {
    if (sample || !signedIn) return
    void load().catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : 'The review could not be loaded')
    })
  }, [signedIn, sample])

  async function build() {
    setBusy(true)
    setError('')
    try {
      const review = await api.buildReview()
      setReviewId(review.id)
      setBuiltAt(review.builtAt)
      setDigest(review.digest)
      track('review_built')
      setHistory(await api.reviews())
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The review could not be built')
    } finally {
      setBusy(false)
    }
  }

  if (!signedIn && !sample) {
    return <section className="card"><h2>Changes</h2><p>Sign in to see the weekly review.</p></section>
  }

  const events = [...(digest?.siteEvents ?? [])].sort(byAttention)
  const criticalEvents = events.filter((row) => row.severity === 'critical')
  const findings = digest?.siteFindings ?? []
  const walks = digest?.overdueWalks ?? []
  const openNetworks = digest?.openNetworks ?? []
  const owned = digest?.ownedChanges ?? []
  const occupants = digest?.occupantAlerts ?? []
  const highRisk = digest?.highRisk ?? []
  const newRadios = digest?.newRadios ?? []
  const newRemainder = digest?.newRadioRemainder ?? 0
  const newTotal = digest
    ? digest.newAccessPoints + digest.newAdvertisers + digest.newCells
    : 0
  const hasNew = newTotal > 0 || newRadios.length > 0 || newRemainder > 0
  const hasAnything = digest != null && (
    events.length > 0
    || highRisk.length > 0
    || findings.length > 0
    || walks.length > 0
    || openNetworks.length > 0
    || owned.length > 0
    || occupants.length > 0
    || hasNew
  )

  return (
    <section className="card">
      <div className="log-head">
        <div>
          <h2>Changes</h2>
          <p>
            {builtAt ? `Built ${new Date(builtAt).toLocaleString()}.` : 'No review has been stored yet.'}
            {sample ? ' Sample review. Nothing is saved.' : ''}
          </p>
        </div>
        {!sample && (
          <div className="actions">
            <button type="button" onClick={() => void build()} disabled={busy}>{busy ? 'Building…' : digest ? 'Build again' : 'Build review'}</button>
            <button type="button" onClick={() => void downloadArchive(paid, setError)}>
              {paid ? 'Download findings archive' : 'Findings archive is on Pro'}
            </button>
            {reviewId && (
              <>
                <button type="button" onClick={() => void download(reviewId, 'md')}>Download review</button>
                <button type="button" onClick={() => void download(reviewId, 'csv')}>Download radios</button>
              </>
            )}
          </div>
        )}
      </div>
      {history.length > 1 && (
        <label>
          Stored reviews
          <select aria-label="Stored reviews" value={reviewId ?? ''} onChange={(event) => void load(event.target.value)}>
            {history.map((row) => <option key={row.id} value={row.id}>{new Date(row.builtAt).toLocaleString()}</option>)}
          </select>
        </label>
      )}
      {error && <p className="warn">{error}</p>}
      {digest && hasAnything && (
        <ul className="summary-counts">
          {criticalEvents.length > 0 && <li>{countLabel(criticalEvents.length, 'critical event')}</li>}
          {highRisk.length > 0 && <li>{countLabel(highRisk.length, 'high-risk radio')}</li>}
          {findings.length > 0 && <li>{countLabel(findings.length, 'finding')}</li>}
          {walks.length > 0 && <li>{countLabel(walks.length, 'walk due', 'walks due')}</li>}
          {openNetworks.length > 0 && <li>{countLabel(openNetworks.length, 'open network')}</li>}
          {owned.length > 0 && <li>{countLabel(owned.length, 'owned-network change')}</li>}
          {occupants.length > 0 && <li>{countLabel(occupants.length, 'occupant alert')}</li>}
          {(newTotal || newRadios.length + newRemainder) > 0 && (
            <li>{countLabel(newTotal || newRadios.length + newRemainder, 'new radio')}</li>
          )}
        </ul>
      )}
      {digest && !hasAnything && <p className="empty">Nothing new in this review.</p>}
      {digest && events.length > 0 && (
        <section className="review-section">
          <h3>Site events</h3>
          <ul className="activity-list">
            {events.map((row) => {
              const id = changeEventSearchId(row.site, row.label, row.at)
              return (
                <ActivityRow
                  key={id}
                  searchId={id}
                  text={`${row.site}: ${row.label}`}
                  when={row.at}
                  chip={row.severity === 'critical' ? 'Critical' : 'Review'}
                  critical={row.severity === 'critical'}
                  forceOpen={focusId === id}
                  details={<p>{row.bssid}. {new Date(row.at).toLocaleString()}.</p>}
                />
              )
            })}
          </ul>
        </section>
      )}
      {digest && highRisk.length > 0 && (
        <section className="review-section">
          <h3>High risk from public research</h3>
          <ul className="activity-list">
            {highRisk.map((row) => {
              const id = changeRiskSearchId(row.kind, row.id, row.name)
              const disposition = row.kind && row.id
                ? dispositions.find((item) => item.kind === row.kind && item.id === row.id) ?? null
                : null
              const status = disposition?.status ?? row.status
              return (
                <ActivityRow
                  key={id}
                  searchId={id}
                  text={`${row.name}: ${row.reason}`}
                  chip={status ? dispositionLabel(status) : 'Open'}
                  critical
                  forceOpen={focusId === id}
                  details={row.kind && row.id ? (
                    <DispositionControl
                      compact
                      kind={row.kind}
                      id={row.id}
                      disposition={disposition}
                      onSave={onDisposition}
                    />
                  ) : undefined}
                />
              )
            })}
          </ul>
        </section>
      )}
      {digest && findings.length > 0 && (
        <ReviewList title="Site findings" rows={findings.map((row) => ({
          id: changeFindingSearchId(row.site, row.label),
          text: `${row.site}: ${row.label}`,
        }))} />
      )}
      {digest && walks.length > 0 && (
        <ReviewList title="Walks due" rows={walks.map((row) => ({
          id: changeWalkSearchId(row.site, row.dueAt),
          text: `${row.site} due ${new Date(row.dueAt).toLocaleDateString()}`,
        }))} />
      )}
      {digest && openNetworks.length > 0 && (
        <ReviewList title="Open networks" rows={openNetworks.map((row) => ({
          id: changeOpenSearchId(row.name, row.security),
          text: openNetworkText(row),
        }))} />
      )}
      {digest && owned.length > 0 && (
        <ReviewList title="Owned-network changes" rows={owned.map((row, index) => ({
          id: changeOwnedSearchId(row.text, index),
          text: row.text,
        }))} />
      )}
      {digest && occupants.length > 0 && (
        <ReviewList title="Occupant alerts" rows={occupants.map((row) => ({
          id: changeOccupantSearchId(row.site, row.detail, row.at),
          text: `${row.site}: ${row.detail}`,
        }))} />
      )}
      {digest && hasNew && (
        <section className="review-section">
          <h3>New since the previous review</h3>
          <ul className="diff-list">
            <li>Access points: {digest.newAccessPoints}</li>
            <li>Bluetooth advertisers: {digest.newAdvertisers}</li>
            <li>Towers: {digest.newCells}</li>
          </ul>
          {newRadios.length > 0 && (
            <ul className="activity-list">
              {newRadios.map((radio) => {
                const id = changeRadioSearchId(radio.kind, radio.id)
                const seen = shortWhen(radio.firstSeen)
                return (
                  <li key={id} className="activity-row" data-search-id={id}>
                    <div className="activity-toggle static">
                      <button type="button" onClick={() => onOpen(radio)}>{radio.label}</button>
                      <span className="activity-text">{radio.kind} · first seen</span>
                      <time dateTime={radio.firstSeen} title={seen.full}>{seen.short}</time>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {newRemainder > 0 && <p className="note">{newRemainder} more new radios are in the download.</p>}
        </section>
      )}
    </section>
  )
}

function byAttention(a: ReviewSiteEvent, b: ReviewSiteEvent): number {
  if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1
  return Date.parse(b.at) - Date.parse(a.at)
}

function openNetworkText(row: ReviewOpen): string {
  const place = row.place ? ` at ${row.place}` : ''
  return `${row.name} (${row.security})${place}`
}

function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
}

async function downloadArchive(paid: boolean, setError: (message: string) => void) {
  if (!paid) {
    setError('The findings archive is on Pro and Team.')
    return
  }
  try {
    const blob = await api.findingsArchive()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'findings.zip'
    link.click()
    URL.revokeObjectURL(url)
    track('findings_archive_downloaded')
    setError('')
  } catch (reason: unknown) {
    setError(reason instanceof Error ? reason.message : 'The archive could not be downloaded')
  }
}

async function download(id: string, kind: 'md' | 'csv') {
  const blob = await api.reviewFile(id, kind)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = kind === 'md' ? 'review.md' : 'review.csv'
  link.click()
  URL.revokeObjectURL(url)
  track('review_downloaded', { kind })
}

function ReviewList({ title, rows }: { title: string; rows: { id: string; text: string }[] }) {
  return (
    <section className="review-section">
      <h3>{title}</h3>
      <ul className="activity-list">
        {rows.map((row) => <ActivityRow key={row.id} searchId={row.id} text={row.text} />)}
      </ul>
    </section>
  )
}
