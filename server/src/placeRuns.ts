import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { CLOSURE_CLASSES, type PlaceRecordRun } from '../../shared/placeRecord.js'
import { decryptJson, encryptJson } from './crypto.js'

type Db = Pick<pg.Pool | pg.PoolClient, 'query'>

export async function savePlaceRecord(db: Db, userId: string, run: PlaceRecordRun): Promise<void> {
  const sealed = encryptJson(run)
  await db.query(
    `INSERT INTO place_records (user_id, record_id, site_id, built_at, payload, nonce)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, run.id, run.siteId, run.builtAt, sealed.payload, sealed.nonce],
  )
}

export async function listPlaceRecords(db: Db, userId: string, limit = 24, siteId: string | null = null): Promise<PlaceRecordRun[]> {
  const result = await db.query<{ payload: Buffer; nonce: Buffer }>(
    `SELECT payload, nonce FROM place_records
     WHERE user_id = $1 AND ($3::text IS NULL OR site_id = $3)
     ORDER BY built_at DESC
     LIMIT $2`,
    [userId, limit, siteId],
  )
  return result.rows.flatMap((row) => {
    try {
      const run = asRun(decryptJson(row.payload, row.nonce))
      return run ? [run] : []
    } catch {
      return []
    }
  })
}

export function asRun(value: unknown): PlaceRecordRun | null {
  if (!value || typeof value !== 'object') return null
  const run = value as Partial<PlaceRecordRun>
  if (typeof run.id !== 'string' || typeof run.builtAt !== 'string' || typeof run.markdown !== 'string') return null
  if (run.markdown.length > 100_000 || (run.logMarkdown?.length ?? 0) > 100_000) return null
  if (run.prose !== 'model' && run.prose !== 'unavailable') return null
  if (!Array.isArray(run.proposals) || !Array.isArray(run.events)) return null
  if (run.proposals.length > 80 || run.events.length > 200) return null
  const proposals = run.proposals.flatMap((row) => {
    if (!row || typeof row !== 'object') return []
    const proposal = row as PlaceRecordRun['proposals'][number]
    if (typeof proposal.factId !== 'string' || typeof proposal.sentence !== 'string') return []
    if (!CLOSURE_CLASSES.includes(proposal.class) || proposal.sentence.length > 400) return []
    return [proposal]
  })
  return {
    id: run.id,
    siteId: typeof run.siteId === 'string' ? run.siteId : null,
    builtAt: run.builtAt,
    markdown: run.markdown,
    logMarkdown: typeof run.logMarkdown === 'string' ? run.logMarkdown : '',
    proposals,
    events: run.events.flatMap((row) => {
      if (!row || typeof row !== 'object') return []
      const event = row as PlaceRecordRun['events'][number]
      if (typeof event.at !== 'string' || typeof event.kind !== 'string' || typeof event.detail !== 'string') return []
      if (event.detail.length > 200) return []
      return [event]
    }),
    prose: run.prose,
    factHash: typeof run.factHash === 'string' ? run.factHash : '',
    cacheHit: run.cacheHit === true,
    model: typeof run.model === 'string' ? run.model : null,
  }
}

export function newRunId(): string {
  return randomUUID()
}
