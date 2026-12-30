import { vi } from 'vitest'
import { startPretendMailServer } from './pretend-mail-server'
import { startPretendSupabase } from './pretend-supabase'

export const MAILBOX = 'notiohelp@notiolive.com'
export const SITE = 'https://desk.example.com'
const PASS = 'pretend-pass'

/** The Front Desk on this computer: pretend database, pretend mail server, no internet. */
export async function startFrontDesk() {
  const supa = await startPretendSupabase([
    'tests/helpers/base-schema.sql',
    'tests/helpers/back-office-tables.sql',
    'supabase/migrations/20261230120000_mail_campaigns.sql',
    'supabase/migrations/20261231090000_ai_settings.sql',
  ])
  const post = await startPretendMailServer({ user: MAILBOX, pass: PASS })
  const settings: Record<string, string> = {
    SUPABASE_URL: supa.url,
    VITE_SUPABASE_URL: supa.url,
    SUPABASE_ANON_KEY: supa.anonKey,
    VITE_SUPABASE_ANON_KEY: supa.anonKey,
    SUPABASE_SERVICE_ROLE_KEY: supa.serviceKey,
    APP_URL: SITE,
    VITE_APP_URL: '',
    VERCEL_PROJECT_PRODUCTION_URL: '',
    VERCEL_URL: '',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(post.port),
    SMTP_USER: MAILBOX,
    SMTP_PASS: PASS,
    MAIL_FROM_ACCOUNTS: '',
    MAIL_FROM_UPDATES: '',
    MAIL_CAMPAIGN_DAILY_CAP: '',
    DEEPSEEK_API_KEY: '',
  }
  const sql = async (text: string, values: unknown[] = []) => (await supa.db.query<any>(text, values)).rows

  return {
    supa,
    post,
    sql,
    useSettings: () => {
      for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
    },
    /** Start every test with nobody in the database and nothing sent. */
    reset: async () => {
      await supa.db.exec(`truncate auth.users, public.profiles, public.doctors, public.patient_doctor_links,
        public.mail_opt_outs, public.mail_campaign_people, public.mail_turns, public.fd_email_campaigns,
        public.ai_jobs, public.ai_connections cascade`)
      supa.authChanges.length = 0
      post.caught.length = 0
      post.answer(() => undefined)
    },
    /** An owner with a practice, signed in. */
    addOwner: async (owner: { email?: string; name?: string; features?: Record<string, boolean>; active?: boolean; notes?: string } = {}) => {
      const email = owner.email ?? `owner-${crypto.randomUUID().slice(0, 8)}@example.com`
      const userId = await supa.addUser({ email, password: 'first-password' })
      const [doctor] = await sql(
        `insert into public.doctors (user_id, email, full_name, clinic_organization, frontdesk_features, active, notes)
         values ($1, $2, $3, $3, $4::jsonb, $5, $6) returning id`,
        [userId, email, owner.name ?? 'Calm Clinic', JSON.stringify(owner.features ?? { email: true, clients: true }), owner.active ?? true, owner.notes ?? null],
      )
      return { email, userId, doctorId: doctor.id as string, accessToken: await supa.tokenFor(userId) }
    },
    addClient: async (doctorId: string, client: { email: string; name?: string | null; revoked?: boolean }) => {
      const id = await supa.addUser({ email: client.email })
      await sql('insert into public.profiles (id, display_name) values ($1, $2)', [id, client.name ?? null])
      await sql('insert into public.patient_doctor_links (patient_id, doctor_id, revoked_at) values ($1, $2, $3)', [
        id, doctorId, client.revoked ? new Date().toISOString() : null,
      ])
      return id
    },
    stop: async () => {
      await post.stop()
      await supa.stop()
    },
  }
}
