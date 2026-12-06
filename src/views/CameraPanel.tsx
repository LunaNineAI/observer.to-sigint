import { useEffect, useRef, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import { Capacitor } from '@capacitor/core'
import { assessClip, AUTO_CLIP_SECONDS, MOTION_COOLDOWN_MS, type RecordMode } from '../../shared/cameras'
import { accountIdFromToken } from '../../shared/driveSync'
import { normalizePlate } from '../../shared/plates'
import { signalsAtRecording, type CompactScan, type HudSignal } from '../../shared/replay'
import { pointInSite } from '../../shared/sites'
import { api, type CameraDesk, type SiteCamera, type SiteClip, type SitePlate, type SiteVisit } from '../api'
import { onLinuxApp, Wardrive, type SilentClip } from '../native/drive'
import { sessionToken } from '../session'
import { storedWorkspaceId } from '../workspace'
import type { SiteRecord } from '../../shared/sites'

function noticeHref(siteName: string): string {
  const site = encodeURIComponent(siteName.slice(0, 80))
  return `https://observer.to/recording?site=${site}`
}

function thisDevice(): 'mac' | 'android' {
  return Capacitor.getPlatform() === 'android' ? 'android' : 'mac'
}

function clipWorkspace(): string {
  return storedWorkspaceId() || accountIdFromToken(sessionToken())
}

function wait(ms: number, live: () => boolean): Promise<void> {
  const step = 250
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      ms -= step
      if (ms <= 0 || !live()) {
        clearInterval(timer)
        resolve()
      }
    }, step)
  })
}

