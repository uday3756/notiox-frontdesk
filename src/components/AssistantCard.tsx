import { Link } from '@tanstack/react-router'
import { CopyLink } from '~/components/CopyLink'
import { useAssistantSession } from '~/components/AssistantSession'
import { formatPlanPrice, VISIBILITY } from '~/lib/offering-format'
import { fullIdea, listWords, PART_WORDS, stillToAdd, whenWords } from '~/lib/offering-idea'
import type { UploadedMedia } from '~/lib/media-files'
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

/** Small picture of a sent file. A video shows its first moment. */
export function FileThumb({ media }: { media: Pick<UploadedMedia, 'type' | 'url' | 'name'> }) {
  return media.type === 'video' ? (
    <video className="nx-ai-thumb" src={`${media.url}#t=0.1`} muted playsInline preload="metadata" aria-label={`Video: ${media.name}`} />
  ) : (
    <img className="nx-ai-thumb" src={media.url} alt={`Photo: ${media.name}`} />
  )
}

function PlaceDetails({ card }: { card: ActionCard }) {
  const session = useAssistantSession()
  const { action } = card
  if (action.kind !== 'place-media') return null
  const place = action.places.find((p) => p.id === action.place)
  const busy = card.status === 'running'
  const said = [
    action.why,
    place?.has && card.placed?.place !== action.place ? `It replaces the ${place.has} that is there now.` : '',
    action.place.startsWith('new:') ? 'The section starts with your business name as its heading. You can change it in Website.' : '',
  ].filter(Boolean)
  return (
    <>
      <FileThumb media={action.media} />
      <label className="nx-ai-field">
        <span>Where it goes</span>
        <select value={action.place} disabled={busy} onChange={(e) => session.adjust(card, { place: e.target.value })}>
          {action.places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      {said.length ? <p className="nx-ai-card-small">{said.join(' ')}</p> : null}
      {action.place === 'logo' || action.place.startsWith('offering:') ? null : (
        <label className="nx-ai-field">
          <span>What does it show? For people who cannot see it (optional)</span>
          <input value={action.alt} maxLength={200} disabled={busy} onChange={(e) => session.adjust(card, { alt: e.target.value })} />
        </label>
      )}
    </>
  )
}

function Details({ card }: { card: ActionCard }) {
  const { action } = card
  if (action.kind === 'place-media') return <PlaceDetails card={card} />
  if (action.kind === 'create-offering') {
    const o = fullIdea(action.offering)
    const missing = stillToAdd(o)
    const guessed = action.guessed ?? []
    return (
      <>
        {o.imageUrl ? <FileThumb media={{ type: 'image', url: o.imageUrl, name: 'cover' }} /> : null}
        {o.description ? <p>{o.description}</p> : null}
        <ul>
          {o.price ? <li>{`${formatPlanPrice(o.price)}${{ whole: '', session: ' per session', month: ' per month' }[o.priceFor]}`}</li> : null}
          <li>
            {[KIND[o.kind], o.isOneToOne ? 'One to one' : 'Group', o.mode === 'online' ? ['Online', o.onlineUrl].filter(Boolean).join(', ') : o.place || 'In person'].join(' · ')}
          </li>
          {whenWords(o) ? <li>{whenWords(o)}</li> : null}
        </ul>
        {guessed.length ? <p className="nx-ai-card-small">My guess: {listWords(guessed.map((part) => PART_WORDS[part]))}.</p> : null}
        {missing.length ? <p className="nx-ai-card-small">Still to add: {listWords(missing)}. You can do that now or later.</p> : null}
        <p className="nx-ai-card-small">It is saved as a draft. Only you can see it until you say so.</p>
      </>
    )
  }
  if (action.kind === 'share-offering') {
    if (action.to) return <p className="nx-ai-card-small">{VISIBILITY[action.to].hint}</p>
    return (
      <ul>
        <li>Public: anyone can see it, and it can be on your website.</li>
        <li>Private: only people with the link.</li>
        <li>Skip: it stays a draft that only you can see.</li>
      </ul>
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
  if (action.kind === 'bring-back') return <p className="nx-ai-card-small">{action.detail}</p>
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
  'create-offering': 'Create draft',
  'share-offering': 'Change it',
  'remove-offering': 'Move to Bin',
  'bring-back': 'Bring it back',
  'edit-site': 'Put it in my draft',
  'place-media': 'Put it there',
  'draft-email': 'Open in Email',
} as const

const BUSY = {
  'create-offering': 'Creating…',
  'share-offering': 'Changing it…',
  'remove-offering': 'Moving it…',
  'bring-back': 'Bringing it back…',
  'edit-site': 'Changing your draft…',
  'place-media': 'Putting it there…',
  'draft-email': 'Opening…',
} as const

const SHARE = { draft: 'Back to draft', private: 'Make it private', public: 'Make it public' } as const

/** One proposal. Nothing happens until the owner presses the first button. */
export function AssistantCard({ card, onOpen }: { card: ActionCard; onOpen: () => void }) {
  const session = useAssistantSession()
  const { action, status } = card
  const open = status === 'waiting' || status === 'failed' || status === 'running'
  const running = status === 'running'
  const title = actionTitle(action)
  const asking = action.kind === 'share-offering' && !action.to ? action : null
  const yes = action.kind === 'share-offering' && action.to ? SHARE[action.to] : YES[action.kind]

  return (
    <article className="nx-ai-card" data-status={status} aria-label={title}>
      <h3>{title}</h3>
      {open ? <Details card={card} /> : null}
      {card.note ? (
        <p className="nx-ai-card-note" role="status">
          {status === 'done' || status === 'undone' ? <img src="/dolphin/head-happy.webp" alt="" width={40} height={40} /> : null}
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
              session.approve(asking ? { ...card, action: { ...asking, to: 'public' } } : card)
              if (action.kind === 'draft-email') onOpen()
            }}
          >
            {running ? BUSY[action.kind] : status === 'failed' ? 'Try again' : asking ? SHARE.public : yes}
          </button>
          {asking ? (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              onClick={() => session.approve({ ...card, action: { ...asking, to: 'private' } })}
            >
              Private, by link
            </button>
          ) : null}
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
            {card.placed ? 'Leave it there' : asking ? 'Skip' : 'Not now'}
          </button>
        </div>
      ) : card.link || card.binned?.length || (status === 'done' && card.placed) ? (
        <div className="nx-ai-card-row">
          {card.binned?.length ? (
            <button type="button" className="nx-btn nx-btn-ghost" disabled={card.undoing} onClick={() => session.undo(card)}>
              {card.undoing ? 'Bringing it back…' : action.kind === 'edit-site' ? 'Undo the delete' : 'Undo'}
            </button>
          ) : null}
          {card.url ? <CopyLink url={card.url} /> : null}
          {card.link ? <AssistantLinkButton link={card.link} onOpen={onOpen} /> : null}
          {status === 'done' && card.placed ? (
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => session.moveIt(card)}>
              Move it
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
