# NotioX Front Desk

Owner console for coaches, ADHD trainers, mental health doctors, UGC creators, and others.

**This is not the NotioX client/student app.** Clients remain on [notiolive.com](https://www.notiolive.com) and enter promo/referral codes there. Front Desk owners generate those codes.

## Stack

- TanStack Start + React 19
- Tailwind CSS v4
- Supabase (Auth + Postgres + RLS)
- Email: Nodemailer SMTP (own mailbox) + AI HTML studio (optional Groq/OpenAI-compatible key)
- Stripe (revenue — placeholder until keys exist)

## Local pipeline

1. **localhost** (this step) → smoke test
2. GitHub → [uday3756/notiox-frontdesk](https://github.com/uday3756/notiox-frontdesk) (push requires `GH_TOKEN` on Cloud Agent)
3. Vercel **PREPROD** — import repo; see `docs/vercel-new-project.md` in the agent store
4. Vercel **PROD** (after user sign-off only)

Do not deploy prod from this scaffold session.

## Setup

```bash
cp .env.example .env
# fill real secrets when available — never commit .env
npm install
npm run dev
```

App defaults to **http://localhost:3000**.

Without Supabase keys the UI cannot load owner data. Email is sent by NotioX through its own mailbox when `SMTP_PASS` is set, and not at all without it. Stripe stays placeholder without keys.

## Email

- **Sender** — every email leaves through `sendMail` in `src/server/smtp.ts` as NotioX, signed in as `notiohelp@notiolive.com` (`SMTP_*`, server-only). `MAIL_FROM_ACCOUNTS` is the sender of codes and welcome emails, `MAIL_FROM_UPDATES` of campaigns.
- **Mailbox** (`/settings`) — an owner can send from their own mailbox instead (Gmail app password).
- **Email** (`/email`) — generate HTML with AI, edit it, then test and send. Sending runs in small batches and can be carried on later. `MAIL_CAMPAIGN_DAILY_CAP` limits campaign emails in 24 hours, for all owners and the back office together. `/email/studio` redirects here. AI: `DEEPSEEK_API_KEY`, or choose keys and models in the back office. `AI_API_KEY` (Groq) is tried after them.
- **Opt-out** (`/unsubscribe`) — the link in every campaign email. People who used it are skipped.
- **Forgot password** (`/auth/forgot`) — a 6-digit code, for owners and working staff only.
- These need `supabase/migrations/20261230120000_mail_campaigns.sql`. The same file is in the back office repository: run it once.
- **Tests** — `npm test`. They use a pretend mail server and database, so nothing is sent.

## Migrations

Apply `supabase/migrations/20251101000000_init_frontdesk.sql` in your Supabase project (SQL editor or CLI with **database password**, not the service-role JWT).

Tables: `owners`, `owner_codes`, `owner_clients`, `owner_tasks`, `owner_task_assignments`, `owner_email_campaigns` — all RLS owner-scoped.

> Note: Front Desk email table is `owner_email_campaigns` so it does not collide with an existing NotioX `email_campaigns` table on a shared project.

```bash
# optional local apply when you have the DB password:
SUPABASE_DB_PASSWORD='...' node scripts/apply-migration.mjs
```


## Auth

- Email/password via Supabase Auth only (for now)
- Google OAuth is deferred — do not enable until explicitly requested
- `/auth/callback` remains for email confirmation / magic-link redirects
