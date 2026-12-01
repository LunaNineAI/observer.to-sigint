import assert from 'node:assert/strict'
import {
  TAPE_LIMIT,
  emptyTape,
  frameKey,
  makeFrame,
  pauseTape,
  playTape,
  pushFrame,
  stepTape,
  waitingCount,
  type RangeFrameNode,
} from '../../shared/rangeTape.js'

function node(id: string, x: number, y = 0): RangeFrameNode {
  return {
    id,
    x,
    y,
    color: '#fff',
    size: 10,
    fallback: id,
    nameIds: [id],
    counted: false,
    count: 1,
  }
}

function frame(index: number) {
  return makeFrame(`t${index}`, [node('phone', 0, 0), node('a', index, 0)])
}

let tape = emptyTape()
tape = pushFrame(tape, frame(0))
assert.equal(tape.cursor, 0)
assert.equal(tape.playing, false)
tape = pushFrame(tape, frame(1))
assert.equal(tape.cursor, 0, 'a paused tape stays on the frame already showing')
assert.equal(tape.frames.length, 2)
assert.equal(waitingCount(tape), 1)

const duplicate = pushFrame(tape, makeFrame('later', [node('phone', 0, 0), node('a', 1, 0)]))
assert.equal(duplicate, tape)

const renamed = pushFrame(tape, makeFrame('rename', [
  { ...node('phone', 0, 0), fallback: 'Handset' },
  node('a', 1, 0),
]))
assert.equal(renamed, tape)
assert.equal(frameKey([node('a', 1, 1), { ...node('bound-north', 4, 4), bound: true }]), frameKey([node('a', 1, 1)]))

tape = playTape(tape)
assert.equal(tape.playing, true)
tape = stepTape(tape)
assert.equal(tape.cursor, 1)
assert.equal(tape.playing, false, 'playback stops on the newest frame')
assert.equal(waitingCount(tape), 0)
assert.equal(playTape(tape).playing, false)

tape = pushFrame(tape, frame(2))
tape = pushFrame(tape, frame(3))
tape = playTape(tape)
tape = stepTape(tape)
assert.equal(tape.cursor, 2)
assert.equal(tape.playing, true)
tape = pushFrame(tape, frame(4))
assert.equal(tape.cursor, 2, 'a frame saved during playback waits its turn')
tape = stepTape(tape)
assert.equal(tape.cursor, 3)
assert.equal(tape.playing, true)
tape = stepTape(tape)
assert.equal(tape.cursor, 4)
assert.equal(tape.playing, false)

const paused = pauseTape(playTape(pushFrame(tape, frame(5))))
assert.equal(paused.playing, false)
assert.equal(stepTape(paused), paused)

let trimmed = emptyTape()
for (let index = 0; index < TAPE_LIMIT; index += 1) trimmed = pushFrame(trimmed, frame(index))
trimmed = { frames: trimmed.frames, cursor: 10, playing: false }
const shown = trimmed.frames[10]
trimmed = pushFrame(trimmed, frame(TAPE_LIMIT))
assert.equal(trimmed.frames.length, TAPE_LIMIT)
assert.equal(trimmed.frames[trimmed.cursor], shown)
assert.equal(trimmed.cursor, 9)

let dropped = emptyTape()
for (let index = 0; index < 5; index += 1) dropped = pushFrame(dropped, frame(index))
dropped = { frames: dropped.frames, cursor: 4, playing: true }
for (let index = 5; index < 5 + TAPE_LIMIT; index += 1) dropped = pushFrame(dropped, frame(index))
assert.equal(dropped.frames.length, TAPE_LIMIT)
assert.equal(dropped.cursor, 0)
assert.equal(dropped.frames[0].key, frame(5).key)
assert.equal(dropped.playing, true)
