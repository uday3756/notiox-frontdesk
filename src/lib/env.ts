/**
 * Central env access. Missing keys stay undefined — never invent secrets.
 */

function read(key: string): string | undefined {
  const fromProcess =
    typeof process !== 'undefined' ? process.env?.[key] : undefined
  const fromImport =
    typeof import.meta !== 'undefined'
      ? (import.meta.env as Record<string, string | undefined>)?.[key]
      : undefined
  const value = fromProcess ?? fromImport
  if (!value || value.startsWith('your-') || value.includes('YOUR_') || value.includes('xxxxxxxx')) {
    return value && !value.includes('YOUR_') && !value.startsWith('your-') && !value.includes('xxxxxxxx')
      ? value
      : undefined
  }
  return value
}

/** Soft read — returns placeholder-looking values for UI copy, not for API calls */
export function envSoft(key: string, fallback = ''): string {
  const fromProcess =
    typeof process !== 'undefined' ? process.env?.[key] : undefined
  const fromImport =
    typeof import.meta !== 'undefined'
      ? (import.meta.env as Record<string, string | undefined>)?.[key]
      : undefined
  return fromProcess || fromImport || fallback
}

function vercelPublicUrl(): string | undefined {
  const prod =
    typeof process !== 'undefined' ? process.env?.VERCEL_PROJECT_PRODUCTION_URL : undefined
  if (prod) return `https://${prod.replace(/^https?:\/\//, '').replace(/\/$/, '')}`
  const preview = typeof process !== 'undefined' ? process.env?.VERCEL_URL : undefined
  if (preview) return `https://${preview.replace(/^https?:\/\//, '').replace(/\/$/, '')}`
  return undefined
}

function isLocalHostUrl(url: string) {
  return /localhost|127\.0\.0\.1/i.test(url)
}

export const env = {
  appUrl: () => {
    const explicit = (envSoft('VITE_APP_URL') || envSoft('APP_URL') || '').replace(/\/$/, '')
    const vercel = vercelPublicUrl()
    if (explicit && !(vercel && isLocalHostUrl(explicit))) return explicit
    if (vercel) return vercel
    return explicit || 'http://localhost:3000'
  },
  appHost: () => envSoft('APP_HOST') || 'localhost:3000',
  allowedHosts: () =>
    (envSoft('ALLOWED_HOSTS') ||
      'localhost:3000,127.0.0.1:3000,notiox-frontdesk.vercel.app')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
  notioxClientUrl: () =>
    envSoft('VITE_NOTIOX_CLIENT_URL') ||
    envSoft('NOTIOX_CLIENT_URL') ||
    'https://www.notiolive.com',
  supabaseUrl: () => read('VITE_SUPABASE_URL') || read('SUPABASE_URL'),
  supabaseAnonKey: () => read('VITE_SUPABASE_ANON_KEY') || read('SUPABASE_ANON_KEY'),
  supabaseServiceKey: () => read('SUPABASE_SERVICE_ROLE_KEY'),
  supabaseAuthRedirect: () =>
    envSoft('SUPABASE_AUTH_REDIRECT_URL') || `${envSoft('APP_URL', 'http://localhost:3000')}/auth/callback`,
  /** The NotioX mailbox every email is sent through (unless an owner saved their own). */
  smtpHost: () => read('SMTP_HOST') || 'smtp.hostinger.com',
  smtpPort: () => Number(envSoft('SMTP_PORT')) || 465,
  smtpUser: () => read('SMTP_USER'),
  smtpPass: () => read('SMTP_PASS'),
  smtpTestTo: () => read('SMTP_TEST_TO'),
  /** The sender people see. Empty means the mailbox itself. */
  mailFrom: (kind: 'accounts' | 'updates') =>
    envSoft(kind === 'accounts' ? 'MAIL_FROM_ACCOUNTS' : 'MAIL_FROM_UPDATES'),
  /** OpenAI-compatible (Groq free tier: https://api.groq.com/openai/v1/chat/completions) */
  aiApiKey: () => read('AI_API_KEY') || read('GROQ_API_KEY') || read('OPENAI_API_KEY'),
  /** Accepts either a base URL (…/openai/v1) or the full chat-completions endpoint. */
  aiChatUrl: () => {
    const url = envSoft('AI_API_URL', 'https://api.groq.com/openai/v1/chat/completions').replace(/\/+$/, '')
    return /\/chat\/completions$/.test(url) ? url : `${url}/chat/completions`
  },
  aiModel: () => envSoft('AI_MODEL', 'openai/gpt-oss-20b'),
  stripeSecret: () => read('STRIPE_SECRET_KEY'),
  stripePublishable: () =>
    read('VITE_STRIPE_PUBLISHABLE_KEY') || read('STRIPE_PUBLISHABLE_KEY'),
  stripeWebhookSecret: () => read('STRIPE_WEBHOOK_SECRET'),
  /**
   * Google Calendar OAuth client.
   * `GOOGLE_CALENDAR_*` is the main notiolive.com app's naming — accepted so
   * credentials can be copied across projects unchanged.
   */
  googleClientId: () =>
    read('GOOGLE_CLIENT_ID') ||
    read('GOOGLE_CALENDAR_CLIENT_ID') ||
    read('VITE_GOOGLE_CLIENT_ID'),
  googleClientSecret: () =>
    read('GOOGLE_CLIENT_SECRET') || read('GOOGLE_CALENDAR_CLIENT_SECRET'),
  /** Back Office origin for feature-request API (no invented secrets). */
  backOfficeUrl: () =>
    (envSoft('VITE_BACK_OFFICE_URL') || envSoft('BACK_OFFICE_URL') || 'https://admin.notiolive.com').replace(
      /\/$/,
      '',
    ),
  /**
   * Optional Google Form / contact URL. Only used when already configured —
   * never invent a form URL. Soft-read so placeholders stay unused.
   */
  contactAdminFormUrl: () =>
    read('CONTACT_ADMIN_FORM_URL') ||
    read('VITE_CONTACT_ADMIN_FORM_URL') ||
    undefined,
  /** Storefront host (Notio Teams). Public site + sandbox preview + publish API. */
  notioTeamsUrl: () =>
    (
      envSoft('NOTIO_TEAMS_URL') || 'https://notio-teams.vercel.app'
    ).replace(/\/+$/, ''),
  /** Server only. What the storefront host asks for before it saves or publishes a website. */
  notioTeamsKey: () => read('NOTIO_TEAMS_KEY')?.trim() || undefined,
}

/** Keys required for authenticated owner data (anon + URL). Service role is optional server-only. */
export function missingKeys(): string[] {
  const required = [
    ['VITE_SUPABASE_URL / SUPABASE_URL', env.supabaseUrl()],
    ['VITE_SUPABASE_ANON_KEY / SUPABASE_ANON_KEY', env.supabaseAnonKey()],
  ] as const

  return required.filter(([, v]) => !v).map(([k]) => k)
}

/** Server-only ops (password reset, auth admin, optional client emails). */
export function missingServerKeys(): string[] {
  if (env.supabaseServiceKey()) return []
  return ['SUPABASE_SERVICE_ROLE_KEY (server-only — optional for dashboard; needed for password admin)']
}

export function hasSupabase(): boolean {
  return Boolean(env.supabaseUrl() && env.supabaseAnonKey())
}
