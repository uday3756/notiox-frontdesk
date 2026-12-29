import { useEffect, useRef, useState } from 'react'
import { DolphinMark } from '~/components/DolphinMark'
import { useDesk } from '~/components/DeskProvider'
import { applyLiveSiteDraft, liveSiteDraft } from '~/lib/site-draft-bridge'
import { getAccessToken } from '~/lib/session'
import type { SiteConfig } from '~/lib/site-config'
import { askAssistant } from '~/server/insights'

type ChatTurn = { role: 'user' | 'assistant'; content: string; model?: string }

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
  const owner = desk.role === 'owner'
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns, busy])

  async function send(history: ChatTurn[]) {
    setBusy(true)
    setError(null)
    try {
      const accessToken = (await getAccessToken()) || undefined
      const live = owner ? liveSiteDraft() : null
      const res = await askAssistant({
        data: {
          accessToken,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          allowSiteEdits: owner,
          ...(live ? { site: live } : {}),
          messages: history.map(({ role, content }) => ({ role, content: content.slice(0, 4000) })).slice(-20),
        },
      })
      if (res.site && live) applyLiveSiteDraft(res.site as SiteConfig)
      const note = res.siteNote ? `\n\n${res.siteNote}` : ''
      setTurns([...history, { role: 'assistant', content: `${res.reply}${note}`, model: res.model }])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The assistant could not answer')
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }

  function ask(text: string) {
    const q = text.trim()
    if (!q || busy) return
    const history: ChatTurn[] = [...turns, { role: 'user', content: q }]
    setTurns(history)
    setDraft('')
    void send(history)
  }

  const lastModel = [...turns].reverse().find((t) => t.model)?.model
  const suggestions = owner ? OWNER_SUGGESTIONS : STAFF_SUGGESTIONS

  return (
    <div className={compact ? 'nx-ai nx-ai-compact' : 'nx-ai'} aria-busy={busy}>
      <div className="nx-ai-head">
        <div className="nx-ai-brand">
          <span className="nx-ai-mark">
            <DolphinMark size={26} />
          </span>
          <div>
            <h2 className="nx-panel-title" style={{ margin: 0 }}>
              Assistant
            </h2>
            <p className="nx-panel-muted" style={{ margin: 0 }}>
              {owner
                ? 'Ask about this business, change the website draft, or create an offering.'
                : 'Ask about today’s bookings and the people on this desk.'}
            </p>
          </div>
        </div>
        <div className="nx-ai-head-meta">
          {lastModel ? <span className="nx-ai-model">{lastModel}</span> : null}
          {turns.length > 0 && (
            <button
              type="button"
              className="nx-btn nx-btn-ghost"
              disabled={busy}
              onClick={() => {
                setTurns([])
                setError(null)
                inputRef.current?.focus()
              }}
            >
              New chat
            </button>
          )}
        </div>
      </div>

      <div ref={listRef} className="nx-ai-log" aria-live="polite">
        {turns.length === 0 && !busy ? (
          <div className="nx-ai-empty">
            {suggestions.map((q) => (
              <button key={q} type="button" className="nx-ai-suggest" onClick={() => ask(q)}>
                {q}
              </button>
            ))}
          </div>
        ) : (
          turns.map((t, i) => (
            <div key={i} className={`nx-ai-msg nx-ai-${t.role}`}>
              <div className="nx-ai-bubble">{t.content}</div>
              {t.role === 'assistant' && (
                <button
                  type="button"
                  className="nx-ai-copy"
                  onClick={() => {
                    void navigator.clipboard?.writeText(t.content).then(() => {
                      setCopied(i)
                      window.setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500)
                    })
                  }}
                >
                  {copied === i ? 'Copied' : 'Copy'}
                </button>
              )}
            </div>
          ))
        )}
        {busy && (
          <div className="nx-ai-msg nx-ai-assistant">
            <div className="nx-ai-bubble nx-ai-typing" aria-label="Thinking">
              <span />
              <span />
              <span />
            </div>
          </div>
        )}
        {error && (
          <div className="nx-ai-error" role="alert">
            {error}
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => void send(turns)} disabled={busy}>
              Try again
            </button>
          </div>
        )}
      </div>

      <form
        className="nx-ai-compose"
        onSubmit={(e) => {
          e.preventDefault()
          ask(draft)
        }}
      >
        <textarea
          ref={inputRef}
          className="nx-input"
          rows={2}
          placeholder="Message the assistant…  (Enter to send, Shift+Enter for a new line)"
          aria-label="Message the assistant"
          value={draft}
          maxLength={4000}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask(draft)
            }
          }}
        />
        <button type="submit" className="nx-btn nx-btn-primary" disabled={busy || !draft.trim()}>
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
