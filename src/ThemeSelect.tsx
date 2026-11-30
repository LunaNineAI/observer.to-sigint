import { useState } from 'react'
import { applyTheme, readTheme, type ThemeName } from './theme'

export function ThemeSelect() {
  const [theme, setTheme] = useState<ThemeName>(() => readTheme())
  return (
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
  )
}
