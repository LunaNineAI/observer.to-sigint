import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { joinedChoice, scanOffer, type StoredAnchor } from '../shared/anchor'
import { parseSiteFloor } from '../shared/sites'
import { api } from './api'
import { Wardrive } from './native/drive'
import { streetTiles } from './tiles'
import type { ScenePing } from './types'

export function AnchorPrompt({
  siteId,
  history,
  anchor,
  initialFloor = null,
  required,
  onClose,
  onSaved,
}: {
  siteId: string | null
  history: ScenePing[]
  anchor: StoredAnchor | null
  initialFloor?: number | null
  required: boolean
  onClose: () => void
  onSaved: (anchor: StoredAnchor, floor: number | null) => void
}) {
  const offer = useMemo(() => scanOffer(history), [history])
  const [selectedId, setSelectedId] = useState<string | null>(anchor?.bssid ?? null)
  const chosen = useRef(false)
  const listRef = useRef<HTMLUListElement>(null)
  const [step, setStep] = useState<'list' | 'device' | 'pin'>(!required && anchor?.status === 'placed' ? 'pin' : 'list')
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(
    anchor?.lat != null && anchor.lon != null ? { lat: anchor.lat, lon: anchor.lon } : null,
  )
  const [devicePin, setDevicePin] = useState<{ lat: number; lon: number } | null>(
    anchor?.deviceLat != null && anchor.deviceLon != null ? { lat: anchor.deviceLat, lon: anchor.deviceLon } : null,
  )
  const [deviceObservedAt, setDeviceObservedAt] = useState<string | null>(anchor?.deviceObservedAt ?? null)
  const [floor, setFloor] = useState(initialFloor == null ? '' : String(initialFloor))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const pinRef = useRef(pin)
  const deviceRef = useRef(devicePin)
  pinRef.current = pin
  deviceRef.current = devicePin

  const selected = offer?.networks.find((network) => network.bssid === selectedId)
    ?? (anchor?.status === 'placed' && anchor.bssid && anchor.bssid === selectedId
      ? { bssid: anchor.bssid, ssid: anchor.ssid ?? '', rssi: null as number | null }
      : null)

  useEffect(() => {
    let cancel = false
    void Wardrive.joinedNetwork().then((joined) => {
      if (cancel || chosen.current) return
      const choice = joinedChoice(offer?.networks ?? [], joined)
      if (choice) setSelectedId(choice)
    }).catch(() => undefined)
    return () => {
      cancel = true
    }
  }, [offer])

  useLayoutEffect(() => {
    if (step !== 'list' || !selectedId) return
    listRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [step, selectedId, offer])

  useLayoutEffect(() => {
    if ((step !== 'pin' && step !== 'device') || !host.current) return
    const moving = step === 'device' ? deviceRef.current : pinRef.current
    const fixed = step === 'device' ? null : deviceRef.current
    const start = moving ?? fixed ?? (offer ? { lat: offer.lat, lon: offer.lon } : null)
    if (!start) return
    const view = L.map(host.current, { zoomControl: true })
    streetTiles().addTo(view)
    view.setView([start.lat, start.lon], 18)
    const gold = { radius: 9, color: '#f5d76e', fillColor: '#f5d76e', fillOpacity: 1 }
    const green = { radius: 7, color: '#f1f1f2', fillColor: '#7dcea0', fillOpacity: 1 }
    if (step === 'device') {
      const marker = L.circleMarker([start.lat, start.lon], green).addTo(view).bindTooltip('This device')
      view.on('click', (event) => {
        const next = { lat: event.latlng.lat, lon: event.latlng.lng }
        marker.setLatLng([next.lat, next.lon])
        deviceRef.current = next
        setDevicePin(next)
      })
    } else {
      const marker = L.circleMarker([start.lat, start.lon], gold).addTo(view)
      if (fixed) L.circleMarker([fixed.lat, fixed.lon], green).addTo(view).bindTooltip('This device')
      view.on('click', (event) => {
        const next = { lat: event.latlng.lat, lon: event.latlng.lng }
        marker.setLatLng([next.lat, next.lon])
        pinRef.current = next
        setPin(next)
      })
    }
    const frame = requestAnimationFrame(() => view.invalidateSize())
    return () => {
      cancelAnimationFrame(frame)
      view.remove()
    }
  }, [step, offer?.lat, offer?.lon])

  function openDevice() {
    if (!selected) return
    const saved = anchor?.status === 'placed' && anchor.deviceLat != null && anchor.deviceLon != null
      ? { lat: anchor.deviceLat, lon: anchor.deviceLon }
      : offer
        ? { lat: offer.lat, lon: offer.lon }
        : devicePin
    if (!saved) return
    deviceRef.current = saved
    setDevicePin(saved)
    setDeviceObservedAt(anchor?.deviceObservedAt ?? offer?.observedAt ?? deviceObservedAt)
    setStep('device')
  }

  function openPin() {
    const here = deviceRef.current
    if (!selected || !here) return
    const savedHere = anchor?.status === 'placed' && anchor.bssid === selected.bssid && anchor.lat != null && anchor.lon != null
    const start = savedHere ? { lat: anchor.lat as number, lon: anchor.lon as number } : here
    pinRef.current = start
    setPin(start)
    setStep('pin')
  }

  async function save() {
    const level = parseSiteFloor(floor)
    if (!selected || !pin || !devicePin || level == null) return
    setBusy(true)
    setError('')
    try {
      if (!siteId) throw new Error('Choose a site before placing the joined network')
      const saved = await api.saveAnchor(siteId, {
        status: 'placed',
        ssid: selected.ssid,
        bssid: selected.bssid,
        lat: pin.lat,
        lon: pin.lon,
        deviceLat: devicePin.lat,
        deviceLon: devicePin.lon,
        deviceObservedAt,
      })
      onSaved(saved, level)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The pin could not be saved')
    } finally {
      setBusy(false)
    }
  }

  async function skip() {
    setBusy(true)
    setError('')
    try {
      if (!siteId) throw new Error('Choose a site before placing the joined network')
      onSaved(await api.saveAnchor(siteId, { status: 'skipped' }), null)
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The prompt could not be skipped')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="anchor-prompt" role="dialog" aria-labelledby="anchor-title">
      <div className="anchor-copy">
        <h2 id="anchor-title">
          {step === 'device' ? 'Where is this device?' : step === 'pin' ? 'Where is the access point?' : 'Which Wi-Fi network is this device connected to?'}
        </h2>
        <p>The strongest signal is listed first. You place this device on the map, then the access point. Those two pins are the first two points. A phone drive at the same place adds a third range.</p>
      </div>
      <div className="anchor-scroll">
        {step === 'list' && (
          offer ? (
            <ul className="anchor-choices" ref={listRef}>
              {offer.networks.map((network) => (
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
          ) : (
            <p>Start a drive where this device can hear your Wi-Fi, then choose the network.</p>
          )
        )}
        {step === 'device' && (
          <>
            <p>The green pin starts where this device was located. Click the map to move it onto the spot where this device is.</p>
            <div ref={host} className="map anchor-map" />
          </>
        )}
        {step === 'pin' && selected && (
          <>
            <p>{selected.ssid || 'Hidden network'} · {selected.bssid}</p>
            <p>The gold pin starts on this device, or on the spot you saved. Click the map to move it onto the access point, then save. The green pin stays where you placed this device. Saving also keeps this access point as the site.</p>
            <label className="anchor-floor">
              Which floor are you on?
              <input
                aria-label="Floor"
                type="number"
                min={1}
                max={200}
                step={1}
                value={floor}
                onChange={(event) => setFloor(event.target.value)}
              />
            </label>
            <div ref={host} className="map anchor-map" />
          </>
        )}
      </div>
      <div className="anchor-actions">
        {step === 'list' && (
          <p className="anchor-selected">{selected ? `Selected ${selected.ssid || 'Hidden network'}` : 'Choose a network to continue.'}</p>
        )}
        {error && <p className="warn">{error}</p>}
        <div className="actions">
          {step === 'list' ? (
            <button type="button" disabled={!selected || busy || (!offer && anchor?.deviceLat == null)} onClick={openDevice}>Place this device</button>
          ) : step === 'device' ? (
            <>
              <button type="button" onClick={() => setStep('list')}>Back</button>
              <button type="button" disabled={!devicePin || busy} onClick={openPin}>Place the access point</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => setStep('device')}>Back</button>
              <button type="button" disabled={!pin || !devicePin || parseSiteFloor(floor) == null || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save these pins'}</button>
            </>
          )}
          {required && <button type="button" disabled={busy} onClick={() => void skip()}>Skip for now</button>}
          {!required && <button type="button" onClick={onClose}>Close</button>}
        </div>
      </div>
    </section>
  )
}
