import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { CODE_LENGTH, DESK_HOME } from '~/lib/desk'
import { getDeviceToken, markActivity } from '~/lib/device'
import { ensureSupabaseBrowser, signOutHere } from '~/lib/session'
import { unlockDesk } from '~/server/staff'

export const Route = createFileRoute('/lock')({
  component: LockPage,
})

const EMPTY = Array.from({ length: CODE_LENGTH }, () => '')

function LockPage() {
  const [state, setState] = useState<'starting' | 'ready' | 'checking' | 'unpaired'>('starting')
  const [digits, setDigits] = useState<string[]>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [shake, setShake] = useState(0)
  const boxes = useRef<(HTMLInputElement | null)[]>([])

  useEffect(() => {
    if (!getDeviceToken()) {
      setState('unpaired')
      return
    }
    // Showing the lock screen means nobody is signed in here.
    void ensureSupabaseBrowser()
      .then(signOutHere)
      .then(() => setState('ready'))
      .catch(() => setError('Could not reach the server. Check the connection and reload.'))
  }, [])

  useEffect(() => {
    if (state === 'ready') boxes.current[0]?.focus()
  }, [state, shake])

  async function submit(code: string) {
    setState('checking')
    setError(null)
    try {
      const result = await unlockDesk({ data: { deviceToken: getDeviceToken()!, code } })
      if (!result.ok) throw new Error(result.message)
      const sb = await ensureSupabaseBrowser()
      if (!sb) throw new Error('Supabase is not configured.')
      const { error: otpError } = await sb.auth.verifyOtp({
        token_hash: result.tokenHash,
        type: 'magiclink',
      })
      if (otpError) throw otpError
      markActivity()
      window.location.replace(DESK_HOME)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not unlock')
      setDigits(EMPTY)
      setShake((n) => n + 1)
      setState('ready')
    }
  }

  /** Handles typing, autofill and paste: spreads however many digits arrive. */
  function enter(index: number, raw: string) {
    const incoming = raw.replace(/\D/g, '')
    const next = [...digits]
    if (!incoming) {
      next[index] = ''
      setDigits(next)
      return
    }
    const start = incoming.length >= CODE_LENGTH ? 0 : index
    for (let i = 0; i < incoming.length && start + i < CODE_LENGTH; i += 1) {
      next[start + i] = incoming[i]!
    }
    setDigits(next)
    boxes.current[Math.min(start + incoming.length, CODE_LENGTH - 1)]?.focus()
    if (next.every(Boolean)) void submit(next.join(''))
  }

  return (
    <main className="nx-pin-screen">
      <section className="nx-pin-card nx-animate-in">
        <div className="nx-pin-icon" aria-hidden>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
            <rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.8" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </div>
        <h1 className="font-display">Front Desk locked</h1>

        {state === 'unpaired' ? (
          <p>
            This browser is not set up as a shared front desk. Sign in and choose “Use this device
            as a shared front desk”.
          </p>
        ) : (
          <>
            <p>Enter your {CODE_LENGTH}-digit unlock code. Ask your admin for one.</p>
            <div key={shake} className={error ? 'nx-pin-boxes nx-pin-shake' : 'nx-pin-boxes'}>
              {digits.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => {
                    boxes.current[index] = el
                  }}
                  className="nx-pin-box"
                  aria-label={`Digit ${index + 1}`}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  value={digit}
                  disabled={state !== 'ready'}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => {
                    const value = e.target.value
                    enter(index, value.length === 2 && digit ? value.replace(digit, '') : value)
                  }}
                  onPaste={(e) => {
                    e.preventDefault()
                    enter(index, e.clipboardData.getData('text'))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Backspace' && !digit && index > 0) {
                      e.preventDefault()
                      boxes.current[index - 1]?.focus()
                      enter(index - 1, '')
                    }
                  }}
                />
              ))}
            </div>
            <div className="nx-pin-status" role="status">
              {state === 'checking' ? 'Unlocking…' : error}
            </div>
          </>
        )}

        <Link to="/login" className="nx-pin-alt">
          Sign in with email and password
        </Link>
      </section>
    </main>
  )
}
