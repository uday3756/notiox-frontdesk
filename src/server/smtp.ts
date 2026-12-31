import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'
import nodemailer from 'nodemailer'
import { env } from '~/lib/env'
import type { OwnerSmtpConfig } from '~/lib/types'

/** Every NotioX email is signed in as this one mailbox, whichever sender people see. */
export const MAIL_ADDRESS = 'notiohelp@notiolive.com'

/** accounts: welcome and codes. updates: campaigns and news. help: everything else. */
export type MailFrom = 'help' | 'accounts' | 'updates'

export type Mail = {
  /** One person per message, so nobody sees another person's address. */
  to: string
  subject: string
  html: string
  text?: string
  /** Where an answer goes, when the mailbox is the shared one. An owner's own mailbox gets it anyway. */
  replyTo?: string
  /** The same key gives the same message id, so mail apps can fold a repeat. */
  key?: string
  /** Where "stop these emails" goes. Also gives mail apps their own opt-out button. */
  stopUrl?: string
}

/**
 * Why an email did not go out:
 * - setup: no mailbox is set up
 * - address: the server refused this one person, others can still be sent
 * - mailbox: the server refused us or could not be reached, so stop
 * - unsure: the line dropped after the message went over, so it may have arrived
 */
export type MailProblem = 'setup' | 'address' | 'mailbox' | 'unsure'
export type MailResult =
  | { ok: true; id: string }
  | { ok: false; why: MailProblem; error: string }

type Account = { host: string; port: number; user: string; pass: string; secure: boolean }

/** Gmail shows app passwords in groups of four with spaces. */
function sanitizePass(pass: string) {
  return pass.replace(/\s+/g, '')
}

function bareAddress(value: string) {
  return value.match(/[^\s<>"',;@]+@[^\s<>"',;@]+\.[^\s<>"',;@]+/)?.[0].toLowerCase() ?? null
}

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1)

export function smtpConfigured(cfg?: OwnerSmtpConfig | null) {
  return Boolean(cfg?.host && cfg?.user && cfg?.pass)
}

function notioxAccount(): Account | null {
  const pass = env.smtpPass()?.trim()
  if (!pass) return null
  const port = env.smtpPort()
  return { host: env.smtpHost(), port, secure: port === 465, user: env.smtpUser() || MAIL_ADDRESS, pass }
}

/** A sender from the settings counts only when it is on the mailbox's own domain. */
function notioxSender(from: MailFrom) {
  const wanted = from === 'help' ? null : bareAddress(env.mailFrom(from))
  return wanted && domainOf(wanted) === domainOf(MAIL_ADDRESS) ? wanted : MAIL_ADDRESS
}

type SmtpError = Error & { code?: string; command?: string; response?: string; responseCode?: number }

/**
 * Refused for good before the message went over, so trying once more cannot reach anybody twice.
 * Servers refuse an unknown sender at different steps, so the step does not matter.
 */
function refusedEarly(err: SmtpError) {
  return err.code === 'EENVELOPE' && (err.responseCode ?? 0) >= 500
}

/** Tell "this person's address is bad" apart from "we are being refused". */
function refusedPerson(err: SmtpError) {
  if (err.command !== 'RCPT TO' || !err.responseCode) return false
  const status = err.response?.match(/^\d{3}[ -][245]\.(\d{1,3})\.(\d{1,3})\b/)
  // x.1 is a bad address and x.2 a bad mailbox, except x.1.7 and x.1.8, which are about the sender.
  if (status) return status[1] === '2' || (status[1] === '1' && status[2] !== '7' && status[2] !== '8')
  return [550, 551, 552, 553].includes(err.responseCode)
}

function explain(err: SmtpError, handedOver: boolean): { why: MailProblem; error: string } {
  if (err.code === 'EAUTH') return { why: 'mailbox', error: 'The mail server refused the mailbox sign-in.' }
  if (refusedPerson(err)) {
    return { why: 'address', error: `The mail server refused this address (${err.responseCode}).` }
  }
  if (err.responseCode) {
    return { why: 'mailbox', error: `The mail server refused to send the email (${err.responseCode}).` }
  }
  if (handedOver) {
    return { why: 'unsure', error: 'The connection dropped while sending, so the email may or may not have arrived.' }
  }
  return { why: 'mailbox', error: 'The mail server could not be reached.' }
}

export type Mailbox = {
  /** Whose mailbox this is. Only the NotioX one counts towards the daily limit. */
  via: 'notiox' | 'own'
  /** Send one email. Never throws: callers decide what a failure means. */
  send: (mail: Mail) => Promise<MailResult>
  close: () => void
}

/**
 * Open a mailbox to send one or more emails over one connection. The owner's own
 * mailbox is used when it is saved in Settings, otherwise the shared NotioX one.
 */
