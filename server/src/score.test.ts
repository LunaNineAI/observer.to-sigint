import assert from 'node:assert/strict'
import { latLonFromEastNorth } from '../../shared/height.js'
import {
  BLUETOOTH_POINTS,
  CLOSE_POINTS,
  DRIVE_METERS_PER_POINT,
  FIRMWARE_POINTS,
  FLY_METERS_PER_POINT,
  SITE_WALK_POINTS,
  WALK_METERS_PER_POINT,
  closeAward,
  emptyScore,
  firmwareAward,
  presentScore,
  reputationFor,
  scoreStep,
  titleProgress,
  walkAlreadyEarned,
  walkAward,
  type ScoreInput,
  type ScoreState,
} from '../../shared/score.js'

const place = { lat: 47.6, lon: -122.3 }

function input(iso: string, east: number, extra: Partial<ScoreInput> = {}): ScoreInput {
  const point = latLonFromEastNorth(place.lat, place.lon, east, 0)
  return {
    scanId: extra.scanId ?? iso,
    observedAt: iso,
    lat: point.lat,
    lon: point.lon,
    altitudeM: null,
    verticalAccuracyM: null,
    relativeM: null,
    speedMps: null,
    newBssids: [],
    newCellKeys: [],
    ...extra,
  }
}

function at(seconds: number): string {
  return new Date(Date.parse('2026-01-01T00:00:00.000Z') + seconds * 1000).toISOString()
}

const firstRadio = scoreStep(emptyScore(), input(at(0), 0, { newBssids: ['AA:BB:CC:DD:EE:01'] }))
assert.equal(firstRadio.state.points, 10)
assert.equal(firstRadio.state.newAccessPoints, 1)
assert.equal(firstRadio.awards[0]?.subject, 'aa:bb:cc:dd:ee:01')
const again = scoreStep(firstRadio.state, input(at(40), 0))
assert.equal(again.state.points, 10)
assert.equal(again.state.newAccessPoints, 1)
assert.equal(again.awards.some((award) => award.kind === 'ap'), false)

const pair = scoreStep(emptyScore(), input(at(0), 0, { newBssids: ['aa:bb:cc:dd:ee:01', 'aa:bb:cc:dd:ee:02'] }))
assert.equal(pair.state.points, 20)
assert.equal(pair.awards.every((award) => award.points === 10), true)

const tower = scoreStep(emptyScore(), input(at(0), 0, { newCellKeys: ['lte:310:260:1:2'] }))
assert.equal(tower.state.points, 5)
assert.equal(tower.state.newCells, 1)

assert.equal(BLUETOOTH_POINTS, 0)
assert.equal(scoreStep(emptyScore(), input(at(0), 0)).state.points, 0)

const originScore = scoreStep(emptyScore(), input(at(0), 0, { speedMps: 1 }))
const jumped = scoreStep(originScore.state, input(at(5), 2000, { speedMps: 1 }))
assert.equal(jumped.state.points, 0)
assert.equal(jumped.state.walkM, 0)
assert.equal(jumped.state.driveM, 0)
assert.equal(jumped.state.last?.lat, originScore.state.last?.lat)
assert.equal(jumped.state.last?.lon, originScore.state.last?.lon)
const followed = scoreStep(jumped.state, input(at(6), 2010, { speedMps: 1 }))
assert.equal(followed.state.points, 0)
assert.equal(followed.state.walkM, 0)
assert.equal(followed.state.driveM, 0)
assert.equal(followed.state.last?.lat, originScore.state.last?.lat)
assert.equal(followed.state.last?.lon, originScore.state.last?.lon)

const disagreed = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 1 })).state,
  input(at(20), 400, { speedMps: 1 }),
)
assert.equal(disagreed.state.points, 0)
assert.equal(disagreed.state.driveM, 0)

const walked = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 2 })).state,
  input(at(40), 100, { speedMps: 2.5 }),
)
assert.ok(walked.state.walkM > 90 && walked.state.walkM < 110)
assert.equal(walked.awards.find((award) => award.kind === 'motion')?.points, Math.floor(walked.state.walkM / WALK_METERS_PER_POINT))
assert.equal(walked.state.points, Math.floor(walked.state.walkM / WALK_METERS_PER_POINT))
assert.equal(walked.state.driveM, 0)

