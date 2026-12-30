/** Rules for a new password. The same as in the NotioX app. */
export const PASSWORD_MIN_LENGTH = 8

/** What is wrong with this password, or null when it is fine. */
export function passwordProblem(password: string, email = ''): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`
  if (password.length > 72) return 'Use at most 72 characters.'

  const lower = password.toLowerCase()
  const name = email.trim().toLowerCase().split('@')[0] ?? ''
  if (name.length >= 3 && lower.includes(name)) return 'The password should not contain your email address.'
  if (/^(.)\1+$/.test(password) || /^(password|12345678|qwertyui|abcdefgh)/.test(lower)) {
    return 'Choose a password that is harder to guess.'
  }
  return null
}
