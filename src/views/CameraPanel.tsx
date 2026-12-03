import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { assessClip } from '../../shared/cameras'
import { normalizePlate } from '../../shared/plates'
import { signalsAtRecording, type CompactScan, type HudSignal } from '../../shared/replay'
import { pointInSite } from '../../shared/sites'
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
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [hud, setHud] = useState<{ signals: HudSignal[]; omitted: number; note: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const videoUrlRef = useRef<string | null>(null)
  const playTicket = useRef(0)
  const siteIdRef = useRef(site.id)
  siteIdRef.current = site.id
  const href = noticeHref(site.name)

  function clearVideo() {
    playTicket.current += 1
    setPlayingId(null)
    setVideoUrl(null)
    setHud(null)
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current)
      videoUrlRef.current = null
    }
  }

  async function load(siteId: string) {
    const [next, nextClips, nextPlates, nextVisits] = await Promise.all([
      api.cameras(siteId),
      api.siteClips(siteId),
      api.sitePlates(siteId).catch(() => [] as SitePlate[]),
      api.siteVisits(siteId),
    ])
    return { next, nextClips, nextPlates, nextVisits }
  }

  function showDesk(siteId: string, result: Awaited<ReturnType<typeof load>>) {
    if (siteIdRef.current !== siteId) return
    setDesk(result.next)
    setClips(result.nextClips)
    setPlates(result.nextPlates)
    setVisits(result.nextVisits)
  }

  useEffect(() => {
    clearVideo()
    if (readOnly) return
    let stop = false
    const siteId = site.id
    void load(siteId).then((result) => {
      if (!stop) showDesk(siteId, result)
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'Cameras could not be loaded')
    })
    return () => {
      stop = true
    }
  }, [readOnly, site.id])

  useEffect(() => () => {
    playTicket.current += 1
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current)
      videoUrlRef.current = null
    }
  }, [])

  async function confirm(posted: boolean) {
    setBusy(true)
    setError('')
    try {
      onSite(await api.confirmRecordingSign(site.id, posted))
      showDesk(site.id, await load(site.id))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The notice could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function play(clipId: string) {
    if (playingId === clipId && videoUrlRef.current) {
      const player = videoRef.current
      if (!player) return
      player.currentTime = 0
      void player.play().catch(() => undefined)
      return
    }
    const listed = clips.find((item) => item.id === clipId)
    if (!listed) {
      setError('The clip could not be played')
      return
    }
    const ticket = ++playTicket.current
    setBusy(true)
    setError('')
    const end = Date.parse(listed.observedAt)
    const start = end - listed.seconds * 1000
    try {
      const [blob, scans] = await Promise.all([
        api.clipVideo(clipId),
        Number.isFinite(end)
          ? api.replay(new Date(start).toISOString(), new Date(end).toISOString()).catch(() => null)
          : Promise.resolve([] as CompactScan[]),
      ])
      if (ticket !== playTicket.current) return
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const checked = assessClip(bytes, listed.seconds)
      if (!checked.ok) throw new Error(checked.reason)
      if (ticket !== playTicket.current) return
      const reading = scans == null
        ? { signals: [], omitted: 0, note: 'Signals could not be loaded.' }
        : {
            ...signalsAtRecording(scans, {
              fromMs: start,
              toMs: end,
              nearby: (lat, lon) => pointInSite(lat, lon, site.boundary),
            }),
            note: '',
          }
      const url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
      if (ticket !== playTicket.current) {
        URL.revokeObjectURL(url)
        return
      }
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current)
      videoUrlRef.current = url
      setVideoUrl(url)
      setPlayingId(clipId)
      setHud(reading)
    } catch (reason: unknown) {
      if (ticket !== playTicket.current) return
      setError(reason instanceof Error ? reason.message : 'The clip could not be played')
    } finally {
      if (ticket === playTicket.current) setBusy(false)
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
      showDesk(site.id, await load(site.id))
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
                <button key={camera.id} type="button" disabled={busy} onClick={() => void api.cameraMoved(camera.id).then(() => load(site.id).then((result) => showDesk(site.id, result)))}>
                  {camera.label} was moved
                </button>
              ))}
            </div>
          )}
          {clips.length === 0 && <p className="empty">No silent clips yet.</p>}
          {clips.length > 0 && (
            <>
              {videoUrl && (
                <div className="clip-stage">
                  <video
                    key={playingId ?? videoUrl}
                    ref={videoRef}
                    className="clip-player"
                    controls
                    playsInline
                    autoPlay
                    src={videoUrl}
                  />
                  {hud && (
                    <aside className="clip-hud" aria-label="Signals during this clip">
                      <p>Heard on site</p>
                      {hud.note && <p>{hud.note}</p>}
                      {!hud.note && hud.signals.length === 0 && <p>No signals were heard on this site during this clip.</p>}
                      {hud.signals.length > 0 && (
                        <ul>
                          {hud.signals.map((signal) => (
                            <li key={signal.id}>
                              <span>{signal.kind === 'wifi' ? 'Wi-Fi' : signal.kind === 'bluetooth' ? 'Bluetooth' : 'Cell'}</span>
                              <span>{signal.label}</span>
                              <span>{signal.rssi} dBm</span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {hud.omitted > 0 && <p>{hud.omitted} more</p>}
                    </aside>
                  )}
                </div>
              )}
              <ul className="activity-list">
                {clips.map((clip) => (
                  <li key={clip.id} className="clip-row">
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={playingId === clip.id}
                      onClick={() => void play(clip.id)}
                    >
                      Play
                    </button>
                    <span>{clip.seconds}s silent clip, {new Date(clip.observedAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            </>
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
