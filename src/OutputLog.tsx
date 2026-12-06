import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { clearOutput, logError, outputLines, subscribeOutput, type OutputLine } from '../shared/outputLog'

const WIDE_QUERY = '(min-width: 900px)'

export function useWideLayout(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches)
  useEffect(() => {
    const media = window.matchMedia(WIDE_QUERY)
    const onChange = () => setWide(media.matches)
    onChange()
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])
  return wide
}

function useOutputLines(): readonly OutputLine[] {
  return useSyncExternalStore(subscribeOutput, outputLines, outputLines)
}

function clock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function OutputLog({ pin = null }: { pin?: ReactNode }) {
  const lines = useOutputLines()
  const listRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    const node = listRef.current
    if (!node || !stick.current) return
    node.scrollTop = node.scrollHeight
  }, [lines])

  return (
    <aside className="output-log" aria-label="Output">
      {pin}
      <div className="output-log-bar">
        <h2>Output</h2>
        <button type="button" onClick={() => clearOutput()} disabled={lines.length === 0}>Clear</button>
      </div>
      <div
        ref={listRef}
        className="output-log-list"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        onScroll={() => {
          const node = listRef.current
          if (!node) return
          stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
        }}
      >
        {lines.length === 0 ? <p className="empty">Nothing recorded yet.</p> : lines.map((line) => (
          <p key={line.id} className={line.level === 'error' ? 'output-line error' : 'output-line'}>
            <time dateTime={line.at}>{clock(line.at)}</time>
            <span>{line.message}</span>
          </p>
        ))}
      </div>
    </aside>
  )
}

export function useLoggedError(initial: string | (() => string) = ''): [string, (message: string) => void] {
  const [error, setError] = useState(initial)
  const report = (message: string) => {
    setError(message)
    if (message) logError(message)
  }
  const initialError = useRef(error)
  useEffect(() => {
    if (initialError.current) logError(initialError.current)
  }, [])
  return [error, report]
}
