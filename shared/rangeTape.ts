export const TAPE_LIMIT = 120
export const PLAY_STEP_MS = 600

export interface RangeFrameNode {
  id: string
  x: number
  y: number
  color: string
  size: number
  fallback: string
  nameIds: string[]
  counted: boolean
  count: number
  bound?: boolean
}

export interface RangeFrame {
  key: string
  at: string | null
  nodes: RangeFrameNode[]
}

export interface RangeTape {
  frames: RangeFrame[]
  cursor: number
  playing: boolean
}

export function emptyTape(): RangeTape {
  return { frames: [], cursor: 0, playing: false }
}

export function frameKey(nodes: readonly RangeFrameNode[]): string {
  return nodes
    .filter((node) => !node.bound)
    .map((node) => `${node.id}:${node.color}:${node.size}:${Math.round(node.x)}:${Math.round(node.y)}`)
    .sort()
    .join('|')
}

export function makeFrame(at: string | null, nodes: RangeFrameNode[]): RangeFrame {
  return { key: frameKey(nodes), at, nodes }
}

export function pushFrame(tape: RangeTape, frame: RangeFrame): RangeTape {
  const last = tape.frames[tape.frames.length - 1]
  if (last && last.key === frame.key) return tape
  const shown = tape.frames[tape.cursor]
  const frames = [...tape.frames, frame].slice(-TAPE_LIMIT)
  const found = shown ? frames.indexOf(shown) : 0
  return { frames, cursor: Math.max(0, found), playing: tape.playing }
}

export function playTape(tape: RangeTape): RangeTape {
  if (tape.frames.length === 0 || tape.cursor >= tape.frames.length - 1) {
    return tape.playing ? { ...tape, playing: false } : tape
  }
  return tape.playing ? tape : { ...tape, playing: true }
}

export function pauseTape(tape: RangeTape): RangeTape {
  return tape.playing ? { ...tape, playing: false } : tape
}

export function stepTape(tape: RangeTape): RangeTape {
  if (!tape.playing) return tape
  const last = tape.frames.length - 1
  if (last < 1 || tape.cursor >= last) {
    return { ...tape, playing: false, cursor: Math.max(0, last) }
  }
  const cursor = tape.cursor + 1
  return { frames: tape.frames, cursor, playing: cursor < last }
}

export function waitingCount(tape: RangeTape): number {
  if (tape.frames.length === 0) return 0
  return Math.max(0, tape.frames.length - 1 - tape.cursor)
}
