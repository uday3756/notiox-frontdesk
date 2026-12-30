import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { PASSWORD_MIN_LENGTH, passwordProblem } from '~/lib/password-policy'
import { requestPasswordCode, resetPassword } from '~/server/account'

export const Route = createFileRoute('/auth/forgot')({
  head: () => ({ meta: [{ title: 'Forgot password · Front Desk' }] }),
  component: ForgotPasswordPage,
})

function ForgotPasswordPage() {
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [wait, setWait] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (wait <= 0) return
    const timer = setTimeout(() => setWait(wait - 1), 1000)
    return () => clearTimeout(timer)
  }, [wait])

  async function sendCode() {
    setBusy(true)
    setMessage(null)
    try {
      const answer = await requestPasswordCode({ data: { email } })
      if (!answer.ok) {
        setMessage(answer.error)
        return
      }
      setWait(answer.waitSeconds)
      setStep('code')
      setMessage(`If ${email.trim()} has a Front Desk login, a 6-digit code is on its way. Check spam too.`)
    } catch {
      setMessage('The code could not be requested. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function savePassword() {
    const problem = password === again ? passwordProblem(password, email) : 'The two passwords are not the same.'
    if (problem) {
      setMessage(problem)
      return
    }
    setBusy(true)
    setMessage(null)
    try {
      const answer = await resetPassword({ data: { email, code, password } })
      if (answer.ok) setStep('done')
      else setMessage(answer.error)
    } catch {
      setMessage('The password could not be saved. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main style={{ maxWidth: 440, margin: '3rem auto', padding: '0 1rem' }}>
      <div className="nx-panel nx-form-grid">
        <h1 className="nx-panel-title" style={{ margin: 0 }}>
          {step === 'done' ? 'Password changed' : 'Forgot password'}
        </h1>

        {step === 'email' && (
          <form
            className="nx-form-grid"
            onSubmit={(e) => {
              e.preventDefault()
              void sendCode()
            }}
          >
            <div>
              <label className="nx-label" htmlFor="email">
                The email you sign in with
              </label>
              <input
                id="email"
                className="nx-input"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Email me a code'}
            </button>
          </form>
        )}

        {step === 'code' && (
          <form
            className="nx-form-grid"
            onSubmit={(e) => {
              e.preventDefault()
              void savePassword()
            }}
          >
            {/* Lets a password manager save the new password under the right login. */}
            <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
            <div>
              <label className="nx-label" htmlFor="code">
                6-digit code
              </label>
              <input
                id="code"
                className="nx-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="nx-label" htmlFor="new-password">
                New password (at least {PASSWORD_MIN_LENGTH} characters)
              </label>
              <input
                id="new-password"
                className="nx-input"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="nx-label" htmlFor="new-password-again">
                New password again
              </label>
              <input
                id="new-password-again"
                className="nx-input"
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(e) => setAgain(e.target.value)}
                required
              />
            </div>
            <button className="nx-btn nx-btn-primary" type="submit" disabled={busy}>
              {busy ? 'Working…' : 'Save new password'}
            </button>
            <button
              className="nx-btn nx-btn-ghost"
              type="button"
              disabled={busy || wait > 0}
              onClick={() => void sendCode()}
            >
              {wait > 0 ? `Send another code in ${wait} s` : 'Send another code'}
            </button>
          </form>
        )}

        {step === 'done' && (
          <p style={{ margin: 0 }}>Every device was signed out. Sign in with your new password.</p>
        )}

        {message && (
          <p role="status" style={{ margin: 0, color: 'var(--nx-slate)', fontSize: '0.9rem' }}>
            {message}
          </p>
        )}
        <Link to="/login">Back to sign in</Link>
      </div>
    </main>
  )
}