export function CameraPanel({
  site,
  readOnly,
  onSite,
  canRecord = true,
}: {
  site: SiteRecord
  readOnly: boolean
  onSite: (site: SiteRecord) => void
  canRecord?: boolean
}) {
  const [desk, setDesk] = useState<CameraDesk | null>(null)
  const [clips, setClips] = useState<SiteClip[]>([])
  const [plates, setPlates] = useState<SitePlate[]>([])
  const [visits, setVisits] = useState<SiteVisit[]>([])
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const [armed, setArmed] = useState(false)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [hud, setHud] = useState<{ signals: HudSignal[]; omitted: number; note: string } | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const videoUrlRef = useRef<string | null>(null)
  const playTicket = useRef(0)
  const watchGeneration = useRef(0)
  const deskRef = useRef<CameraDesk | null>(null)
  const canRecordRef = useRef(canRecord)
  const siteIdRef = useRef(site.id)
  siteIdRef.current = site.id
  canRecordRef.current = canRecord
  const href = noticeHref(site.name)
  const linuxApp = onLinuxApp()
  const device = thisDevice()
  const ownCamera = desk?.cameras.find((item) => item.device === device && !item.aimBlocked)
    ?? desk?.cameras.find((item) => item.device === device)
  const mode: RecordMode = ownCamera?.recordMode === 'manual' ? 'manual' : 'auto'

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

  async function stopArmed() {
    watchGeneration.current += 1
    setArmed(false)
    await Wardrive.stopWatch().catch(() => undefined)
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
    deskRef.current = result.next
    setDesk(result.next)
    setClips(result.nextClips)
    setPlates(result.nextPlates)
    setVisits(result.nextVisits)
  }

  function rememberDesk(next: CameraDesk | null) {
    deskRef.current = next
    setDesk(next)
  }

  async function purgeLocal() {
    const workspaceId = clipWorkspace()
    if (!workspaceId) return
    let ids: string[] = []
    try {
      ids = (await Wardrive.localClipIds({ workspaceId })).ids
    } catch {
      return
    }
    if (ids.length === 0) return
    const missing: string[] = []
    for (let index = 0; index < ids.length; index += 500) {
      missing.push(...await api.missingClips(ids.slice(index, index + 500)))
    }
    await Promise.all(missing.map((clipId) => Wardrive.forgetClip({ workspaceId, clipId }).catch(() => undefined)))
  }

  useEffect(() => {
    clearVideo()
    void stopArmed()
    if (readOnly) return
    let stop = false
    const siteId = site.id
    void load(siteId).then((result) => {
      if (!stop) showDesk(siteId, result)
    }).catch((reason: unknown) => {
      if (!stop) setError(reason instanceof Error ? reason.message : 'Cameras could not be loaded')
    })
    void purgeLocal().catch(() => undefined)
    return () => {
      stop = true
      void stopArmed()
    }
  }, [readOnly, site.id])

  useEffect(() => {
    if (!canRecord) void stopArmed()
  }, [canRecord])

  useEffect(() => () => {
    playTicket.current += 1
    if (videoUrlRef.current) {
      URL.revokeObjectURL(videoUrlRef.current)
      videoUrlRef.current = null
    }
  }, [])

  async function confirm(posted: boolean) {
    if (!posted) await stopArmed()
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
          ? api.replay(site.id, new Date(start).toISOString(), new Date(end).toISOString()).catch(() => null)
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

  async function removeClip(clipId: string) {
    setBusy(true)
    setError('')
    try {
      await api.deleteClip(clipId)
      const workspaceId = clipWorkspace()
      if (workspaceId) await Wardrive.forgetClip({ workspaceId, clipId }).catch(() => undefined)
      if (playingId === clipId) clearVideo()
      setClips((current) => current.filter((item) => item.id !== clipId))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The clip could not be deleted')
    } finally {
      setBusy(false)
    }
  }

  async function ensureCamera(): Promise<SiteCamera> {
    const current = thisDevice()
    const existing = deskRef.current?.cameras.find((item) => item.device === current && !item.aimBlocked)
    if (existing) return existing
    const created = await api.createCamera(site.id, current === 'android' ? 'This phone' : 'This Mac', current)
    if (deskRef.current) {
      rememberDesk({ ...deskRef.current, cameras: [...deskRef.current.cameras, created] })
    }
    return created
  }

  async function publish(camera: SiteCamera, captured: SilentClip) {
    const observedAt = new Date().toISOString()
    try {
      const saved = await api.uploadClip({
        cameraId: camera.id,
        seconds: captured.seconds,
        observedAt,
        video: captured.videoBase64,
        still: captured.stillBase64,
      })
      const workspaceId = clipWorkspace()
      if (workspaceId) await Wardrive.rememberClip({ workspaceId, clipId: saved.clipId }).catch(() => undefined)
    } catch (reason) {
      await Wardrive.discardPendingClip().catch(() => undefined)
      throw reason
    }
    const fresh = deskRef.current
    if (fresh?.plate?.allowed) {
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
  }

  function cameraStillOn(cameraId: string, generation: number): SiteCamera | null {
    if (watchGeneration.current !== generation || !canRecordRef.current) return null
    const live = deskRef.current
    const listed = live?.cameras.find((item) => item.id === cameraId)
    if (!live?.signConfirmedAt || !listed || listed.aimBlocked || listed.recordMode !== 'auto') return null
    return listed
  }

  async function watchLoop(camera: SiteCamera, generation: number) {
    let current = camera
    const poll = setInterval(() => {
      void load(site.id).then((result) => {
        if (watchGeneration.current !== generation || siteIdRef.current !== site.id) return
        showDesk(site.id, result)
        const listed = result.next.cameras.find((item) => item.id === current.id)
        if (!canRecordRef.current || !result.next.signConfirmedAt || !listed || listed.aimBlocked || listed.recordMode !== 'auto') {
          void stopArmed()
        }
      }).catch(() => undefined)
    }, 5000)
    try {
    while (watchGeneration.current === generation) {
      const listed = cameraStillOn(current.id, generation)
      if (!listed) return
      current = listed
      let captured: SilentClip
      try {
        captured = await Wardrive.watchSilent({ seconds: AUTO_CLIP_SECONDS })
      } catch (reason: unknown) {
        if (watchGeneration.current !== generation) return
        const message = reason instanceof Error ? reason.message : ''
        if (message === 'camera stopped') return
        setError(message || 'The camera could not record')
        return
      }
      if (!cameraStillOn(current.id, generation)) {
        await Wardrive.discardPendingClip().catch(() => undefined)
        return
      }
      try {
        await publish(current, captured)
        if (siteIdRef.current === site.id) showDesk(site.id, await load(site.id))
      } catch (reason: unknown) {
        if (watchGeneration.current !== generation) return
        setError(reason instanceof Error ? reason.message : 'The camera could not record')
        return
      }
      await wait(MOTION_COOLDOWN_MS, () => watchGeneration.current === generation && canRecordRef.current)
    }
    } finally {
      clearInterval(poll)
    }
  }

  async function turnOn() {
    if (linuxApp) return
    if (!deskRef.current?.signConfirmedAt || !canRecordRef.current) return
    setError('')
    const generation = watchGeneration.current + 1
    watchGeneration.current = generation
    setArmed(true)
    try {
      const camera = await ensureCamera()
      if (camera.aimBlocked || camera.recordMode !== 'auto') return
      await watchLoop(camera, generation)
    } catch (reason: unknown) {
      if (watchGeneration.current === generation) {
        setError(reason instanceof Error ? reason.message : 'The camera could not record')
      }
    } finally {
      if (watchGeneration.current === generation) setArmed(false)
    }
  }

  async function switchMode(next: RecordMode) {
    if (!deskRef.current?.signConfirmedAt) return
    if (next !== 'auto') await stopArmed()
    setBusy(true)
    setError('')
    try {
      const camera = await ensureCamera()
      const saved = await api.setCameraMode(camera.id, next)
      const current = deskRef.current
      if (current) {
        const cameras = current.cameras.some((item) => item.id === saved.id)
          ? current.cameras.map((item) => item.id === saved.id ? saved : item)
          : [...current.cameras, saved]
        rememberDesk({ ...current, cameras })
      }
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The camera mode could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function record() {
    if (linuxApp || !canRecordRef.current) return
    await stopArmed()
    setBusy(true)
    setError('')
    try {
      const camera = await ensureCamera()
      const captured = await Wardrive.captureSilent({ seconds: AUTO_CLIP_SECONDS })
      await publish(camera, captured)
      showDesk(site.id, await load(site.id))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The camera could not record')
    } finally {
      setBusy(false)
    }
  }

  const recordingOff = busy || !canRecord || !desk?.signConfirmedAt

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
          <p>Motion sensing for this camera is {mode === 'auto' ? 'auto record' : 'manual'}.</p>
          <div className="actions">
            <button type="button" disabled={busy} onClick={() => void confirm(!desk.signConfirmedAt)}>
              {desk.signConfirmedAt ? 'Notice taken down' : 'The recording notice is posted'}
            </button>
            {!linuxApp && (
              <button type="button" disabled={busy || !desk.signConfirmedAt} onClick={() => void switchMode(mode === 'auto' ? 'manual' : 'auto')}>
                {mode === 'auto' ? 'Use manual recording' : 'Use auto record'}
              </button>
            )}
            {!linuxApp && mode === 'auto' && (
              <button type="button" disabled={recordingOff && !armed} onClick={() => void (armed ? stopArmed() : turnOn())}>
                {armed ? 'Turn camera off' : 'Turn camera on'}
              </button>
            )}
            {!linuxApp && <button type="button" disabled={recordingOff} onClick={() => void record()}>Record 8 silent seconds</button>}
            {linuxApp && <p className="note">Silent video records on the Mac app and the Android app.</p>}
            {!linuxApp && !canRecord && <p className="owned-help">This launch records on the site you confirmed.</p>}
          </div>
          {armed && <p>Watching for motion. A silent clip starts when the scene changes.</p>}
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
                    <button type="button" className="danger" disabled={busy} onClick={() => void removeClip(clip.id)}>Delete</button>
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
