import L from 'leaflet'

type BearingMap = L.Map & {
  _observerBearing?: number
  _observerBearingReady?: boolean
}

export function setMapBearing(map: L.Map, bearingDeg: number) {
  const marked = map as BearingMap
  const bearing = normalizeBearing(bearingDeg)
  marked._observerBearing = bearing
  const container = map.getContainer()
  if (bearing === 0) {
    container.style.transform = ''
    container.classList.remove('is-bearing')
    container.style.removeProperty('--map-bearing')
  } else {
    container.style.transformOrigin = 'center center'
    container.style.transform = `rotate(${-bearing}deg)`
    container.classList.add('is-bearing')
    container.style.setProperty('--map-bearing', `${bearing}deg`)
  }
  if (!marked._observerBearingReady) {
    marked._observerBearingReady = true
    const base = L.Map.prototype.mouseEventToContainerPoint
    map.mouseEventToContainerPoint = function (event: MouseEvent) {
      const turn = (this as BearingMap)._observerBearing ?? 0
      if (!turn) return base.call(this, event)
      const host = this.getContainer()
      const rect = host.getBoundingClientRect()
      const parent = host.parentElement
      const parentRect = parent?.getBoundingClientRect()
      const scale = parent && parentRect && parent.offsetWidth > 0 ? parentRect.width / parent.offsetWidth : 1
      const dx = (event.clientX - (rect.left + rect.width / 2)) / (scale || 1)
      const dy = (event.clientY - (rect.top + rect.height / 2)) / (scale || 1)
      const local = clockwise(dx, dy, turn)
      const size = this.getSize()
      return L.point(local.x + size.x / 2, local.y + size.y / 2)
    }
  }
}

export function mapBearing(map: L.Map): number {
  return (map as BearingMap)._observerBearing ?? 0
}

function normalizeBearing(bearingDeg: number): number {
  if (!Number.isFinite(bearingDeg)) return 0
  const turned = ((bearingDeg % 360) + 360) % 360
  if (turned < 0.05 || turned > 359.95) return 0
  return turned
}

function clockwise(x: number, y: number, degrees: number): { x: number; y: number } {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}
