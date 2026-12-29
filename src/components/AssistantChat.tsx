import { useEffect, useRef, useState } from 'react'
import { useAssistantSession } from '~/components/AssistantSession'
import { DolphinMark } from '~/components/DolphinMark'
import { useDesk } from '~/components/DeskProvider'

const OWNER_SUGGESTIONS = [
  'Summarize my practice this month',
  'Who has overdue work, and what do they owe?',
  'Change the colours on my website',
  'Add a Services page to my website',
  'Create an offering for this business',
]

const STAFF_SUGGESTIONS = [
  'Who is coming in today?',
  'Write a short reminder for a client',
  'Which bookings are still unpaid?',
]

export function AssistantChat({ compact = false }: { compact?: boolean }) {
  const desk = useDesk()
  const session = useAssistantSession()
  const owner = desk.role === 'owner'
  const [copied, setCopied] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [session.turns, session.busy])

  const lastModel = [...session.turns].reverse().find((turn) => turn.model)?.model
  const suggestions = owner ? OWNER_SUGGESTIONS : STAFF_SUGGESTIONS

  return (
    <div className={compact ? 'nx-ai nx-ai-compact' : 'nx-ai'} aria-busy={session.busy}>
      <div className="nx-ai-head">
        <div className="nx-ai-brand">
          <span className="nx-ai-mark">
            <DolphinMark size={34} />
          </span>
          <div>
            <h2 className="nx-panel-title" style={{ margin: 0 }}>
              Assistant
            </h2>
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              {owner
                ? 'Ask about this business, change pages and sections, or create an offering.'
                : 'Ask about today’s bookings and the people on this desk.'}
            </p>
          </div>
        </div>
        <div className="nx-ai-head-meta">
          {session.contextStats && session.turns.length > 0 ? (
            <span className="nx-ai-context" title="How much of this chat is included in the next request">
              Context: {session.contextStats.inWindow}/{session.contextStats.total}
              {session.contextStats.summaryIncluded ? ' + summary' : ''}
            </span>
          ) : null}
          {lastModel ? <span className="nx-ai-model">{lastModel}</span> : null}
          {session.chats.length > 0 && (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={session.busy}
              onClick={() => session.setHistoryOpen(!session.historyOpen)}
            >
              {session.historyOpen ? 'Chat' : 'History'}
            </button>
          )}
          {session.turns.length > 0 && (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={session.busy}
              onClick={() => {
                session.startNewChat()
                inputRef.current?.focus()
              }}
            >
              New chat
            </button>
          )}
        </div>
      </div>

      {session.historyOpen ? (
        <div className="nx-ai-history" aria-label="Chat history">
          {session.chats.map((chat) => (
            <button
              key={chat.id}
              type="button"
              className="nx-ai-history-item"
              onClick={() => session.openChat(chat.id)}
            >
              <strong>{chat.title}</strong>
              <span>{new Date(chat.updatedAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      ) : (
        <div ref={listRef} className="nx-ai-log" aria-live="polite">
          {session.turns.length === 0 && !session.busy ? (
            <div className="nx-ai-empty">
              {suggestions.map((q) => (
                <button key={q} type="button" className="nx-ai-suggest" onClick={() => session.ask(q)}>
                  {q}
                </button>
              ))}
            </div>
          ) : (
            session.turns.map((turn, index) => (
              <div key={index} className={`nx-ai-msg nx-ai-${turn.role}`}>
                <div className="nx-ai-bubble">{turn.content}</div>
                {turn.role === 'assistant' && (
                  <button
                    type="button"
                    className="nx-ai-copy"
                    onClick={() => {
                      void navigator.clipboard?.writeText(turn.content).then(() => {
                        setCopied(index)
                        window.setTimeout(() => setCopied((current) => (current === index ? null : current)), 1500)
                      })
                    }}
                  >
                    {copied === index ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>
            ))
          )}
          {session.busy && (
            <div className="nx-ai-msg nx-ai-assistant">
              <div className="nx-ai-bubble nx-ai-typing" aria-label="Thinking">
                <span />
                <span />
                <span />
              </div>
            </div>
          )}
          {session.error && (
            <div className="nx-ai-error" role="alert">
              {session.error}
              <button type="button" className="nx-btn nx-btn-ghost" onClick={() => session.retry()} disabled={session.busy}>
                Try again
              </button>
            </div>
          )}
        </div>
      )}

      <form
        className="nx-ai-compose"
        onSubmit={(e) => {
          e.preventDefault()
          session.ask(session.draft)
        }}
      >
        <textarea
          ref={inputRef}
          className="nx-input"
          rows={2}
          placeholder="Message the assistant…  (Enter to send, Shift+Enter for a new line)"
          aria-label="Message the assistant"
          value={session.draft}
          maxLength={4000}
          onChange={(e) => session.setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              session.ask(session.draft)
            }
          }}
        />
        <button type="submit" className="nx-btn nx-btn-primary" disabled={session.busy || !session.draft.trim()}>
          Send
        </button>
      </form>
      <p className="nx-ai-note">
        {owner
          ? 'Website changes stay in the draft until you save or publish. Emails and private notes are never shared.'
          : 'Answers stay within this Front Desk. Website changes are for the owner.'}
      </p>
    </div>
  )
}
