import { escapeHtml } from '~/lib/email-html'
import { env } from '~/lib/env'

/** The NotioX look for emails about somebody's own login. */
function card(opts: { eyebrow: string; title: string; inner: string; footer: string }) {
  return `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:0;background:#0B0D12;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#0B0D12;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background:#141820;border:1px solid #2A3140;border-radius:20px;overflow:hidden;">
        <tr><td style="padding:28px 28px 8px 28px;text-align:center;">
          <div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">NotioX</div>
          <div style="margin-top:6px;font-size:13px;color:#8B93A7;">${escapeHtml(opts.eyebrow)}</div>
        </td></tr>
        <tr><td style="padding:8px 28px 0 28px;text-align:center;">
          <h1 style="margin:0;font-size:22px;line-height:1.3;color:#FFFFFF;font-weight:650;">${escapeHtml(opts.title)}</h1>
        </td></tr>
        <tr><td style="padding:12px 28px 8px 28px;text-align:center;font-size:14px;line-height:1.55;color:#A7B0C3;">
          ${opts.inner}
        </td></tr>
        <tr><td style="padding:16px 28px 28px 28px;text-align:center;font-size:12px;line-height:1.5;color:#8B93A7;">
          ${escapeHtml(opts.footer)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

export function resetCodeEmail(code: string) {
  return {
    subject: 'Your Front Desk password reset code',
    html: card({
      eyebrow: 'Front Desk password reset',
      title: 'Your reset code',
      inner: `<p style="margin:0">Enter this 6-digit code on the Front Desk page to choose a new password. It expires soon.</p>
          <div style="margin:20px 0 8px;background:#0B0D12;border:1px solid #3B4660;border-radius:16px;padding:20px 12px;font-size:36px;letter-spacing:0.35em;font-weight:700;color:#6EA8FF;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(code)}</div>`,
      footer: 'If you did not ask to reset your password, you can ignore this email. Never give this code to anybody.',
    }),
  }
}

export function staffLoginEmail(login: { name: string; practice: string; email: string; password: string }) {
  const signIn = escapeHtml(`${env.appUrl()}/login`)
  const forgot = escapeHtml(`${env.appUrl()}/auth/forgot`)
  const row = (label: string, value: string, mark = '') =>
    `<div style="margin-top:12px;font-size:12px;color:#8B93A7;">${label}</div>
          <div${mark} style="font-size:17px;font-weight:600;color:#FFFFFF;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;">${escapeHtml(value)}</div>`
  return {
    subject: `Your Front Desk login for ${login.practice}`,
    html: card({
      eyebrow: 'Front Desk staff',
      title: 'Your Front Desk login',
      inner: `<p style="margin:0">Hi ${escapeHtml(login.name)}, ${escapeHtml(login.practice)} gave you a login for their Front Desk.</p>
          <div style="margin:20px 0;background:#0B0D12;border:1px solid #3B4660;border-radius:16px;padding:8px 16px 20px;">${row('Email', login.email)}${row('Password', login.password, ' data-password')}</div>
          <p style="margin:0 0 20px"><a href="${signIn}" style="display:inline-block;background:#3B82F6;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Sign in to Front Desk</a></p>
          <p style="margin:0">Please choose your own password after that: <a href="${forgot}" style="color:#6EA8FF;">set a new password</a>.</p>`,
      footer: 'If you do not work here, you can ignore this email. Never give this password to anybody.',
    }),
  }
}

export function welcomeEmail(practice: string) {
  const link = escapeHtml(`${env.appUrl()}/dashboard`)
  return {
    subject: 'Welcome to NotioX Front Desk',
    html: card({
      eyebrow: 'Front Desk',
      title: 'Your Front Desk is ready',
      inner: `<p style="margin:0 0 12px">Hi ${escapeHtml(practice)}, this is where you look after your clients, bookings, offerings and emails.</p>
          <p style="margin:0 0 20px">A good first step: open Settings, choose your own password and add your practice details.</p>
          <p style="margin:0"><a href="${link}" style="display:inline-block;background:#3B82F6;color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:999px;">Open Front Desk</a></p>`,
      footer: 'Questions? Reply to this email and we will help.',
    }),
  }
}
