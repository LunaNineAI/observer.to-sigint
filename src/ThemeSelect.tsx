import { useEffect, useState } from 'react'
import { pageStartedAt, runningLabel, runningSince } from './running'
import { applyTheme, readTheme, type ThemeName } from './theme'

function HeaderClock() {
  const [now, setNow] = useState(() => new Date())
  const [startedAt, setStartedAt] = useState(pageStartedAt)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    let stop = false
    void window.wifiMapping?.app?.started()?.then((value) => {
      if (stop) return
      setStartedAt(runningSince(Date.now(), value?.startedAt, pageStartedAt))
    }).catch(() => undefined)
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [])
  const label = runningLabel(now.getTime() - startedAt)
  return (
    <span className="header-clocks">
      <time className="header-clock" dateTime={now.toISOString()} aria-label="Current time">
        {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
      </time>
      <span className="header-uptime" role="timer" aria-label={`App running time, up ${label}`}>
        up {label}
      </span>
    </span>
  )
}

export function ThemeSelect() {
  const [theme, setTheme] = useState<ThemeName>(() => readTheme())
  return (
    <span className="header-tools">
      <label className="theme-select">
        Theme
        <select
          value={theme}
          onChange={(event) => {
            const next: ThemeName = event.target.value === 'dark' ? 'dark' : 'light'
            applyTheme(next)
            setTheme(next)
          }}
        >
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <HeaderClock />
    </span>
  )
}
