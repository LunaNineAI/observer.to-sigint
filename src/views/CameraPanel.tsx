import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { normalizePlate } from '../../shared/plates'
import { api, type CameraDesk, type SiteCamera, type SiteClip, type SitePlate, type SiteVisit } from '../api'
import { Wardrive } from '../native/drive'
import type { SiteRecord } from '../../shared/sites'

function noticeHref(siteName: string): string {
  const site = encodeURIComponent(siteName.slice(0, 80))
  return `https://observer.to/recording?site=${site}`
}

export function CameraPanel({
  site,
  readOnly,
  onSite,
}: {
  site: SiteRecord
  readOnly: boolean
  onSite: (site: SiteRecord) => void
}) {
  const [desk, setDesk] = useState<CameraDesk | null>(null)
  const [clips, setClips] = useState<SiteClip[]>([])
  const [plates, setPlates] = useState<SitePlate[]>([])
  const [visits, setVisits] = useState<SiteVisit[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const href = noticeHref(site.name)

  async function load() {
    const [next, nextClips, nextPlates, nextVisits] = await Promise.all([
      api.cameras(site.id),
      api.siteClips(site.id),
      api.sitePlates(site.id).catch(() => [] as SitePlate[]),
      api.siteVisits(site.id),
    ])
    setDesk(next)
    setClips(nextClips)
    setPlates(nextPlates)
    setVisits(nextVisits)
  }

  useEffect(() => {
    if (readOnly) return
    let stop = false
    void load().catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'Cameras could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [readOnly, site.id])

  async function confirm(posted: boolean) {
    setBusy(true)
    setError('')
    try {
      onSite(await api.confirmRecordingSign(site.id, posted))
      await load()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The notice could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function record() {
    setBusy(true)
    setError('')
    try {
      const device = Capacitor.getPlatform() === 'android' ? 'android' : 'mac'
      let camera: SiteCamera | undefined = desk?.cameras.find((item) => item.device === device && !item.aimBlocked)
      if (!camera) camera = await api.createCamera(site.id, device === 'android' ? 'This phone' : 'This Mac', device)
      const captured = await Wardrive.captureSilent({ seconds: 8 })
      const observedAt = new Date().toISOString()
      await api.uploadClip({
        cameraId: camera.id,
        seconds: captured.seconds,
        observedAt,
        video: captured.videoBase64,
        still: captured.stillBase64,
      })
      if (desk?.plate?.allowed) {
        for (const candidate of captured.plateText) {
          const text = normalizePlate(candidate)
          if (text) await api.savePlate({ cameraId: camera.id, text, observedAt })
        }
      }
      if (captured.seenAtMs.length > 0) {
        const start = Date.now() - captured.seconds * 1000
        await api.saveVisit(captured.seenAtMs.slice(0, 8).map((ms) => ({
          cameraId: camera.id,
          at: new Date(start + ms).toISOString(),
        })))
      }
      await load()
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The camera could not record')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="camera-panel">
      <h3>Cameras</h3>
      <p className="owned-help">Silent video stays on this account. Audio is not recorded. A person path stops at this site.</p>
      <p className="actions">
        <a href={href} target="_blank" rel="noreferrer">Print a temporary recording notice</a>
      </p>
      {readOnly && <p className="note">Sign in to confirm the notice and turn a camera on.</p>}
      {!readOnly && desk && (
        <>
          <p>{desk.signConfirmedAt ? 'A recording notice is confirmed for this site.' : 'Cameras stay off until you confirm a posted recording notice.'}</p>
          <p>{desk.regionCode ? `Plate text for ${desk.regionCode}: ${desk.plate?.reason ?? 'unavailable'}` : 'Plate text stays off until the site state is known.'}</p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void confirm(!desk.signConfirmedAt)}>
              {desk.signConfirmedAt ? 'Notice taken down' : 'The recording notice is posted'}
            </button>
            <button type="button" disabled={busy || !desk.signConfirmedAt} onClick={() => void record()}>Record 8 silent seconds</button>
          </div>
          {desk.cameras.some((camera) => camera.aimBlocked) && (
            <div>
              <p className="warn">A camera stays off until you confirm it was moved.</p>
              {desk.cameras.filter((camera) => camera.aimBlocked).map((camera) => (
                <button key={camera.id} type="button" disabled={busy} onClick={() => void api.cameraMoved(camera.id).then(() => load())}>
                  {camera.label} was moved
                </button>
              ))}
            </div>
          )}
          {clips.length === 0 && <p className="empty">No silent clips yet.</p>}
          {clips.length > 0 && (
            <ul className="activity-list">
              {clips.map((clip) => (
                <li key={clip.id}>{clip.seconds}s silent clip, {new Date(clip.observedAt).toLocaleString()}</li>
              ))}
            </ul>
          )}
          {plates.length > 0 && (
            <ul className="activity-list">
              {plates.map((plate) => (
                <li key={plate.id}>{plate.text}, {new Date(plate.observedAt).toLocaleString()}</li>
              ))}
            </ul>
          )}
          {visits.length > 0 && (
            <ul className="activity-list">
              {visits.map((visit) => (
                <li key={visit.id}>On-site path, {visit.points.length} camera {visit.points.length === 1 ? 'time' : 'times'}</li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && <p className="warn">{error}</p>}
    </section>
  )
}
