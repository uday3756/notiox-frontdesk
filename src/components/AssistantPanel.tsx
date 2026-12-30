import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AssistantCard, AssistantLinkButton } from '~/components/AssistantCard'
import { useAssistantSession, type ChatTurn } from '~/components/AssistantSession'
import { ASSISTANT_STEPS, suggestionsFor } from '~/lib/assistant-actions'

function IconButton({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className="nx-ai-icon" aria-label={label} title={label} aria-pressed={rest.pressed} disabled={rest.disabled} onClick={rest.onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="nx-ai-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

/** What Copy takes: the draft itself when there is one, otherwise the answer. */
function copyText(turn: ChatTurn) {
  const email = turn.cards?.find((c) => c.action.kind === 'draft-email')?.action
  return email?.kind === 'draft-email' ? `${email.subject}\n\n${email.body}` : turn.content
}

/** The one assistant, opened from Ask. Beside the page on wide screens, over it on small ones. */
export function AssistantPanel({ screen, screenLabel }: { screen?: string; screenLabel: string }) {
  const session = useAssistantSession()
  const { panelOpen, setPanelOpen, turns, busy, steps, historyOpen } = session
  const panel = useRef<HTMLElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  // Only move focus when Ask opened it, not when a page change draws it again.
  useEffect(() => {
    if (panelOpen && document.activeElement?.closest('[data-ask]')) panel.current?.focus()
  }, [panelOpen])

  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns.length, steps.length, busy, session.error, session.stopped, historyOpen, panelOpen])

  // The box grows with the text, up to a point.
  useEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 150)}px`
  }, [session.draft, panelOpen, historyOpen])

  const close = useCallback(() => {
    setPanelOpen(false)
    const asks = [...document.querySelectorAll<HTMLElement>('[data-ask]')]
    asks.find((b) => b.offsetParent)?.focus()
  }, [setPanelOpen])

  /** Going to another page: get out of the way when the panel covers it. */
  const makeWay = useCallback(() => {
    if (panel.current && getComputedStyle(panel.current).position === 'fixed') setPanelOpen(false)
  }, [setPanelOpen])

  if (!panelOpen) return null

  const ask = (text: string) => session.ask(text, screenLabel)
  const suggestions = suggestionsFor(screen)
  const last = turns.at(-1)
  const unanswered = !busy && !session.error && last?.role === 'user'
  const waiting = last?.cards?.some((c) => c.status !== 'done' && c.status !== 'declined' && c.status !== 'opened')

  return (
    <section ref={panel} className="nx-ai-panel" aria-label="AI assistant" tabIndex={-1}>
      <header className="nx-ai-head">
        <div>
          <h2>Assistant</h2>
          <p>{busy ? 'Working' : historyOpen ? 'Earlier chats' : `Working on ${screenLabel}`}</p>
        </div>
        {session.chats.length ? (
          <IconButton label="Earlier chats" pressed={historyOpen} disabled={busy} onClick={() => session.setHistoryOpen(!historyOpen)}>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M12 7.5V12l3 2" />
          </IconButton>
        ) : null}
        <IconButton
          label="New chat"
          disabled={busy || !turns.length}
          onClick={() => {
            session.startNewChat()
            input.current?.focus()
          }}
        >
          <path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4.5 19.5 6 15.2A7.5 7.5 0 1 1 20 11.5ZM12.5 8.5v6M9.5 11.5h6" />
        </IconButton>
        <IconButton label="Close" onClick={close}>
          <path d="m6 6 12 12M18 6 6 18" />
        </IconButton>
      </header>

      {historyOpen ? (
        <div className="nx-ai-log" aria-label="Earlier chats">
          {session.chats.map((chat) => (
            <button key={chat.id} type="button" className="nx-ai-history-item" onClick={() => session.openChat(chat.id)}>
              <strong>{chat.title}</strong>
              <span>{new Date(chat.updatedAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      ) : (
        <div ref={log} className="nx-ai-log" aria-live="polite" aria-busy={busy}>
          {!turns.length ? (
            <div className="nx-ai-hello">
              <img src="/dolphin/happy.webp" alt="" width={124} height={124} />
              <h3>What can I take off your list?</h3>
              <p>Pick a job, or say it in your own words. Nothing happens until you say yes.</p>
            </div>
          ) : null}

          {turns.map((turn, index) =>
            turn.role === 'user' ? (
              <div key={index} className="nx-ai-said">
                {turn.content}
              </div>
            ) : (
              <div key={index} className="nx-ai-answer">
                <p>{turn.content}</p>
                {turn.cards?.map((card) => (
                  <AssistantCard key={card.id} card={card} onOpen={makeWay} />
                ))}
                {turn.choices?.length && index === turns.length - 1 && !busy ? (
                  <div className="nx-ai-chips">
                    {turn.choices.map((choice) => (
                      <button key={choice} type="button" onClick={() => ask(choice)}>
                        {choice}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="nx-ai-answer-foot">
                  {turn.link ? <AssistantLinkButton link={turn.link} onOpen={makeWay} /> : null}
                  <CopyButton text={copyText(turn)} />
                </div>
              </div>
            ),
          )}

          {busy ? (
            <div className="nx-ai-working">
              <img src="/dolphin/thinking.webp" alt="" width={84} height={84} />
              <ol>
                {(steps.length ? steps : (['practice'] as const)).map((step, i, all) => (
                  <li key={step} data-done={i < all.length - 1 || undefined}>
                    {ASSISTANT_STEPS[step]}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {session.error ? (
            <div className="nx-ai-error" role="alert">
              <span>{session.error}</span>
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => session.retry(screenLabel)}>
                Try again
              </button>
            </div>
          ) : null}
          {unanswered ? (
            <div className="nx-ai-stopped">
              <span>{session.stopped ? 'Stopped. Nothing was changed.' : 'This was not answered.'}</span>
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => session.retry(screenLabel)}>
                Ask again
              </button>
            </div>
          ) : null}

          {!turns.length ? (
            <div className="nx-ai-suggest">
              {suggestions.map((s) => (
                <button key={s.ask} type="button" onClick={() => ask(s.ask)}>
                  <strong>{s.ask}</strong>
                  <span>{s.hint}</span>
                </button>
              ))}
            </div>
          ) : !busy && last?.role === 'assistant' && !waiting && !last.choices?.length ? (
            <div className="nx-ai-chips">
              {suggestions
                .filter((s) => !turns.some((t) => t.content === s.ask))
                .slice(0, 2)
                .map((s) => (
                  <button key={s.ask} type="button" onClick={() => ask(s.ask)}>
                    {s.ask}
                  </button>
                ))}
            </div>
          ) : null}
        </div>
      )}

      <form
        className="nx-ai-compose"
        onSubmit={(e) => {
          e.preventDefault()
          ask(session.draft)
        }}
      >
        <textarea
          ref={input}
          rows={1}
          placeholder="Ask, or say what to change"
          aria-label="Message the assistant"
          value={session.draft}
          maxLength={4000}
          onChange={(e) => session.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask(session.draft)
            }
          }}
        />
        {busy ? (
          <button type="button" className="nx-btn nx-btn-ghost" onClick={session.stop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="nx-ai-send" aria-label="Send" disabled={!session.draft.trim()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        )}
      </form>
      <p className="nx-ai-note">
        {screen === 'website' ? 'Changes stay in your draft until you publish.' : 'Emails and private notes are never shared.'}
      </p>
    </section>
  )
}
