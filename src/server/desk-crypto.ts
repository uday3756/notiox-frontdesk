/** Server-only signing, hashing and secrets for staff logins and shared-device unlock. */
import { randomInt } from 'node:crypto'

function secret() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('Staff unlock needs SUPABASE_SERVICE_ROLE_KEY on the server.')
  return key
}

async function hmac(message: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
  return Buffer.from(mac).toString('base64url')
}

function sameString(a: string, b: string) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export function hashUnlockCode(doctorId: string, code: string) {
  return hmac(`fd-desk-code:${doctorId}:${code}`)
}

/** A password for an email: easy to read and type, with no letters that look alike. */
export function randomPassword() {
  const pick = (from: string) => Array.from({ length: 5 }, () => from[randomInt(from.length)]).join('')
  return [pick('abcdefghjkmnpqrstuvwxyz'), pick('ABCDEFGHJKLMNPQRSTUVWXYZ'), pick('23456789')].join('-')
}

export function randomDigits(length: number) {
  let out = ''
  const byte = new Uint8Array(1)
  while (out.length < length) {
    crypto.getRandomValues(byte)
    // Reject 250–255 so every digit is equally likely.
    if (byte[0]! < 250) out += String(byte[0]! % 10)
  }
  return out
}

/** Binds a browser to one practice, so a code only works on a device set up for it. */
export async function signDeviceToken(doctorId: string) {
  const payload = Buffer.from(
    JSON.stringify({ d: doctorId, n: crypto.randomUUID() }),
  ).toString('base64url')
  return `${payload}.${await hmac(`fd-desk-device:${payload}`)}`
}

export async function readDeviceToken(token: string): Promise<string> {
  const [payload, mac] = token.split('.')
  if (!payload || !mac || !sameString(mac, await hmac(`fd-desk-device:${payload}`))) {
    throw new Error('This device is not set up as a shared front desk.')
  }
  const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { d?: string }
  if (!parsed.d) throw new Error('This device is not set up as a shared front desk.')
  return parsed.d
}
