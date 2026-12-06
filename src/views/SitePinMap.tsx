import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLoggedError } from '../OutputLog'
import L from 'leaflet'
import { promptLocation } from '../native/drive'
import { streetTiles } from '../tiles'
import { SITE_FILTER_COLOR } from '../ViewFilterBar'

export const LOCATION_UNAVAILABLE = 'Location is unavailable. Allow location, then save the site.'

export interface SitePin {
  lat: number
  lon: number
}

export function freshFix(): Promise<SitePin> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      promptLocation()
      reject(new Error(LOCATION_UNAVAILABLE))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const pin = { lat: position.coords.latitude, lon: position.coords.longitude }
        if (!usablePin(pin.lat, pin.lon)) {
          promptLocation()
          reject(new Error(LOCATION_UNAVAILABLE))
          return
        }
        resolve(pin)
      },
      () => {
        promptLocation()
        reject(new Error(LOCATION_UNAVAILABLE))
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    )
  })
}

export function useFreshSitePin(active: boolean, session = 0): {
  pin: SitePin | null
  setPin: (next: SitePin) => void
  locating: boolean
  error: string
  retry: () => void
} {
  const [pin, setPin] = useState<SitePin | null>(null)
  const [locating, setLocating] = useState(false)
  const [error, setError] = useLoggedError()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (active) return
    setPin(null)
    setLocating(false)
    setError('')
  }, [active])

  useEffect(() => {
    if (!active) return
    let stop = false
    setPin(null)
    setError('')
    setLocating(true)
    void freshFix().then(
      (next) => {
        if (stop) return
        setPin(next)
        setLocating(false)
      },
      (reason: unknown) => {
        if (stop) return
        setLocating(false)
        setError(reason instanceof Error ? reason.message : LOCATION_UNAVAILABLE)
      },
    )
    return () => {
      stop = true
    }
  }, [active, attempt, session])

  return {
    pin,
    setPin,
    locating,
    error,
    retry: () => setAttempt((value) => value + 1),
  }
}

export function SitePinEditor({
  pin,
  radiusM,
  onPin,
  locating,
  failed,
  onRetry,
  note = '',
}: {
  pin: SitePin | null
  radiusM: number
  onPin: (next: SitePin) => void
  locating: boolean
  failed: boolean
  onRetry: () => void
  note?: string
}) {
  return (
    <>
      {locating && <p className="owned-help site-pin-note">Finding this device…</p>}
      {failed && <button type="button" onClick={onRetry}>Find this device</button>}
      {pin && (
        <>
          <p className="owned-help site-pin-note">
            The pin starts at the new GPS fix. Click the map to move the site center.{note ? ` ${note}` : ''}
          </p>
          <SitePinMap pin={pin} radiusM={radiusM} onPin={onPin} />
        </>
      )}
    </>
  )
}

function SitePinMap({
  pin,
  radiusM,
  onPin,
}: {
  pin: SitePin
  radiusM: number
  onPin: (next: SitePin) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const onPinRef = useRef(onPin)
  const markerRef = useRef<L.CircleMarker | null>(null)
  const circleRef = useRef<L.Circle | null>(null)
  const pinRef = useRef(pin)
  const radiusRef = useRef(radiusM)
  onPinRef.current = onPin
  pinRef.current = pin
  radiusRef.current = radiusM

  useLayoutEffect(() => {
    const node = host.current
    if (!node) return
    const start = pinRef.current
    const view = L.map(node, { zoomControl: true })
    streetTiles().addTo(view)
    view.setView([start.lat, start.lon], 18)
    const marker = L.circleMarker([start.lat, start.lon], {
      radius: 9,
      color: '#f5d76e',
      fillColor: '#f5d76e',
      fillOpacity: 1,
      interactive: false,
    }).addTo(view)
    marker.bindTooltip('Access point')
    const circle = L.circle([start.lat, start.lon], {
      radius: drawnRadius(radiusRef.current),
      color: SITE_FILTER_COLOR,
      weight: 1,
      fillColor: SITE_FILTER_COLOR,
      fillOpacity: 0.12,
      interactive: false,
    }).addTo(view)
    markerRef.current = marker
    circleRef.current = circle
    view.on('click', (event) => {
      const next = { lat: event.latlng.lat, lon: event.latlng.lng }
      if (!usablePin(next.lat, next.lon)) return
      marker.setLatLng([next.lat, next.lon])
      circle.setLatLng([next.lat, next.lon])
      onPinRef.current(next)
    })
    // Leaflet cancels wheel events to zoom. Stop that unless the user is
    // pinching or holding Ctrl/Cmd, so the site form behind the map can scroll.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return
      event.stopImmediatePropagation()
    }
    node.addEventListener('wheel', onWheel, { capture: true, passive: true })
    const frame = requestAnimationFrame(() => view.invalidateSize())
    return () => {
      cancelAnimationFrame(frame)
      node.removeEventListener('wheel', onWheel, { capture: true })
      markerRef.current = null
      circleRef.current = null
      view.remove()
    }
  }, [])

  useLayoutEffect(() => {
    markerRef.current?.setLatLng([pin.lat, pin.lon])
    circleRef.current?.setLatLng([pin.lat, pin.lon])
    circleRef.current?.setRadius(drawnRadius(radiusM))
  }, [pin.lat, pin.lon, radiusM])

  return <div ref={host} className="map site-pin-map" aria-label="Access point pin" />
}

function drawnRadius(radiusM: number): number {
  return Number.isFinite(radiusM) && radiusM > 0 ? radiusM : 1
}

function usablePin(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180
}
