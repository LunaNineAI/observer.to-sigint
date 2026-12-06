export const ENROLLMENT_CLASSES = ['vendor_update', 'isolate', 'mac_setting'] as const
export const CLOSURE_CLASSES = ['vendor_update', 'isolate', 'mac_setting', 'accept'] as const

export type EnrollmentClass = (typeof ENROLLMENT_CLASSES)[number]
export type ClosureClass = (typeof CLOSURE_CLASSES)[number]

export interface AgentProposal {
  factId: string
  class: ClosureClass
  sentence: string
  kept: boolean
  dropReason: string | null
}

export interface AgentEvent {
  at: string
  kind: 'compiled' | 'called' | 'cached' | 'accepted' | 'dropped' | 'unavailable'
  detail: string
}

export interface ComposedRecord {
  markdown: string
  logMarkdown: string
  proposals: AgentProposal[]
  events: AgentEvent[]
  prose: 'model' | 'unavailable'
  factHash: string
  cacheHit: boolean
  model: string | null
}

/** A page written before the place record was removed. Stored rows stay readable by the account store. */
export interface PlaceRecordRun extends ComposedRecord {
  id: string
  siteId: string | null
  builtAt: string
}
