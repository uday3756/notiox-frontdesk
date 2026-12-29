import Stripe from 'stripe'
import { env } from '~/lib/env'
import type { Booking } from '~/lib/desk'

const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'JPY',
  'KMF',
  'KRW',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
])

export function paymentsReady() {
  return Boolean(env.stripeSecret())
}

function stripeClient() {
  const secret = env.stripeSecret()
  if (!secret) {
    throw new Error('This practice cannot take card or QR payments yet.')
  }
  return new Stripe(secret)
}

function unitAmount(amount: number, currency: string) {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(amount) : Math.round(amount * 100)
}

export async function createCheckout(doctorId: string, booking: Booking) {
  const stripe = stripeClient()
  const app = env.appUrl()
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: booking.client_email || undefined,
    success_url: `${app}/pay/return?owner=${encodeURIComponent(doctorId)}&booking=${encodeURIComponent(booking.id)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${app}/bookings`,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: booking.currency.toLowerCase(),
          unit_amount: unitAmount(booking.amount, booking.currency),
          product_data: {
            name: booking.plan_name ? `${booking.offering_title} · ${booking.plan_name}` : booking.offering_title,
          },
        },
      },
    ],
    metadata: { doctorId, bookingId: booking.id },
  })
  if (!session.url) throw new Error('The payment page could not be opened.')
  return { id: session.id, url: session.url }
}

export async function checkoutPaid(sessionId: string, doctorId: string, bookingId: string) {
  const stripe = stripeClient()
  const session = await stripe.checkout.sessions.retrieve(sessionId)
  if (session.metadata?.doctorId !== doctorId || session.metadata?.bookingId !== bookingId) {
    throw new Error('That payment does not match this booking.')
  }
  return session.payment_status === 'paid'
}

export async function checkoutQr(url: string) {
  const QRCode = await import('qrcode')
  return QRCode.toDataURL(url, { margin: 1, width: 220 })
}
