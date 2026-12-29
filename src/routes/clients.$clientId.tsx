import { createFileRoute, Link } from '@tanstack/react-router'
import { useCallback, useState } from 'react'
import { AppShell } from '~/components/AppShell'
import { useDesk } from '~/components/DeskProvider'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { audienceLabels } from '~/lib/audience'
import { getAccessToken } from '~/lib/session'
import { signalLabel } from '~/lib/task-progress'
import type { AssignmentStatus, WorkSignal } from '~/lib/types'
import { getClient, updateAssignment } from '~/server/data'
import { PAYMENT_STATE_LABELS } from '~/lib/desk'
import {
  addSessionNote,
  ensureClientHome,
  getClientCare,
  sendIntakeForm,
} from '~/server/practice'

export const Route = createFileRoute('/clients/$clientId')({
  component: ClientDetailPage,
})

function ClientDetailPage() {
  const { clientId } = Route.useParams()
  const fetchClient = useCallback(
    (accessToken: string | undefined) => getClient({ data: { accessToken, id: clientId } }),
    [clientId],
  )
  const state = useOwnerQuery(fetchClient, { requireAuth: true })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const { isDesk, role } = useDesk()
  const fetchCare = useCallback(
    (accessToken: string | undefined) => getClientCare({ data: { accessToken: accessToken!, clientId } }),
    [clientId],
  )
  const care = useOwnerQuery(fetchCare, { requireAuth: true })
  const [note, setNote] = useState('')
  const [privateNote, setPrivateNote] = useState(false)
  const [careMsg, setCareMsg] = useState<string | null>(null)

  const people = audienceLabels(state.status === 'ready' ? state.data.audience : undefined)

  async function patchAssignment(input: {
    assignmentId: string
    status?: AssignmentStatus
    ownerSignal?: WorkSignal | null
    clearOwnerSignal?: boolean
  }) {
    setBusy(true)
    setMsg(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      await updateAssignment({ data: { accessToken, ...input } })
      await state.reload()
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  if (state.status === 'loading') {
    return (
      <AppShell>
        <p style={{ color: 'var(--nx-muted)' }}>Loading {people.singular}…</p>
      </AppShell>
    )
  }
  if (state.status === 'error') {
    return (
      <AppShell>
        <div className="nx-callout">{state.message}</div>
      </AppShell>
    )
  }

  const { client, assignments, tasks, person } = state.data

  if (!client) {
    return (
      <AppShell peopleLabel={people.titlePlural}>
        <div className="nx-panel">
          <h1 className="font-display" style={{ marginTop: 0 }}>
            {people.titleSingular} not found
          </h1>
          <p className="nx-panel-muted">Not in your roster (owner-scoped).</p>
          <Link to="/clients" style={{ color: 'var(--nx-accent-deep)', fontWeight: 650 }}>
            Back to {people.plural}
          </Link>
        </div>
      </AppShell>
    )
  }

  return (
    <AppShell peopleLabel={people.titlePlural}>
      <p style={{ margin: '0 0 0.75rem' }}>
        <Link to="/clients" style={{ color: 'var(--nx-accent-deep)', fontWeight: 650, fontSize: '0.9rem' }}>
          ← {people.titlePlural}
        </Link>
      </p>

      <header className="nx-page-header nx-animate-in">
        <div>
          <h1 className="font-display">{client.full_name || client.email}</h1>
          <p>{client.email}</p>
        </div>
        <div className="nx-page-actions">
          {isDesk ? (
            <Link to="/book" search={{ client: client.id }} className="nx-btn nx-btn-primary">
              Book a session
            </Link>
          ) : (
            <Link to="/tasks" className="nx-btn nx-btn-primary">
              New assignment
            </Link>
          )}
        </div>
      </header>

      <div className="nx-panel nx-animate-in" style={{ marginBottom: '1rem' }}>
        <div
          style={{
            display: 'grid',
            gap: '0.85rem',
            gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))',
          }}
        >
          <div>
            <div className="nx-label">Status</div>
            <span
              className={`nx-badge ${client.status === 'active' ? 'nx-badge-active' : 'nx-badge-inactive'}`}
            >
              {client.status}
            </span>
          </div>
          <div>
            <div className="nx-label">Referral code</div>
            <div>{client.tags[0] || '—'}</div>
          </div>
          <div>
            <div className="nx-label">Linked</div>
            <div>{new Date(client.created_at).toLocaleString()}</div>
          </div>
          {person && (
            <>
              <div>
                <div className="nx-label">Completion</div>
                <div>{Math.round(person.completionRate * 100)}%</div>
              </div>
              <div>
                <div className="nx-label">Working</div>
                <div>{signalLabel(person.computedSignal)}</div>
              </div>
              <div>
                <div className="nx-label">Overdue</div>
                <div>{person.overdue}</div>
              </div>
            </>
          )}
        </div>
        {client.notes && (
          <p style={{ marginTop: '1rem', marginBottom: 0, color: 'var(--nx-slate)' }}>{client.notes}</p>
        )}
      </div>

      <div className="nx-panel nx-animate-in-delay">
        <h2 className="nx-panel-title">Task assignments</h2>
        {msg && <p className="nx-panel-muted">{msg}</p>}
        {assignments.length === 0 ? (
          <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
            No Front Desk task assignments stored yet for this {people.singular}.
          </p>
        ) : (
          <table className="nx-table">
            <thead>
              <tr>
                <th>Task</th>
                <th>Status</th>
                <th>Completed</th>
                {isDesk ? null : <th>Owner note</th>}
              </tr>
            </thead>
            <tbody>
              {assignments.map((a) => {
                const task = tasks.find((t) => t.id === a.task_id)
                return (
                  <tr key={a.id}>
                    <td style={{ fontWeight: 600 }}>{task?.title || a.task_id}</td>
                    <td>
                      <select
                        className="nx-select"
                        style={{ minWidth: 120 }}
                        value={a.status}
                        disabled={busy}
                        onChange={(e) =>
                          patchAssignment({
                            assignmentId: a.id,
                            status: e.target.value as AssignmentStatus,
                          })
                        }
                      >
                        <option value="pending">Pending</option>
                        <option value="in_progress">In progress</option>
                        <option value="completed">Completed</option>
                        <option value="skipped">Skipped</option>
                      </select>
                    </td>
                    <td>{a.completed_at ? new Date(a.completed_at).toLocaleDateString() : '—'}</td>
                    {isDesk ? null : (
                      <td>
                        <select
                          className="nx-select"
                          style={{ minWidth: 140 }}
                          value={a.owner_signal || ''}
                          disabled={busy}
                          onChange={(e) => {
                            const v = e.target.value
                            if (!v) {
                              patchAssignment({ assignmentId: a.id, clearOwnerSignal: true })
                            } else {
                              patchAssignment({
                                assignmentId: a.id,
                                ownerSignal: v as WorkSignal,
                              })
                            }
                          }}
                        >
                          <option value="">Auto</option>
                          <option value="on_track">On track</option>
                          <option value="needs_attention">Needs attention</option>
                          <option value="at_risk">At risk</option>
                        </select>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="nx-panel nx-animate-in" style={{ marginTop: '1rem' }}>
        <h2 className="nx-panel-title">Sessions and payment</h2>
        {care.status !== 'ready' ? (
          <p className="nx-panel-muted">{care.status === 'error' ? care.message : 'Loading sessions…'}</p>
        ) : care.data.bookings.length === 0 ? (
          <p className="nx-panel-muted" style={{ marginBottom: 0 }}>
            No sessions booked yet.
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {care.data.bookings.map((booking) => (
              <li key={booking.id}>
                {booking.offering_title}
                {booking.starts_at ? ` · ${new Date(booking.starts_at).toLocaleString()}` : ''}
                {` · ${PAYMENT_STATE_LABELS[booking.payment_state]}`}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="nx-panel" style={{ marginTop: '1rem' }}>
        <h2 className="nx-panel-title">Session notes</h2>
        <p className="nx-panel-muted">
          {role === 'staff'
            ? 'Desk notes stay on this record. Private notes are kept by the owner.'
            : 'Private notes stay with you. Staff at the desk do not see them.'}
        </p>
        {care.status === 'ready' && care.data.notes.length === 0 ? (
          <p className="nx-panel-muted">No session notes yet.</p>
        ) : null}
        {care.status === 'ready'
          ? care.data.notes.map((item) => (
              <p key={item.id} style={{ marginBottom: '0.65rem' }}>
                <strong>{item.private ? 'Private' : 'Desk'}</strong>
                {' · '}
                {new Date(item.created_at).toLocaleString()}
                <br />
                {item.body}
              </p>
            ))
          : null}
        <label className="nx-label" htmlFor="session-note">
          Add a note
        </label>
        <textarea
          id="session-note"
          className="nx-textarea"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {role === 'owner' ? (
          <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', margin: '0.6rem 0' }}>
            <input type="checkbox" checked={privateNote} onChange={(e) => setPrivateNote(e.target.checked)} />
            Keep this note private
          </label>
        ) : null}
        <button
          type="button"
          className="nx-btn nx-btn-primary"
          disabled={!note.trim()}
          onClick={async () => {
            setCareMsg(null)
            try {
              const accessToken = (await getAccessToken())!
              await addSessionNote({
                data: {
                  accessToken,
                  clientId,
                  body: note,
                  private: role === 'owner' && privateNote,
                },
              })
              setNote('')
              setPrivateNote(false)
              await care.reload()
            } catch (error) {
              setCareMsg(error instanceof Error ? error.message : 'Could not save the note.')
            }
          }}
        >
          Save note
        </button>
      </div>

      <div className="nx-panel" style={{ marginTop: '1rem' }}>
        <h2 className="nx-panel-title">Client page and intake</h2>
        <p className="nx-panel-muted">
          The client page shows upcoming sessions, payment still due, receipts, and any open form.
        </p>
        {careMsg ? <p className="nx-panel-muted">{careMsg}</p> : null}
        {care.status === 'ready' && care.data.homeUrl ? (
          <p>
            <a href={care.data.homeUrl}>{care.data.homeUrl}</a>
          </p>
        ) : null}
        <div className="nx-page-actions">
          <button
            type="button"
            className="nx-btn nx-btn-ghost"
            onClick={async () => {
              setCareMsg(null)
              try {
                const accessToken = (await getAccessToken())!
                const result = await ensureClientHome({ data: { accessToken, clientId } })
                setCareMsg(result.url)
                await care.reload()
              } catch (error) {
                setCareMsg(error instanceof Error ? error.message : 'Could not open the client page.')
              }
            }}
          >
            Get client page link
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            onClick={async () => {
              setCareMsg(null)
              try {
                const accessToken = (await getAccessToken())!
                const result = await sendIntakeForm({ data: { accessToken, clientId } })
                setCareMsg(result.message + (result.mailed ? '' : ` ${result.url}`))
                await care.reload()
              } catch (error) {
                setCareMsg(error instanceof Error ? error.message : 'Could not send the form.')
              }
            }}
          >
            Send intake form
          </button>
        </div>
        {care.status === 'ready'
          ? care.data.intake.map((form) => (
              <div key={form.token} style={{ marginTop: '0.75rem' }}>
                <strong>{form.submitted_at ? 'Intake received' : 'Intake waiting'}</strong>
                {form.answers
                  ? form.questions.map((question) => (
                      <p key={question.id} className="nx-panel-muted" style={{ margin: '0.35rem 0 0' }}>
                        {question.prompt} {form.answers?.[question.id] || '—'}
                      </p>
                    ))
                  : null}
              </div>
            ))
          : null}
      </div>
    </AppShell>
  )
}
