import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { UnitSystem } from '../shared/units'

const UnitSystemContext = createContext<UnitSystem>('metric')

export function UnitSystemProvider({ system, children }: { system: UnitSystem; children: ReactNode }) {
  return <UnitSystemContext.Provider value={system}>{children}</UnitSystemContext.Provider>
}

export function useUnitSystem(): UnitSystem {
  return useContext(UnitSystemContext)
}

export function useUnitChoice(account: { id: string; units?: UnitSystem } | null): [UnitSystem, (units: UnitSystem) => void] {
  const [choice, setChoice] = useState<UnitSystem | null>(null)
  useEffect(() => {
    setChoice(null)
  }, [account?.id])
  return [choice ?? (account?.units === 'imperial' ? 'imperial' : 'metric'), setChoice]
}
