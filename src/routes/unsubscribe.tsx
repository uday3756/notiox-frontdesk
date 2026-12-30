import { createFileRoute } from '@tanstack/react-router'
import { getStopLink } from '~/server/email'
import { answerStopRequest } from '~/server/stop-emails'

export const Route = createFileRoute('/unsubscribe')({
  validateSearch: (search: Record<string, unknown>) => ({ t: typeof search.t === 'string' ? search.t : '' }),
  loaderDeps: ({ search }) => ({ t: search.t }),
  loader: ({ deps }) => getStopLink({ data: { t: deps.t } }),
  head: () => ({ meta: [{ title: 'Email choices' }, { name: 'robots', content: 'noindex' }] }),
  server: { handlers: { POST: ({ request }) => answerStopRequest(request) } },
  component: UnsubscribePage,
})

/** Plain forms, so the opt-out works without JavaScript. */
function UnsubscribePage() {
  const link = Route.useLoaderData()
  const { t } = Route.useSearch()

  return (
    <main style={{ maxWidth: 480, margin: '3rem auto', padding: '0 1rem' }}>
      <div className="nx-panel nx-form-grid">
        {!link.found ? (
          <>
            <h1 className="nx-panel-title">This link does not work</h1>
            <p style={{ margin: 0 }}>Open the newest email you got and press “Stop these emails” at the bottom.</p>
          </>
        ) : link.stopped ? (
          <>
            <h1 className="nx-panel-title">You are off the list</h1>
            <p style={{ margin: 0 }}>
              {link.email} will not get {link.stoppedAll ? 'any campaign emails from NotioX' : `these emails from ${link.sender}`}{' '}
              any more. Codes and reminders you ask for still arrive.
            </p>
            <Choice token={t} choice="resume" label="Send them to me again" />
            {!link.stoppedAll && <Choice token={t} choice="stop-all" label="Stop all campaign emails" />}
          </>
        ) : (
          <>
            <h1 className="nx-panel-title">Stop these emails?</h1>
            <p style={{ margin: 0 }}>
              {link.email} gets emails from {link.sender}.
            </p>
            <Choice token={t} choice="stop" label={`Stop emails from ${link.sender}`} main />
            <Choice token={t} choice="stop-all" label="Stop all campaign emails" />
          </>
        )}
      </div>
    </main>
  )
}

function Choice({ token, choice, label, main }: { token: string; choice: string; label: string; main?: boolean }) {
  return (
    <form method="post" action={`/unsubscribe?t=${encodeURIComponent(token)}`}>
      <input type="hidden" name="do" value={choice} />
      <button className={main ? 'nx-btn nx-btn-primary' : 'nx-btn nx-btn-ghost'} type="submit">
        {label}
      </button>
    </form>
  )
}