const partial = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 2 })).state,
  input(at(20), 40, { speedMps: 2 }),
)
assert.equal(partial.state.points, Math.floor(partial.state.walkM / WALK_METERS_PER_POINT))
const carried = scoreStep(partial.state, input(at(40), 80, { speedMps: 2 }))
assert.ok(carried.state.points > partial.state.points)
assert.equal(carried.state.points, Math.floor(carried.state.walkM / WALK_METERS_PER_POINT))

const driven = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 20 })).state,
  input(at(20), 400, { speedMps: 20 }),
)
assert.ok(driven.state.driveM > 390 && driven.state.driveM < 410)
assert.equal(driven.awards.find((award) => award.kind === 'motion')?.points, Math.floor(driven.state.driveM / DRIVE_METERS_PER_POINT))
assert.equal(driven.state.points, Math.floor(driven.state.driveM / DRIVE_METERS_PER_POINT))
assert.equal(driven.state.walkM, 0)

const flown = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 4, relativeM: 25 })).state,
  input(at(20), 100, { speedMps: 4, relativeM: 25 }),
)
assert.ok(flown.state.flyM > 90 && flown.state.flyM < 110)
assert.equal(flown.awards.find((award) => award.kind === 'motion')?.points, Math.floor(flown.state.flyM / FLY_METERS_PER_POINT))
assert.equal(flown.state.points, Math.floor(flown.state.flyM / FLY_METERS_PER_POINT))
assert.equal(flown.state.walkM, 0)

const noisy = scoreStep(
  scoreStep(emptyScore(), input(at(0), 0, { speedMps: 2.5, altitudeM: 10, verticalAccuracyM: 4 })).state,
  input(at(40), 100, { speedMps: 2.5, altitudeM: 80, verticalAccuracyM: 30 }),
)
assert.equal(noisy.state.flyM, 0)
assert.equal(noisy.state.points, Math.floor(noisy.state.walkM / WALK_METERS_PER_POINT))
assert.ok(noisy.state.walkM > 90)

const seeded = scoreStep(emptyScore(), input(at(0), 0, { speedMps: 5 }))
const nearCap: ScoreState = { ...seeded.state, points: 0, motionDay: '2026-01-01', motionPointsToday: 299 }
const capped = scoreStep(nearCap, input(at(20), 100, { speedMps: 5 }))
assert.equal(capped.awards.find((award) => award.kind === 'motion')?.points, 1)
assert.equal(capped.state.motionPointsToday, 300)
const afterCap = scoreStep(capped.state, input(at(40), 200, { speedMps: 5, newBssids: ['aa:bb:cc:dd:ee:10'] }))
assert.equal(afterCap.awards.some((award) => award.kind === 'motion'), false)
assert.equal(afterCap.awards.find((award) => award.kind === 'ap')?.points, 10)
assert.equal(afterCap.state.points, capped.state.points + 10)

const late = scoreStep(emptyScore(), input('2026-01-01T23:59:30.000Z', 0, { speedMps: 4 }))
const full: ScoreState = { ...late.state, points: 0, walkM: 0, motionDay: '2026-01-01', motionPointsToday: 300 }
const blocked = scoreStep(full, input('2026-01-01T23:59:50.000Z', 80, { speedMps: 4 }))
assert.equal(blocked.awards.length, 0)
assert.equal(blocked.state.motionPointsToday, 300)
const reset: ScoreState = { ...blocked.state, walkM: 0 }
const tomorrow = scoreStep(reset, input('2026-01-02T00:00:10.000Z', 160, { speedMps: 4 }))
assert.equal(tomorrow.state.motionDay, '2026-01-02')
assert.equal(tomorrow.awards[0]?.points, Math.floor(tomorrow.state.walkM / WALK_METERS_PER_POINT))
assert.ok((tomorrow.awards[0]?.points ?? 0) > 0)
assert.equal(tomorrow.state.motionPointsToday, tomorrow.awards[0]?.points)

