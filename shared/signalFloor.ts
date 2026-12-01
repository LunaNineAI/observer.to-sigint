import { plottedHeight, STORY_M, type HeightFix } from './height.js'
import { distanceFromRssi } from './pathloss.js'

export function floorCenterM(floor: number, storyM = STORY_M): number {
  return (floor - 1) * storyM + storyM / 2
}

export function signalFloor(input: {
  siteFloor: number
  phone: HeightFix
  radio: HeightFix
  horizontalM: number
  rssi: number
  ground: number | null
  storyM?: number
}): { floor: number; source: 'altitude' | 'rssi' } {
  const storyM = input.storyM ?? STORY_M
  const phone = plottedHeight(input.phone, input.ground)
  const radio = plottedHeight(input.radio, input.ground)
  if (phone && radio && !phone.uncertain && !radio.uncertain) {
    const delta = Math.round((radio.meters - phone.meters) / storyM)
    return { floor: Math.max(1, input.siteFloor + delta), source: 'altitude' }
  }
  const range = distanceFromRssi(input.rssi, null)
  const horizontal = Number.isFinite(input.horizontalM) ? Math.max(0, input.horizontalM) : Number.POSITIVE_INFINITY
  const excess = Math.sqrt(Math.max(0, range * range - horizontal * horizontal))
  if (excess >= storyM / 2) return { floor: Math.max(1, input.siteFloor - 1), source: 'rssi' }
  return { floor: input.siteFloor, source: 'rssi' }
}
