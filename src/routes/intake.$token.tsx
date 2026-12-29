import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { getPublicIntake, submitPublicIntake } from '~/server/practice'

export const Route = createFileRoute('/intake/$token')({
  component: IntakePage,
})

function IntakePage() {
  const { token } = Route.useParams()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState<string | null>(null)
  const [data, setData] = useState<Awaited<ReturnType<typeof getPublicIntake>> | null>(null)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let cancelled = false
    getPublicIntake({ data: { token } })
      .then((row) => {
        if (cancelled) return
        setData(row)
        setDone(row.submitted)
        setStatus('ready')
      })
      .catch((error) => {
        if (cancelled) return
        setMessage(error instanceof Error ? error.message : 'Not found')
        setStatus('error')
      })
    return () => {
      cancelled = true
    }
  }, [token])

  if (status === 'loading') {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <p>Loading the form…</p>
      </main>
    )
  }
  if (status === 'error' || !data) {
    return (
      <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
        <h1>Form unavailable</h1>
        <p>{message}</p>
      </main>
    )
  }

  return (
    <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
      <p style={{ color: 'var(--nx-muted)' }}>{data.practice}</p>
      <h1 className="font-display">Before your first session</h1>
      {done ? (
        <p>Thank you. Your answers are with the practice.</p>
      ) : (
        <form
          className="nx-panel nx-form-grid"
          onSubmit={async (event) => {
            event.preventDefault()
            setBusy(true)
            setMessage(null)
            try {
              await submitPublicIntake({ data: { token, answers } })
              setDone(true)
            } catch (error) {
              setMessage(error instanceof Error ? error.message : 'Could not send the form.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {data.questions.map((question) => (
            <label key={question.id}>
              <span className="nx-label">{question.prompt}</span>
              <textarea
                className="nx-textarea"
                required
                value={answers[question.id] || ''}
                onChange={(e) => setAnswers((current) => ({ ...current, [question.id]: e.target.value }))}
              />
            </label>
          ))}
          {message ? <p className="nx-field-error">{message}</p> : null}
          <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send answers'}
          </button>
        </form>
      )}
    </main>
  )
}
