import { useCallback, useEffect, useState } from 'react'
import { lockDesk } from '~/components/DeskProvider'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import { CODE_TTL_MINUTES, MAX_IDLE_MINUTES, STAFF_PASSWORD_MIN } from '~/lib/desk'
import { clearDeviceToken, getDeviceToken, setDeviceToken } from '~/lib/device'
import { getAccessToken } from '~/lib/session'
import {
  createStaff,
  emailStaffLogin,
  generateUnlockCode,
  getStaffSettings,
  pairSharedDevice,
  saveDeskSettings,
  setStaffActive,
} from '~/server/staff'

type StaffData = Awaited<ReturnType<typeof getStaffSettings>>
type Issued = { staffId: string; code: string; expiresAt: string; copied: boolean }

const EMPTY_FORM = { name: '', email: '', password: '' }

async function token() {
  const accessToken = await getAccessToken()
  if (!accessToken) throw new Error('Sign in required')
  return accessToken
}

export function StaffPanel() {
  const [data, setData] = useState<StaffData | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [minutes, setMinutes] = useState('1')
  const [issued, setIssued] = useState<Issued | null>(null)
  const [paired, setPaired] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const features = useFrontdeskFeatures()

  const load = useCallback(async () => {
    const next = await getStaffSettings({ data: { accessToken: await token() } })
    setData(next)
    setMinutes(String(next.idleMinutes))
  }, [])

  useEffect(() => {
    setPaired(Boolean(getDeviceToken()))
    load().catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not load staff' }))
  }, [load])

  async function run(action: () => Promise<string | null>) {
    setBusy(true)
    setMsg(null)
    try {
      const text = await action()
      if (text) setMsg({ ok: true, text })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong' })
    } finally {
      setBusy(false)
    }
  }

  function onAdd(e: React.FormEvent) {
    e.preventDefault()
    void run(async () => {
      const { staff } = await createStaff({ data: { accessToken: await token(), ...form } })
      setForm(EMPTY_FORM)
      await load()
      return `${staff.name} can now sign in to Front Desk with ${staff.email}. Press Email login to send it to them.`
    })
  }

  function onEmailLogin(staff: { id: string; name: string; email: string }) {
    const ok = confirm(`Email ${staff.email} a sign-in link and a new password? ${staff.name}'s old password will stop working.`)
    if (!ok) return
    void run(async () => {
      const result = await emailStaffLogin({ data: { accessToken: await token(), staffId: staff.id } })
      if (!result.ok) throw new Error(result.error)
      return `Login sent to ${result.sentTo}. Ask ${staff.name} to check spam too.`
    })
  }

  function onGenerate(staffId: string) {
    void run(async () => {
      const result = await generateUnlockCode({ data: { accessToken: await token(), staffId } })
      setIssued({ staffId, code: result.code, expiresAt: result.expiresAt, copied: false })
      await load()
      return null
    })
  }

  return (
    <section className="nx-panel nx-animate-in" style={{ maxWidth: 720, marginBottom: '1rem' }} id="staff">
      <h2 className="nx-panel-title">Front desk staff</h2>
      <p className="nx-panel-muted">
        Staff sign in to Front Desk only: bookings, clients and assignments. They cannot open Dashboard.
        Email login sends them the sign-in page and a new password.
      </p>

      {msg ? (
        <p className={msg.ok ? 'nx-callout' : 'nx-field-error'} role={msg.ok ? 'status' : 'alert'}>
          {msg.text}
        </p>
      ) : null}

      {data && data.staff.length > 0 ? (
        <ul className="nx-staff-list">
          {data.staff.map((s) => (
            <li key={s.id} className="nx-staff-row">
              <div>
                <strong>{s.name}</strong> <span className="nx-badge nx-badge-active">Staff</span>
                {s.active ? null : <span className="nx-badge nx-badge-inactive">Turned off</span>}
                <div className="nx-cell-sub">{s.email}</div>
              </div>
              <div className="nx-staff-actions">
                {s.active ? (
                  <>
                    <button type="button" className="nx-btn nx-btn-primary" disabled={busy} onClick={() => onEmailLogin(s)}>
                      Email login
                    </button>
                    <button type="button" className="nx-btn nx-btn-ghost" disabled={busy} onClick={() => onGenerate(s.id)}>
                      Generate code
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="nx-btn nx-btn-ghost"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await setStaffActive({
                        data: { accessToken: await token(), staffId: s.id, active: !s.active },
                      })
                      setIssued(null)
                      await load()
                      return s.active ? `${s.name} can no longer use Front Desk.` : `${s.name} is back on.`
                    })
                  }
                >
                  {s.active ? 'Turn off' : 'Turn on'}
                </button>
              </div>
              {issued?.staffId === s.id ? (
                <div className="nx-code-reveal" role="status">
                  <code aria-label="Unlock code">{issued.code}</code>
                  <button
                    type="button"
                    className="nx-btn nx-btn-ghost"
                    onClick={() =>
                      void run(async () => {
                        await navigator.clipboard.writeText(issued.code)
                        setIssued({ ...issued, copied: true })
                        return null
                      })
                    }
                  >
                    {issued.copied ? 'Copied' : 'Copy code'}
                  </button>
                  <span className="nx-cell-sub">
                    Works once, until{' '}
                    {new Date(issued.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
                    Shown only now.
                  </span>
                </div>
              ) : s.codeExpiresAt ? (
                <div className="nx-cell-sub nx-code-pending">An unused code is active.</div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <form className="nx-staff-form" onSubmit={onAdd}>
        <label>
          <span className="nx-label">Staff name</span>
          <input
            className="nx-input"
            required
            maxLength={80}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          <span className="nx-label">Role</span>
          <input className="nx-input" readOnly value="Staff" />
        </label>
        <label>
          <span className="nx-label">Staff email</span>
          <input
            className="nx-input"
            type="email"
            required
            autoComplete="off"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          <span className="nx-label">Staff password</span>
          <input
            className="nx-input"
            type="password"
            required
            minLength={STAFF_PASSWORD_MIN}
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <button type="submit" className="nx-btn nx-btn-primary" disabled={busy}>
          Add staff
        </button>
      </form>

      <h3 className="nx-panel-title" style={{ marginTop: '1.25rem' }}>
        Shared front desk
      </h3>
      <p className="nx-panel-muted">
        On a shared device, staff unlock with a {CODE_TTL_MINUTES}-minute one-time code. When the desk
        is left idle a countdown starts, then it locks.
      </p>
      <form
        className="nx-staff-inline"
        onSubmit={(e) => {
          e.preventDefault()
          void run(async () => {
            await saveDeskSettings({
              data: { accessToken: await token(), idleMinutes: Number(minutes) },
            })
            await features.reload()
            return 'Lock timer saved.'
          })
        }}
      >
        <label>
          <span className="nx-label">Lock after (minutes idle)</span>
          <input
            className="nx-input"
            type="number"
            min={1}
            max={MAX_IDLE_MINUTES}
            step={1}
            required
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </label>
        <button type="submit" className="nx-btn nx-btn-ghost" disabled={busy}>
          Save timer
        </button>
      </form>
      <div className="nx-page-actions" style={{ marginTop: '0.75rem' }}>
        {paired ? (
          <>
            <button type="button" className="nx-btn nx-btn-primary" onClick={() => void lockDesk()}>
              Lock this device now
            </button>
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              onClick={() => {
                clearDeviceToken()
                setPaired(false)
                setMsg({ ok: true, text: 'This device is no longer a shared front desk.' })
              }}
            >
              Stop using as shared device
            </button>
          </>
        ) : (
          <button
            type="button"
            className="nx-btn nx-btn-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const { deviceToken } = await pairSharedDevice({
                  data: { accessToken: await token() },
                })
                setDeviceToken(deviceToken)
                await lockDesk()
                return null
              })
            }
          >
            Set up this device as front desk
          </button>
        )}
      </div>
      {paired ? null : (
        <p className="nx-cell-sub">This signs you out here and shows the PIN screen.</p>
      )}
    </section>
  )
}
