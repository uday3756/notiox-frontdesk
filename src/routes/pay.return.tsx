import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { confirmBookingPayment } from '~/server/bookings'

export const Route = createFileRoute('/pay/return')({
  validateSearch: (search: Record<string, unknown>) => ({
    owner: typeof search.owner === 'string' ? search.owner : '',
    booking: typeof search.booking === 'string' ? search.booking : '',
    session_id: typeof search.session_id === 'string' ? search.session_id : '',
  }),
  component: PayReturnPage,
})

function PayReturnPage() {
  const search = Route.useSearch()
  const [message, setMessage] = useState('Checking the payment…')

  useEffect(() => {
    if (!search.owner || !search.booking || !search.session_id) {
      setMessage('This payment link is incomplete.')
      return
    }
    confirmBookingPayment({
      data: { ownerId: search.owner, bookingId: search.booking, sessionId: search.session_id },
    })
      .then(() => setMessage('Payment received.'))
      .catch((error) => setMessage(error instanceof Error ? error.message : 'The payment could not be confirmed.'))
  }, [search.owner, search.booking, search.session_id])

  return (
    <main style={{ maxWidth: 640, margin: '2rem auto', padding: '0 1rem' }}>
      <h1 className="font-display">Payment</h1>
      <p>{message}</p>
      <Link to="/bookings">Back to bookings</Link>
    </main>
  )
}
