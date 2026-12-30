import { escapeHtml } from '~/lib/email-html'

/** A ready-made "what's new" email to edit, test and send as a campaign. */
export function productUpdate(brand: string) {
  const item = (title: string, line: string) =>
    `  <li style="margin:0 0 8px"><strong>${title}</strong> ${line}</li>`
  return {
    subject: `What's new at ${brand}`,
    bodyHtml: `<h2 style="margin:0 0 12px;font-size:22px">What's new at ${escapeHtml(brand)}</h2>
<p style="margin:0 0 12px;line-height:1.6">Hi {{name}},</p>
<p style="margin:0 0 12px;line-height:1.6">Here is what changed this month, in short:</p>
<ul style="margin:0 0 16px;padding-left:20px;line-height:1.6">
${item('First change.', 'One line on what it does for you.')}
${item('Second change.', 'One line on what it does for you.')}
${item('Fixed.', 'One line on what works now.')}
</ul>
<p style="margin:0;line-height:1.6">Thank you for being with us.</p>`,
  }
}
