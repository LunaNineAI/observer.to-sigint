import { useEffect } from 'react'
import { api } from './api'
import { onMacApp } from './native/drive'
import { publishSession, sessionToken } from './session'

const BEAT_KEY = 'observer.session.beat'
const TABS_KEY = 'observer.tabs'
const TAB_KEY = 'observer.tab'
const TAB_FRESH_MS = 120_000

function tabId(): string {
  let id = sessionStorage.getItem(TAB_KEY)
  if (!id) {
    id = crypto.randomUUID()
    sessionStorage.setItem(TAB_KEY, id)
  }
  return id
}

function readTabs(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(TABS_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const tabs: Record<string, number> = {}
    for (const [id, at] of Object.entries(parsed)) {
      if (typeof at === 'number') tabs[id] = at
    }
    return tabs
  } catch {
    return {}
  }
}

function writeTabs(tabs: Record<string, number>): void {
  const now = Date.now()
  const fresh: Record<string, number> = {}
  for (const [id, at] of Object.entries(tabs)) {
    if (now - at < TAB_FRESH_MS) fresh[id] = at
  }
  localStorage.setItem(TABS_KEY, JSON.stringify(fresh))
}

function markTab(): void {
  const tabs = readTabs()
  tabs[tabId()] = Date.now()
  writeTabs(tabs)
}

function forgetTab(): void {
  const tabs = readTabs()
  delete tabs[tabId()]
  writeTabs(tabs)
}

function otherTabs(): boolean {
  const mine = tabId()
  const now = Date.now()
  return Object.entries(readTabs()).some(([id, at]) => id !== mine && now - at < TAB_FRESH_MS)
}

function currentBeat(): number {
  const value = Number(localStorage.getItem(BEAT_KEY) ?? '0')
  return Number.isInteger(value) && value > 0 ? value : 0
}

function bumpBeat(): number {
  const next = currentBeat() + 1
  localStorage.setItem(BEAT_KEY, String(next))
  return next
}

function pingBeat(): number {
  const current = currentBeat()
  if (current > 0) return current
  return bumpBeat()
}

export function useSessionPresence(active = true): void {
  useEffect(() => {
    if (!active || !sessionToken()) return
    publishSession()
    let stop = false
    const ping = () => {
      if (stop || !sessionToken()) return
      void api.pingSession(pingBeat()).catch(() => {
        if (!sessionToken()) window.location.assign('/')
      })
    }
    const delay = () => (document.hidden ? 60_000 : 30_000)
    let timer = window.setInterval(ping, delay())
    const onVisible = () => {
      window.clearInterval(timer)
      timer = window.setInterval(ping, delay())
      if (!document.hidden) ping()
    }
    const onShow = () => {
      markTab()
      ping()
    }
    const onHide = () => {
      forgetTab()
      if (onMacApp() || otherTabs() || !sessionToken()) return
      api.pauseSession(bumpBeat())
    }
    markTab()
    ping()
    const tabTimer = window.setInterval(markTab, 2_000)
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pageshow', onShow)
    window.addEventListener('pagehide', onHide)
    return () => {
      stop = true
      window.clearInterval(timer)
      window.clearInterval(tabTimer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pageshow', onShow)
      window.removeEventListener('pagehide', onHide)
      forgetTab()
    }
  }, [active])
}
