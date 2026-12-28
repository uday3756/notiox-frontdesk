import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/email/studio')({
  beforeLoad: () => {
    throw redirect({ to: '/email' })
  },
})