assert.equal(reputationFor(0).title, 'Observer')
assert.equal(reputationFor(99).title, 'Observer')
assert.equal(reputationFor(99).nextTitle, 'Field')
assert.equal(reputationFor(100).title, 'Field')
assert.equal(reputationFor(100).nextPoints, 500)
assert.equal(reputationFor(499).title, 'Field')
assert.equal(reputationFor(500).title, 'Surveyor')
assert.equal(reputationFor(2000).title, 'Driver')
assert.equal(reputationFor(7999).title, 'Driver')
assert.equal(reputationFor(8000).title, 'Pilot')
assert.equal(reputationFor(8000).nextTitle, null)
assert.equal(reputationFor(9000).title, 'Pilot')
assert.equal(titleProgress(0), 0)
assert.equal(titleProgress(50), 0.5)
assert.equal(titleProgress(8000), 1)
assert.equal(titleProgress(9000), 1)
assert.equal(presentScore(emptyScore()).hourPoints, 0)
assert.equal(presentScore(emptyScore(), 42).hourPoints, 42)
assert.equal(presentScore(emptyScore(), 3.9).hourPoints, 3)
assert.equal(presentScore(emptyScore(), -5).hourPoints, 0)

const radio = { kind: 'ap', id: 'aa:bb:cc:dd:ee:01' }
assert.equal(SITE_WALK_POINTS, 25)
assert.equal(FIRMWARE_POINTS, 15)
assert.equal(CLOSE_POINTS, 20)
assert.equal(walkAlreadyEarned(0, 0), false)
const firstWalk = walkAward({ siteId: 'site-1', heardBeacons: 1, alreadyEarned: walkAlreadyEarned(0, 0) })
assert.equal(firstWalk?.kind, 'walk')
assert.equal(firstWalk?.subject, 'site-1')
assert.equal(firstWalk?.points, SITE_WALK_POINTS)
assert.equal(walkAward({ siteId: 'site-1', heardBeacons: 0, alreadyEarned: false }), null)
assert.equal(walkAward({ siteId: '  ', heardBeacons: 2, alreadyEarned: false }), null)
assert.equal(walkAward({ siteId: 'site-1', heardBeacons: 4, alreadyEarned: walkAlreadyEarned(3, 0) }), null)
assert.equal(walkAward({ siteId: 'site-1', heardBeacons: 4, alreadyEarned: walkAlreadyEarned(0, 2) }), null)

assert.equal(firmwareAward({ ...radio, model: 'Desk', firmware: '' }, null), null)
assert.equal(firmwareAward({ ...radio, model: '', firmware: '1.0' }, null), null)
assert.equal(firmwareAward({ ...radio, model: '  ', firmware: '  ' }, null), null)
const recorded = firmwareAward({ ...radio, model: 'Desk', firmware: '1.0' }, null)
assert.equal(recorded?.kind, 'firmware')
assert.equal(recorded?.points, FIRMWARE_POINTS)
assert.equal(recorded && 'dispositionKind' in recorded ? recorded.dispositionKind : '', 'ap')
assert.equal(firmwareAward({ ...radio, model: 'Desk', firmware: '1.2' }, { model: 'Desk', firmware: '1.0' }), null)
assert.ok(firmwareAward({ ...radio, model: 'Desk', firmware: '1.0' }, { model: 'Desk', firmware: '' }))

assert.equal(closeAward({ ...radio, status: 'verified' }, null), null)
assert.equal(closeAward({ ...radio, status: 'verified' }, { status: 'verified' }), null)
const closed = closeAward({ ...radio, status: 'patched' }, null)
assert.equal(closed?.kind, 'close')
assert.equal(closed?.points, CLOSE_POINTS)
assert.equal(closeAward({ ...radio, status: 'accepted' }, { status: 'patched' }), null)
assert.equal(closeAward({ ...radio, status: 'false_match' }, { status: 'accepted' }), null)
assert.ok(closeAward({ ...radio, status: 'false_match' }, { status: 'verified' }))
assert.equal(closeAward({ kind: 'ap', id: '  ', status: 'patched' }, null), null)
