import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errorText, logError } from '../shared/outputLog'
import { useLoggedError } from './OutputLog'
import L from 'leaflet'
import {
  joinedNetworkDecision,
  latestHeardNetworks,
  latestScanFix,
  type NetworkChoice,
  type NetworkDecision,
  type StoredAnchor,
} from '../shared/anchor'
import { api } from './api'
import { Wardrive } from './native/drive'
import { freshFix } from './views/SitePinMap'
import { streetTiles } from './tiles'
import type { ScenePing } from './types'

export function AnchorPrompt({
  siteId,
  history,
  anchor,
  siteCenter,
  required,
  onClose,
  onSaved,
}: {
  siteId: string
  history: ScenePing[]
  anchor: StoredAnchor | null
  siteCenter: { lat: number; lon: number } | null
  required: boolean
  onClose: () => void
  onSaved: (anchor: StoredAnchor) => void
}) {
  const heard = useMemo(() => latestHeardNetworks(history), [history])
  const scanFix = useMemo(() => latestScanFix(history), [history])
  const [joined, setJoined] = useState<{ ssid?: string; bssid?: string } | null>(null)
  const decision = useMemo(() => joinedNetworkDecision(heard, joined), [heard, joined])
  const chosen = useRef(anchor?.status === 'placed')
  const listRef = useRef<HTMLUListElement>(null)
  const [selectedId, setSelectedId] = useState<string | null>(anchor?.status === 'placed' ? anchor.bssid : null)
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(
    anchor?.lat != null && anchor.lon != null ? { lat: anchor.lat, lon: anchor.lon } : null,
  )
  const [deviceFix, setDeviceFix] = useState<{ lat: number; lon: number; observedAt: string | null } | null>(null)
  const [locating, setLocating] = useState(false)
  const [locationError, setLocationError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const pinRef = useRef(pin)
  const pinTouched = useRef(anchor?.lat != null && anchor?.lon != null)
  const pinStarted = useRef(anchor?.lat != null && anchor?.lon != null)
  pinRef.current = pin

  const selected = selectedNetwork(decision, selectedId, anchor)

  useEffect(() => {
    let cancel = false
    void Wardrive.joinedNetwork().then((next) => {
      if (!cancel) setJoined(next)
    }).catch((reason: unknown) => {
      if (!cancel) logError(errorText(reason, 'The joined network could not be read.'))
    })
    return () => {
      cancel = true
    }
  }, [])

  useEffect(() => {
    if (chosen.current || !decision.selected) return
    setSelectedId(decision.selected.bssid)
  }, [decision])

  const centerLat = siteCenter?.lat ?? null
  const centerLon = siteCenter?.lon ?? null
  useEffect(() => {
    if (pinStarted.current && attempt === 0) return
    if (attempt === 0 && scanFix) {
      pinStarted.current = true
      setDeviceFix(scanFix)
      setLocating(false)
      setLocationError('')
      if (!pinTouched.current) setPin({ lat: scanFix.lat, lon: scanFix.lon })
      return
    }
    if (attempt === 0 && centerLat != null && centerLon != null) {
      pinStarted.current = true
      setLocating(false)
      setLocationError('')
      if (!pinTouched.current) setPin({ lat: centerLat, lon: centerLon })
      return
    }
    let cancel = false
    setLocating(true)
    setLocationError('')
    void freshFix().then(
      (next) => {
        if (cancel) return
        pinStarted.current = true
        setDeviceFix({ lat: next.lat, lon: next.lon, observedAt: new Date().toISOString() })
        setLocating(false)
        if (!pinTouched.current) setPin((current) => current ?? next)
      },
      (reason: unknown) => {
        if (cancel) return
        pinStarted.current = true
        setLocating(false)
        setLocationError(reason instanceof Error ? reason.message : 'Location is unavailable')
      },
    )
    return () => {
      cancel = true
    }
  }, [scanFix, centerLat, centerLon, attempt])

  useLayoutEffect(() => {
    if (!selectedId) return
    listRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId, decision])

  useLayoutEffect(() => {
    const node = host.current
    const start = pinRef.current
    if (!node || !start) return
    const view = L.map(node, { zoomControl: true })
    const base = streetTiles()
    base.setSite(siteId)
    base.addTo(view)
    view.setView([start.lat, start.lon], 18)
    const marker = L.circleMarker([start.lat, start.lon], {
      radius: 9,
      color: '#f5d76e',
      fillColor: '#f5d76e',
      fillOpacity: 1,
    }).addTo(view).bindTooltip('Access point')
    view.on('click', (event) => {
      const next = { lat: event.latlng.lat, lon: event.latlng.lng }
      marker.setLatLng([next.lat, next.lon])
      pinRef.current = next
      pinTouched.current = true
      setPin(next)
    })
    const frame = requestAnimationFrame(() => view.invalidateSize())
    return () => {
      cancelAnimationFrame(frame)
      view.remove()
    }
  }, [pin != null])

  async function save() {
    if (!selected || !pin) return
    setBusy(true)
    setError('')
    try {
      const gps = scanFix ?? deviceFix ?? savedDevice(anchor)
      const saved = await api.saveAnchor(siteId, {
        status: 'placed',
        ssid: selected.ssid,
        bssid: selected.bssid,
        lat: pin.lat,
        lon: pin.lon,
        ...(gps ? { deviceLat: gps.lat, deviceLon: gps.lon, deviceObservedAt: gps.observedAt } : {}),
      })
      onSaved(saved)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The access point could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function skip() {
    setBusy(true)
    setError('')
    try {
      onSaved(await api.saveAnchor(siteId, { status: 'skipped' }))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The prompt could not be skipped')
    } finally {
      setBusy(false)
    }
  }

  const name = selected ? (selected.ssid || 'a hidden network') : ''
  const others = selected != null && decision.choices.some((network) => network.bssid !== selected.bssid)

  return (
    <section className="anchor-prompt" role="dialog" aria-labelledby="anchor-title">
      <div className="anchor-copy">
        <h2 id="anchor-title">Which Wi-Fi network is this device connected to?</h2>
        <p>{networkCopy(decision, selected, name, others)}</p>
      </div>
      <div className="anchor-scroll">
        {decision.choices.length > 0 && (
          <ul className="anchor-choices" ref={listRef}>
            {decision.choices.map((network) => (
              <li key={network.bssid}>
                <button
                  type="button"
                  className={selectedId === network.bssid ? 'active' : ''}
                  aria-pressed={selectedId === network.bssid}
                  onClick={() => {
                    chosen.current = true
                    setSelectedId(network.bssid)
                  }}
                >
                  {network.ssid || 'Hidden network'} · {network.rssi} dBm
                  <span>{network.bssid}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="anchor-pin">
        <p>Where is the access point, approximately? Click the map to move the pin.</p>
        {locating && !pin && <p>Finding this device…</p>}
        {!pin && !locating && (
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>Find this device</button>
        )}
        {locationError && !pin && <p className="warn">{locationError}</p>}
        {pin && <div ref={host} className="map anchor-map" />}
      </div>
      <div className="anchor-actions">
        <p className="anchor-selected">{selected ? `Selected ${selected.ssid || 'Hidden network'}` : 'Choose a network to continue.'}</p>
        {error && <p className="warn">{error}</p>}
        <div className="actions">
          <button type="button" disabled={!selected || !pin || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save access point'}</button>
          {required && <button type="button" disabled={busy} onClick={() => void skip()}>Skip for now</button>}
          {!required && <button type="button" onClick={onClose}>Close</button>}
        </div>
      </div>
    </section>
  )
}

function networkCopy(decision: NetworkDecision, selected: NetworkChoice | null, name: string, others: boolean): string {
  if (decision.unheardSsid && !selected) {
    return decision.choices.length > 0
      ? `This device is on ${decision.unheardSsid}. That radio has not been heard yet. Choose a heard network if that name is wrong.`
      : `This device is on ${decision.unheardSsid}. That radio has not been heard yet.`
  }
  if (decision.ambiguousName) return 'Several radios use that name. Choose the one this device is on.'
  if (decision.ask) return 'Choose the network this device is on. The strongest signal is listed first.'
  if (selected) {
    return others
      ? `This device is on ${name}. Choose another heard network if that is wrong.`
      : `This device is on ${name}.`
  }
  return 'No joined network was reported, and no Wi-Fi has been heard yet.'
}

function selectedNetwork(
  decision: NetworkDecision,
  selectedId: string | null,
  anchor: StoredAnchor | null,
): NetworkChoice | null {
  if (!selectedId) return null
  const heard = decision.choices.find((network) => network.bssid === selectedId)
  if (heard) return heard
  if (decision.selected?.bssid === selectedId) return decision.selected
  if (anchor?.status === 'placed' && anchor.bssid === selectedId) {
    return { bssid: anchor.bssid, ssid: anchor.ssid ?? '', rssi: null }
  }
  return null
}

function savedDevice(anchor: StoredAnchor | null): { lat: number; lon: number; observedAt: string | null } | null {
  if (anchor?.deviceLat == null || anchor.deviceLon == null) return null
  return { lat: anchor.deviceLat, lon: anchor.deviceLon, observedAt: anchor.deviceObservedAt }
}
