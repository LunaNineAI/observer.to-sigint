import { useEffect, useRef, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import type { ChangeLog, LoggedFinding, ReadingSummary } from '../../shared/changes'
import { dispositionLabel, dispositionOpen, siteEventId, type Disposition, type DispositionKind, type DispositionStatus } from '../../shared/disposition'
import { openHoursLabel } from '../../shared/placeRecord'
import type { ReviewOpen, ReviewWalk } from '../../shared/review'
import {
  changeEventSearchId,
  changeOccupantSearchId,
  changeOpenSearchId,
  changeOwnedSearchId,
  changeReadingSearchId,
  changeRiskSearchId,
  changeWalkSearchId,
} from '../../shared/search'
import { api } from '../api'
import { track } from '../analytics'
import { ActivityRow } from '../ActivityRow'
import { useScrollToSearch } from '../searchFocus'
import { isDemoMode } from '../demo'
import { demoReview, demoScans, demoSite } from '../demoData'
import { DispositionControl } from '../DispositionControl'
import { sessionToken } from '../session'

export function ChangesView({
  focusId = null,
  revision = 0,
  dispositions,
  onDisposition,
  siteId = null,
}: {
  focusId?: string | null
  revision?: number
  dispositions: Disposition[]
  onDisposition: (kind: DispositionKind, id: string, status: DispositionStatus | null, note: string) => Promise<void>
  siteId?: string | null
}) {
  const [sample] = useState(() => (isDemoMode() ? demoChangeLog() : null))
  const [log, setLog] = useState<ChangeLog | null>(sample)
  const [error, setError] = useLoggedError()
  const signedIn = Boolean(sessionToken())
  const tracked = useRef(false)
  useScrollToSearch(focusId)

  useEffect(() => {
    if (sample || !signedIn || !siteId) {
      if (!sample && !siteId) setLog(null)
      return
    }
    let stop = false
    void api.changes(siteId).then((next) => {
      if (stop) return
      setLog(next)
      setError('')
      if (!tracked.current) {
        tracked.current = true
        track('changes_opened')
      }
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'The log could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [signedIn, sample, revision, siteId])

  if (!signedIn && !sample) {
    return <section className="card"><h2>Changes</h2><p>Sign in to see findings and readings.</p></section>
  }

  const findings = log?.findings ?? []
  const readings = log?.readings ?? []
  const events = findings
  const criticalEvents = events.filter((row) => row.severity === 'critical')
  const openNetworks = log?.openNetworks ?? []
  const occupants = log?.occupantAlerts ?? []
  const walks = log?.overdueWalks ?? []
  const highRisk = log?.highRisk ?? []
  const owned = log?.ownedChanges ?? []
  const hasAnything = log != null && (
    events.length > 0
    || readings.length > 0
    || highRisk.length > 0
    || walks.length > 0
    || openNetworks.length > 0
    || occupants.length > 0
    || owned.length > 0
  )

  return (
    <section className="card">
      <div className="log-head">
        <div>
          <h2>Changes</h2>
          <p>
            {sample
              ? 'Sample log. Nothing is saved.'
              : 'Findings and readings update as scans arrive.'}
          </p>
        </div>
      </div>
      {error && <p className="warn">{error}</p>}
      {!log && !error && <p className="empty">Loading the log.</p>}
      {log && hasAnything && (
        <ul className="summary-counts">
          {criticalEvents.length > 0 && <li>{countLabel(criticalEvents.length, 'critical finding')}</li>}
          {events.length > 0 && <li>{countLabel(events.length, 'finding')}</li>}
          {readings.length > 0 && <li>{countLabel(readings.length, 'reading')}</li>}
          {highRisk.length > 0 && <li>{countLabel(highRisk.length, 'high-risk radio')}</li>}
          {walks.length > 0 && <li>{countLabel(walks.length, 'walk due', 'walks due')}</li>}
          {openNetworks.length > 0 && <li>{countLabel(openNetworks.length, 'open network')}</li>}
          {occupants.length > 0 && <li>{countLabel(occupants.length, 'occupant alert')}</li>}
          {owned.length > 0 && <li>{countLabel(owned.length, 'owned-network change')}</li>}
        </ul>
      )}
      {(log?.findingsTruncated || log?.readingsTruncated) && (
        <p className="note">Older findings and readings are in the findings archive.</p>
      )}
      {log && !hasAnything && <p className="empty">No findings or readings yet.</p>}
      {log && events.length > 0 && (
        <section className="review-section">
          <h3>Findings</h3>
          <ul className="activity-list">
            {events.map((row) => {
              const id = changeEventSearchId(row.site, row.detail, row.at)
              const disposition = dispositions.find((item) => item.kind === 'site_event' && item.id === siteEventId(row.siteId, row))
              const closed = disposition != null && !dispositionOpen(disposition.status)
              const clock = closed
                ? (disposition?.updatedAt ? openHoursLabel(row.at, new Date().toISOString(), disposition.updatedAt) : 'Closed')
                : openHoursLabel(row.at, new Date().toISOString(), null)
              return (
                <ActivityRow
                  key={row.id}
                  searchId={id}
                  text={`${row.site}: ${row.detail}${clock ? ` (${clock})` : ''}`}
                  when={row.at}
                  chip={row.severity === 'critical' ? 'Critical' : 'Review'}
                  critical={row.severity === 'critical'}
                  forceOpen={focusId === id}
                  details={<p>{row.bssid}. {row.ssid ? `${row.ssid}. ` : ''}{new Date(row.at).toLocaleString()}.{clock ? ` ${clock}.` : ''}</p>}
                />
              )
            })}
          </ul>
        </section>
      )}
      {log && readings.length > 0 && (
        <section className="review-section">
          <h3>Readings</h3>
          <ul className="activity-list">
            {readings.map((row, index) => {
              const id = changeReadingSearchId(row.observedAt, index)
              return <ReadingRow key={`${row.observedAt}-${index}`} row={row} searchId={id} />
            })}
          </ul>
        </section>
      )}
      {log && highRisk.length > 0 && (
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
      {log && openNetworks.length > 0 && (
        <ReviewList title="Open networks" rows={openNetworks.map((row) => ({
          id: changeOpenSearchId(row.name, row.security),
          text: openNetworkText(row),
        }))} />
      )}
      {log && walks.length > 0 && (
        <ReviewList title="Walks due" rows={walks.map((row) => ({
          id: changeWalkSearchId(row.site, row.dueAt),
          text: walkText(row),
        }))} />
      )}
      {log && occupants.length > 0 && (
        <ReviewList title="Occupant alerts" rows={occupants.map((row) => ({
          id: changeOccupantSearchId(row.site, row.detail, row.at),
          text: `${row.site}: ${row.detail}`,
        }))} />
      )}
      {log && owned.length > 0 && (
        <ReviewList title="Owned-network changes" rows={owned.map((row, index) => ({
          id: changeOwnedSearchId(row.text, index),
          text: row.text,
        }))} />
      )}
    </section>
  )
}

function demoChangeLog(): ChangeLog {
  const review = demoReview()
  const site = demoSite()
  const findings: LoggedFinding[] = site.events.map((event) => ({
    id: `${event.kind}:${event.bssid}:${event.episode}`,
    siteId: site.id,
    site: site.name,
    kind: event.kind,
    severity: event.severity,
    at: event.at,
    bssid: event.bssid,
    ssid: event.ssid,
    channel: event.channel,
    detail: event.detail,
    episode: event.episode,
  }))
  const readings = demoScans().map((scan) => ({
    observedAt: scan.observedAt,
    lat: scan.lat,
    lon: scan.lon,
    wifi: scan.networks.length,
    bluetooth: scan.devices?.length ?? 0,
    cells: scan.cells?.length ?? 0,
  })).reverse()
  return {
    findings,
    findingsTruncated: false,
    readings,
    readingsTruncated: false,
    openNetworks: review.digest.openNetworks,
    highRisk: review.digest.highRisk,
    overdueWalks: review.digest.overdueWalks,
    occupantAlerts: review.digest.occupantAlerts,
    ownedChanges: review.digest.ownedChanges,
  }
}

function ReadingRow({ row, searchId }: { row: ReadingSummary; searchId: string }) {
  const when = new Date(row.observedAt)
  const place = row.lat != null && row.lon != null ? `${row.lat.toFixed(5)}, ${row.lon.toFixed(5)}` : 'No fix'
  return (
    <li className="activity-row" data-search-id={searchId}>
      <div className="activity-toggle static">
        <span className="activity-text">{place}</span>
        <span className="activity-text">{row.wifi} Wi-Fi · {row.bluetooth} Bluetooth · {row.cells} towers</span>
        <time dateTime={row.observedAt}>{when.toLocaleString()}</time>
      </div>
    </li>
  )
}

function openNetworkText(row: ReviewOpen): string {
  const place = row.place ? ` at ${row.place}` : ''
  return `${row.name} (${row.security})${place}`
}

function walkText(row: ReviewWalk): string {
  return `${row.site} due ${new Date(row.dueAt).toLocaleDateString()}`
}

function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`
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
