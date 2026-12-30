import { Link } from '@tanstack/react-router'
import { useAssistantSession } from '~/components/AssistantSession'
import { actionTitle, removalLines, type ActionCard, type AssistantLink } from '~/lib/assistant-actions'

const KIND: Record<string, string> = {
  class: 'Class',
  session: 'Session',
  meeting: 'Meeting',
  program: 'Program',
  other: 'Offering',
}

export function AssistantLinkButton({ link, onOpen }: { link: AssistantLink; onOpen: () => void }) {
  return (
    <Link to={link.to} search={link.focus ? { focus: link.focus } : {}} className="nx-btn nx-btn-ghost" onClick={onOpen}>
      {link.label}
    </Link>
  )
}

function Details({ card }: { card: ActionCard }) {
  const { action } = card
  if (action.kind === 'create-offering') {
    const o = action.offering
    return (
      <>
        {o.description ? <p>{o.description}</p> : null}
        <p className="nx-ai-card-small">
          {[KIND[o.kind || 'class'], o.isOneToOne ? 'One to one' : 'Group', o.mode === 'online' ? o.onlineUrl : o.place || 'In person'].join(' · ')}
        </p>
        <p className="nx-ai-card-small">No price yet. Add one with a plan after you create it.</p>
      </>
    )
  }
  if (action.kind === 'remove-offering') {
    return (
      <>
        <p className="nx-ai-card-small">{action.detail}</p>
        <ul>
          {removalLines(action.impact).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </>
    )
  }
  if (action.kind === 'edit-site') {
    return (
      <>
        <ul>
          {action.changes.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
        {action.colors.length ? (
          <div className="nx-ai-swatches" role="img" aria-label={`New colours: ${action.colors.join(', ')}`}>
            {action.colors.map((color, i) => (
              <span key={i} style={{ background: color }} />
            ))}
          </div>
        ) : null}
        {action.words.length ? (
          <blockquote>
            {action.words.map((words) => (
              <p key={words}>{words}</p>
            ))}
          </blockquote>
        ) : null}
      </>
    )
  }
  return (
    <>
      <p className="nx-ai-card-small">
        To: {action.everyone ? 'everyone on your list' : action.names.join(', ') || 'you choose in Email'}
      </p>
      <blockquote>{action.body}</blockquote>
    </>
  )
}

const YES = {
  'create-offering': 'Create',
  'remove-offering': 'Remove',
  'edit-site': 'Put it in my draft',
  'draft-email': 'Open in Email',
} as const

const BUSY = {
  'create-offering': 'Creating…',
  'remove-offering': 'Removing…',
  'edit-site': 'Changing your draft…',
  'draft-email': 'Opening…',
} as const

/** One proposal. Nothing happens until the owner presses the first button. */
export function AssistantCard({ card, onOpen }: { card: ActionCard; onOpen: () => void }) {
  const session = useAssistantSession()
  const { action, status } = card
  const open = status === 'waiting' || status === 'failed' || status === 'running'
  const running = status === 'running'
  const title = actionTitle(action)

  return (
    <article className="nx-ai-card" data-status={status} aria-label={title}>
      <h3>{title}</h3>
      {open ? <Details card={card} /> : null}
      {card.note ? (
        <p className="nx-ai-card-note" role="status">
          {status === 'done' ? <img src="/dolphin/head-happy.webp" alt="" width={40} height={40} /> : null}
          <span>{card.note}</span>
        </p>
      ) : null}
      {open ? (
        <div className="nx-ai-card-row">
          <button
            type="button"
            className={`nx-btn ${action.kind === 'remove-offering' ? 'nx-btn-danger' : 'nx-btn-primary'}`}
            disabled={running}
            onClick={() => {
              session.approve(card)
              if (action.kind === 'draft-email') onOpen()
            }}
          >
            {running ? BUSY[action.kind] : status === 'failed' ? 'Try again' : YES[action.kind]}
          </button>
          {action.kind === 'create-offering' ? (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={running}
              onClick={() => {
                session.editFirst(card)
                onOpen()
              }}
            >
              Change it first
            </button>
          ) : null}
          <button type="button" className="nx-btn nx-btn-ghost" disabled={running} onClick={() => session.decline(card)}>
            Not now
          </button>
        </div>
      ) : card.link ? (
        <div className="nx-ai-card-row">
          <AssistantLinkButton link={card.link} onOpen={onOpen} />
        </div>
      ) : null}
    </article>
  )
}