export function openMailbox(opts: { from: MailFrom; own?: OwnerSmtpConfig | null }): Mailbox {
  const own = smtpConfigured(opts.own) ? opts.own! : null
  const via = own ? 'own' : 'notiox'
  const account = own ? { ...own, port: own.port || 587, pass: sanitizePass(own.pass) } : notioxAccount()
  if (!account) {
    return {
      via,
      send: async (mail) => {
        console.warn(`[Email] SMTP_PASS is not set. Not sent: "${mail.subject}".`)
        return { ok: false, why: 'setup', error: 'Email is not set up yet (SMTP_PASS is missing).' }
      },
      close: () => undefined,
    }
  }

  const secure = account.secure || account.port === 465
  const settings = {
    host: account.host,
    port: account.port,
    secure,
    // Never send the NotioX password over an unprotected line (local tests aside).
    requireTLS: !own && !secure && account.host !== '127.0.0.1',
    auth: { user: account.user, pass: account.pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    pool: true as const,
    maxConnections: 1,
    // The library would otherwise send a message again by itself when the line drops.
    maxRequeues: 0,
  }
  const transport = nodemailer.createTransport(settings)

  // Remember each message's content stream: once the server starts reading it, it may have the email.
  let content: Readable | null = null
  transport.use('stream', (mail, done) => {
    mail.message.processFunc((stream) => (content = stream))
    done()
  })

  let sender: string | { name: string; address: string } = own
    ? own.from || own.user
    : { name: 'NotioX', address: notioxSender(opts.from) }

  async function attempt(mail: Mail, from = sender) {
    content = null
    const info = await transport.sendMail({
      from,
      to: mail.to,
      replyTo: own ? undefined : mail.replyTo,
      subject: mail.subject.replace(/\s+/g, ' ').trim(),
      html: mail.html,
      text: mail.text,
      messageId: mail.key
        ? `<${createHash('sha256').update(mail.key).digest('hex').slice(0, 32)}@notiolive.com>`
        : undefined,
      headers: mail.stopUrl
        ? { 'List-Unsubscribe': `<${mail.stopUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
        : undefined,
    })
    return { ok: true as const, id: info.messageId }
  }

  return {
    via,
    async send(mail) {
      if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+$/.test(mail.to.trim())) {
        return { ok: false, why: 'address', error: 'That is not a full email address.' }
      }
      const message = { ...mail, to: mail.to.trim() }
      try {
        try {
          return await attempt(message)
        } catch (e) {
          if (typeof sender !== 'object' || sender.address === MAIL_ADDRESS || !refusedEarly(e as SmtpError)) throw e
          // Perhaps the sender name was never created. Kept for the next emails only when it helps,
          // because a bad address is refused at the same step.
          const mailboxItself = { ...sender, address: MAIL_ADDRESS }
          const result = await attempt(message, mailboxItself)
          console.warn(`[Email] The mail server refused the sender ${sender.address}. Using ${MAIL_ADDRESS}.`)
          sender = mailboxItself
          return result
        }
      } catch (e) {
        const err = e as SmtpError
        const handedOver = (content as Readable | null)?.readableDidRead === true
        const problem = explain(err, handedOver)
        console.error(`[Email] Not sent (${err.responseCode ?? err.code ?? 'unknown'}): "${mail.subject}"`)
        if (own && problem.why === 'mailbox') {
          problem.error += ` This is your own mailbox (${own.user}), saved in Settings. Update it there, or clear it to send through NotioX.`
        }
        return { ok: false, ...problem }
      }
    },
    close: () => transport.close(),
  }
}

/** Send one email and close the connection. Never throws. */
export async function sendMail(
  mail: Mail & { from: MailFrom; own?: OwnerSmtpConfig | null },
): Promise<MailResult> {
  const { from, own, ...message } = mail
  const mailbox = openMailbox({ from, own })
  try {
    return await mailbox.send(message)
  } finally {
    mailbox.close()
  }
}

export function publicSmtp(cfg?: OwnerSmtpConfig | null) {
  const host = cfg?.host || 'smtp.gmail.com'
  const port = cfg?.port || 587
  const user = cfg?.user || ''
  const from = cfg?.from || ''
  const hasPass = Boolean(cfg?.pass)
  return {
    host,
    port,
    secure: Boolean(cfg?.secure) || port === 465,
    user,
    from,
    hasPass,
    configured: Boolean(host && user && hasPass),
  }
}

export function normalizeSmtpInput(input: {
  host?: string
  port?: number
  secure?: boolean
  user: string
  pass?: string
  from?: string
  existing?: OwnerSmtpConfig | null
}): OwnerSmtpConfig {
  const user = input.user.trim()
  const host = (input.host || input.existing?.host || 'smtp.gmail.com').trim()
  const port = Number(input.port || input.existing?.port || 587) || 587
  const passRaw = (input.pass || '').trim()
  const pass = sanitizePass(passRaw) || input.existing?.pass || ''
  const from =
    (input.from || '').trim() ||
    input.existing?.from ||
    (user ? `Front Desk <${user}>` : '')
  return {
    host,
    port,
    secure: Boolean(input.secure) || port === 465,
    user,
    pass,
    from,
  }
}
