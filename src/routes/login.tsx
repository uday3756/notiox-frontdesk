import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { DESK_HOME } from '~/lib/desk'
import { useEffect, useState } from 'react'
import {
  configureSupabaseBrowser,
  getSupabaseBrowser,
  isSupabaseBrowserReady,
} from '~/lib/supabase.browser'
import { lockDesk } from '~/components/DeskProvider'
import { getDeviceToken, markActivity, setDeviceToken, setStoredMode } from '~/lib/device'
import { hasSupabase } from '~/lib/env'
import { signOutHere } from '~/lib/session'
import { welcomeNewOwner } from '~/server/account'
import { getBootstrap } from '~/server/data'
import { pairSharedDevice } from '~/server/staff'
import { getPublicConfig } from '~/server/public-config'

export const Route = createFileRoute('/login')({
  component: LoginPage,
})

function LoginPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [supabaseReady, setSupabaseReady] = useState(() => hasSupabase() || isSupabaseBrowserReady())
  const [checking, setChecking] = useState(!hasSupabase())
  const [paired, setPaired] = useState(false)
  const [shareDevice, setShareDevice] = useState(false)

  useEffect(() => {
    setPaired(Boolean(getDeviceToken()))
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const cfg = await getPublicConfig()
        if (cancelled) return
        if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
          configureSupabaseBrowser(cfg.supabaseUrl, cfg.supabaseAnonKey)
          setSupabaseReady(true)
        } else {
          setSupabaseReady(hasSupabase() || isSupabaseBrowserReady())
        }
      } catch {
        if (!cancelled) setSupabaseReady(hasSupabase() || isSupabaseBrowserReady())
      } finally {
        if (!cancelled) setChecking(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  async function onEmailAuth(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setMessage(null)

    const supabase = getSupabaseBrowser()
    if (!supabase) {
      setMessage('Supabase is not configured.')
      setBusy(false)
      return
    }

    try {
      const { data: signIn, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      const accessToken = signIn.session.access_token
      // Refuses a login with no practice (or a turned-off staff account) before any page loads.
      const boot = await getBootstrap({ data: { accessToken } }).catch(async (e: unknown) => {
        await signOutHere()
        throw e
      })
      // Sends the welcome email the first time only. Signing in never waits for it.
      if (boot.role !== 'staff') void welcomeNewOwner({ data: { accessToken } }).catch(() => undefined)
      if (shareDevice) {
        const { deviceToken } = await pairSharedDevice({ data: { accessToken } })
        setDeviceToken(deviceToken)
      }
      markActivity()
      if (boot.role === 'staff') {
        await navigate({ to: DESK_HOME })
      } else if (shareDevice) {
        // The admin only set the device up; leave it locked for staff.
        await lockDesk()
      } else {
        setStoredMode('admin')
        await navigate({ to: '/dashboard' })
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Sign in failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="nx-login-screen">
      <section className="nx-login-hero nx-animate-in">
        <div
          style={{
            fontSize: '0.8rem',
            fontWeight: 650,
            letterSpacing: '0.08em',
            textTransform: 'uppercase',
            color: '#99f6e4',
          }}
        >
          Dashboard and Front Desk
        </div>
        <h1 className="font-display">NotioX Front Desk</h1>
        <p>
          Admins run the practice. Front desk staff book offerings, look up clients and follow
          assignments.
        </p>
      </section>

      <section className="nx-login-panel">
        <div className="nx-panel nx-login-card nx-animate-in-delay">
          <h2 className="font-display" style={{ margin: '0 0 0.35rem', fontSize: '1.35rem' }}>
            Sign in
          </h2>
          <p style={{ margin: '0 0 1.1rem', color: 'var(--nx-muted)', fontSize: '0.92rem' }}>
            Admins use the login issued by back office. Staff use the login their admin created.
          </p>

          {!checking && !supabaseReady && (
            <div className="nx-callout" style={{ marginBottom: '1rem' }}>
              Supabase is not linked yet. Add <code>SUPABASE_URL</code> and{' '}
              <code>SUPABASE_ANON_KEY</code> (and matching <code>VITE_*</code>) in Vercel Environment
              Variables, then Redeploy.
            </div>
          )}

          <form onSubmit={onEmailAuth} className="nx-form-grid">
            <div>
              <label className="nx-label" htmlFor="email">
                Email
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
            <div>
              <label className="nx-label" htmlFor="password">
                Password
              </label>
              <input
                id="password"
                className="nx-input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
              />
            </div>
            {paired ? (
              <p className="nx-panel-muted" style={{ margin: 0 }}>
                This is a shared front desk: staff sessions lock when left idle.{' '}
                <Link to="/lock">Unlock with a code</Link>
              </p>
            ) : (
              <label className="nx-check">
                <input
                  type="checkbox"
                  checked={shareDevice}
                  onChange={(e) => setShareDevice(e.target.checked)}
                />
                <span>Use this device as a shared front desk</span>
              </label>
            )}
            <button
              className="nx-btn nx-btn-primary"
              type="submit"
              disabled={busy || checking || !supabaseReady}
            >
              {checking ? 'Connecting…' : 'Sign in'}
            </button>
            <Link to="/auth/forgot">Forgot password?</Link>
          </form>

          {message && (
            <p style={{ marginTop: '0.85rem', color: 'var(--nx-slate)', fontSize: '0.9rem' }}>
              {message}
            </p>
          )}
        </div>
      </section>
    </div>
  )
}
