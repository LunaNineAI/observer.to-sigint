import { useEffect, useState } from 'react'
import { applyTheme, readTheme, type ThemeName } from './theme'

function HeaderClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <time className="header-clock" dateTime={now.toISOString()} aria-label="Current time">
      {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}
    </time>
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
