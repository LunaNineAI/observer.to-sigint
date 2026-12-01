import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { joinedChoice, scanOffer, type StoredAnchor } from '../shared/anchor'
import { api } from './api'
import { Wardrive } from './native/drive'
import { streetTiles } from './tiles'
import type { ScenePing } from './types'

export function AnchorPrompt({
  history,
  anchor,
  required,
  onClose,
  onSaved,
}: {
  history: ScenePing[]
  anchor: StoredAnchor | null
  required: boolean
  onClose: () => void
  onSaved: (anchor: StoredAnchor) => void
}) {
  const offer = useMemo(() => scanOffer(history), [history])
  const [selectedId, setSelectedId] = useState<string | null>(anchor?.bssid ?? null)
  const chosen = useRef(false)
  const listRef = useRef<HTMLUListElement>(null)
  const [step, setStep] = useState<'list' | 'pin'>(!required && anchor?.status === 'placed' ? 'pin' : 'list')
  const [pin, setPin] = useState<{ lat: number; lon: number } | null>(
    anchor?.lat != null && anchor.lon != null ? { lat: anchor.lat, lon: anchor.lon } : null,
  )
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const pinRef = useRef(pin)
  pinRef.current = pin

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
    if (step !== 'pin' || !host.current) return
    const start = pinRef.current ?? (offer ? { lat: offer.lat, lon: offer.lon } : null)
    if (!start) return
    const view = L.map(host.current, { zoomControl: true })
    streetTiles().addTo(view)
    view.setView([start.lat, start.lon], 18)
    const marker = L.circleMarker([start.lat, start.lon], {
      radius: 9,
      color: '#f5d76e',
      fillColor: '#f5d76e',
      fillOpacity: 1,
    }).addTo(view)
    if (offer) {
      L.circleMarker([offer.lat, offer.lon], {
        radius: 6,
        color: '#f1f1f2',
        fillColor: '#7dcea0',
        fillOpacity: 1,
      }).addTo(view).bindTooltip('This device')
    }
    view.on('click', (event) => {
      const next = { lat: event.latlng.lat, lon: event.latlng.lng }
      marker.setLatLng([next.lat, next.lon])
      pinRef.current = next
      setPin(next)
    })
    const frame = requestAnimationFrame(() => view.invalidateSize())
    return () => {
      cancelAnimationFrame(frame)
      view.remove()
    }
  }, [step, offer?.lat, offer?.lon])

  function openPin() {
    if (!selected) return
    const savedHere = anchor?.status === 'placed' && anchor.bssid === selected.bssid && anchor.lat != null && anchor.lon != null
    const start = savedHere
      ? { lat: anchor.lat as number, lon: anchor.lon as number }
      : offer
        ? { lat: offer.lat, lon: offer.lon }
        : pin
    if (!start) return
    pinRef.current = start
    setPin(start)
    setStep('pin')
  }

  async function save() {
    if (!selected || !pin) return
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveAnchor({
        status: 'placed',
        ssid: selected.ssid,
        bssid: selected.bssid,
        lat: pin.lat,
        lon: pin.lon,
      })
      onSaved(saved)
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
      onSaved(await api.saveAnchor({ status: 'skipped' }))
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'The prompt could not be skipped')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="anchor-prompt" role="dialog" aria-labelledby="anchor-title">
      <div className="anchor-copy">
        <h2 id="anchor-title">Which Wi-Fi network is this device connected to?</h2>
        <p>The strongest signal is listed first. This chooses the access point you will place on the map. This device and that pin are the first two points. A phone drive at the same place adds a third range.</p>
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
        {step === 'pin' && selected && (
          <>
            <p>{selected.ssid || 'Hidden network'} · {selected.bssid}</p>
            <p>The gold pin starts where this device is, or on the spot you saved. Click the map to move it onto the access point, then save.</p>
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
            <button type="button" disabled={!selected || busy} onClick={openPin}>Place this access point</button>
          ) : (
            <>
              <button type="button" onClick={() => setStep('list')}>Back</button>
              <button type="button" disabled={!pin || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save this access point'}</button>
            </>
          )}
          {required && <button type="button" disabled={busy} onClick={() => void skip()}>Skip for now</button>}
          {!required && <button type="button" onClick={onClose}>Close</button>}
        </div>
      </div>
    </section>
  )
}
