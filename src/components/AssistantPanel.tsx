import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AssistantCard, AssistantLinkButton, FileThumb } from '~/components/AssistantCard'
import { MAX_FILES, useAssistantSession, type ChatTurn } from '~/components/AssistantSession'
import { useVoice } from '~/components/useVoice'
import { ASSISTANT_STEPS, suggestionsFor } from '~/lib/assistant-actions'
import { MEDIA_PICK } from '~/lib/media-files'
import { progressWords } from '~/lib/media-upload'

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
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const draft = useRef(session.draft)
  draft.current = session.draft
  const { setDraft } = session
  const voice = useVoice(
    useCallback(
      (heard: string) => {
        setDraft([draft.current.trim(), heard].filter(Boolean).join(' ').slice(0, 4000))
        input.current?.focus()
      },
      [setDraft],
    ),
  )
  const { cancel: stopVoice } = voice
  useEffect(() => {
    if (!panelOpen) stopVoice()
  }, [panelOpen, stopVoice])

  // Only move focus when Ask opened it, not when a page change draws it again.
  useEffect(() => {
    if (panelOpen && document.activeElement?.closest('[data-ask]')) panel.current?.focus()
  }, [panelOpen])

  useEffect(() => {
    const el = log.current
    if (el) el.scrollTop = el.scrollHeight
  }, [turns.length, turns.at(-1)?.cards?.length, steps.length, busy, session.error, session.stopped, historyOpen, panelOpen])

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
  const { files } = session
  const notReady = files.some((f) => !f.media)
  const recording = voice.state !== 'idle'
  const unanswered = !busy && !session.error && last?.role === 'user'
  const waiting = last?.cards?.some((c) => c.status !== 'done' && c.status !== 'declined' && c.status !== 'opened')

  return (
    <section
      ref={panel}
      className="nx-ai-panel"
      aria-label="AI assistant"
      tabIndex={-1}
      data-over={over || undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        setOver(false)
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        session.attach(e.dataTransfer.files)
      }}
    >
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
              <p>Pick a job, type, speak, or send a photo or video. Nothing happens until you say yes.</p>
            </div>
          ) : null}

          {turns.map((turn, index) =>
            turn.role === 'user' ? (
              <div key={index} className="nx-ai-said">
                {turn.files ? (
                  <span className="nx-ai-sent-files">
                    {turn.files.map((f) => (
                      <FileThumb key={f.url} media={f} />
                    ))}
                  </span>
                ) : null}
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
        {files.length ? (
          <ul className="nx-ai-files" aria-label="Attached">
            {files.map((f) => (
              <li key={f.id} data-error={f.error ? true : undefined}>
                {f.media ? <FileThumb media={f.media} /> : <span className="nx-ai-thumb" aria-hidden />}
                <span className="nx-ai-file-words">
                  <strong>{f.name}</strong>
                  <span>{f.error ?? (f.progress ? progressWords(f.progress) : 'Ready')}</span>
                </span>
                <IconButton label={`Take out ${f.name}`} onClick={() => session.detach(f.id)}>
                  <path d="m7 7 10 10M17 7 7 17" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={input}
          rows={1}
          placeholder="Ask, or say what to change"
          aria-label="Message the assistant"
          value={session.draft}
          maxLength={4000}
          onChange={(e) => session.setDraft(e.target.value)}
          onPaste={(e) => {
            // Copied web pages bring text and a picture: then the text is what was meant.
            if (!e.clipboardData.files.length || e.clipboardData.types.includes('text/plain')) return
            e.preventDefault()
            session.attach(e.clipboardData.files)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask(session.draft)
            }
          }}
        />
        {recording ? (
          <div className="nx-ai-voice" role="status">
            <span className="nx-ai-voice-dot" style={{ transform: `scale(${1 + voice.level})` }} aria-hidden />
            <span className="nx-ai-voice-words">
              {voice.state === 'starting'
                ? 'Allow the microphone to start'
                : voice.state === 'writing'
                  ? 'Writing it down…'
                  : `Listening ${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, '0')}`}
            </span>
            {voice.state === 'writing' ? null : (
              <button type="button" className="nx-btn nx-btn-ghost" onClick={voice.cancel}>
                Cancel
              </button>
            )}
            {voice.state === 'listening' ? (
              <button type="button" className="nx-btn nx-btn-primary" onClick={voice.done}>
                Done
              </button>
            ) : null}
          </div>
        ) : (
          <div className="nx-ai-tools">
            <input
              ref={picker}
              type="file"
              hidden
              multiple
              accept={MEDIA_PICK}
              aria-label="Photo or video file"
              onChange={(e) => {
                if (e.target.files) session.attach([...e.target.files])
                e.target.value = ''
              }}
            />
            <IconButton label="Add a photo or video" disabled={files.length >= MAX_FILES} onClick={() => picker.current?.click()}>
              <rect x="3.5" y="5" width="17" height="14" rx="3" />
              <circle cx="9" cy="10" r="1.6" />
              <path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4" />
            </IconButton>
            <IconButton label="Speak" onClick={() => void voice.start()}>
              <rect x="9" y="3.5" width="6" height="11" rx="3" />
              <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
            </IconButton>
            <span className="nx-ai-tools-gap" />
            {busy ? (
              <button type="button" className="nx-btn nx-btn-ghost" onClick={session.stop}>
                Stop
              </button>
            ) : (
              <button
                type="submit"
                className="nx-ai-send"
                aria-label="Send"
                disabled={notReady || (!session.draft.trim() && !files.length)}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 19V5M6 11l6-6 6 6" />
                </svg>
              </button>
            )}
          </div>
        )}
      </form>
      {voice.error ? (
        <div className="nx-ai-error" role="alert">
          <span>{voice.error}</span>
          <button type="button" className="nx-btn nx-btn-ghost" onClick={voice.clearError}>
            OK
          </button>
        </div>
      ) : null}
      <p className="nx-ai-note">
        {recording
          ? 'Your AI provider turns this into text. You read it before you send it.'
          : screen === 'website' ? 'Changes stay in your draft until you publish.'
            : 'Emails and private notes are never shared.'}
      </p>
    </section>
  )
}
