import { useState, type FormEvent } from 'react'
import { useLoggedError } from './OutputLog'
import { api } from './api'
import { track } from './analytics'

export type AskDataset = 'wifi' | 'account'

export function AskBox({
  dataset,
  subscribed,
}: {
  dataset: AskDataset
  subscribed: boolean
}) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useLoggedError()
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const reply = await api.ask(dataset, question)
      track('ask_submitted', { dataset })
      setAnswer(reply.answer)
    } catch (reason: unknown) {
      setAnswer('')
      setError(reason instanceof Error ? reason.message : 'The question could not be answered')
    } finally {
      setBusy(false)
    }
  }

  if (!subscribed) return <p className="note">Questions about this account are part of the $5 monthly plan.</p>
  return (
    <form className="ask" onSubmit={(event) => void submit(event)}>
      <label>
        Ask about this account
        <input value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={1000} required />
      </label>
      <button type="submit" disabled={busy}>{busy ? 'Asking…' : 'Ask'}</button>
      {error && <p className="warn">{error}</p>}
      {answer && <p className="answer">{answer}</p>}
    </form>
  )
}
