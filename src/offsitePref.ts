import { useEffect, useState } from 'react'
import { Wardrive } from './native/drive'

const KEY = 'observer.offsite'

type Listener = (on: boolean) => void

const listeners = new Set<Listener>()

export function offsiteSync(): boolean {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setOffsiteSync(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // The choice stays in memory for this page.
  }
  for (const listener of listeners) listener(on)
  void Wardrive.setOffsite({ on }).catch(() => undefined)
}

export function useOffsiteSync(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(offsiteSync)
  useEffect(() => {
    const listener = (next: boolean) => setOn(next)
    listeners.add(listener)
    void Wardrive.setOffsite({ on: offsiteSync() }).catch(() => undefined)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return [on, setOffsiteSync]
}
