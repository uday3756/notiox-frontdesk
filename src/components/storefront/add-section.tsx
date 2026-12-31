import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Icon, IconBtn } from '~/components/storefront/bits'
import { PreviewFrame } from '~/components/storefront/preview'
import { useVoice } from '~/components/useVoice'
import { SpeakButton, VoiceBar } from '~/components/VoiceControls'
import { getAccessToken } from '~/lib/session'
import { SECTION_HINTS, SECTION_LABELS, defaultSection, type Section, type SectionType, type SiteConfig } from '~/lib/site-config'
import { matchSections, nearSections } from '~/lib/site-ideas'
import { makeSiteSection } from '~/server/site-ideas'

const EXAMPLES = ['Three reasons parents choose us', 'How the first visit works, in 4 steps', 'A short “About me” with space for my photo']

/** Asks for a section. Null when there was nothing in the words to make. */
export async function askForSection(words: string, site: SiteConfig, page: string, not?: Section): Promise<{ section: Section; note: string } | null> {
  const accessToken = (await getAccessToken()) || undefined
  const made = await makeSiteSection({ data: { accessToken, words, site, page, ...(not ? { not } : {}) } })
  return made.found ? { section: made.section, note: made.note } : null
}

/** One box to find a kind of section in, or to say in a sentence what it should be. */
export function AddSection({
  site,
  page,
  where,
  url,
  canAsk,
  onAdd,
  onMade,
  onClose,
}: {
  site: SiteConfig
  page: string
  /** Where it will go, in words. */
  where: string
  url: string
  canAsk: boolean
  onAdd: (type: SectionType) => void
  onMade: (made: { section: Section; note: string; words: string }) => void
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [words, setWords] = useState('')
  const [shown, setShown] = useState<SectionType>('hero')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const asked = useRef(0)
  const stop = useCallback(() => {
    asked.current++
    setBusy(false)
  }, [])
  const voice = useVoice(
    useCallback((heard: string) => {
      setWords((now) => [now.trim(), heard].filter(Boolean).join(' ').slice(0, 600))
      box.current?.focus()
    }, []),
  )
  const { cancel: stopVoice } = voice

  useEffect(() => {
    dialog.current?.showModal()
    // On a phone the keyboard would cover the list before the owner has seen it.
    if (window.matchMedia('(hover: hover)').matches) box.current?.focus()
    return () => {
      asked.current++
      stopVoice()
    }
  }, [stopVoice])

  const found = matchSections(words)
  const say = words.trim()
  // A sentence is for the AI. What comes close is still there to start from.
  const near = found.length ? found : nearSections(words)
  const best = say ? near[0] : undefined
  useEffect(() => {
    if (best) setShown(best)
  }, [best])

  const make = async () => {
    if (!say || busy || !canAsk) return
    const turn = ++asked.current
    setBusy(true)
    setProblem('')
    try {
      const made = await askForSection(say, site, page)
      if (turn !== asked.current) return
      if (made) return onMade({ ...made, words: say })
      setProblem('Tell me what the section should say or show, for example “How the first visit works, in 4 steps”.')
    } catch (e) {
      if (turn === asked.current) setProblem(e instanceof Error ? e.message : 'That did not work. Try again.')
    }
    if (turn === asked.current) setBusy(false)
  }

  // One page with only this section on it, in the owner's own colours.
  const type = useDeferredValue(shown)
  const picture = useMemo(() => {
    const section = defaultSection(type, 'picture')
    return { ...site, popup: undefined, pages: site.pages.map((p) => (p.slug === page ? { ...p, sections: [section] } : p)) }
  }, [site, page, type])

  return (
    <dialog
      ref={dialog}
      className="nx-sb-dialog"
      aria-labelledby="nx-sb-add-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close()
      }}
    >
      <div className="nx-sb-dialog-in">
        <header>
          <div>
            <h2 id="nx-sb-add-title">Add a section</h2>
            <p>{where}</p>
          </div>
          <IconBtn icon="close" label="Close" onClick={() => dialog.current?.close()} />
        </header>

        <div className="nx-sb-dialog-body">
          <div className="nx-sb-find">
            <form
              className="nx-sb-say"
              onSubmit={(e) => {
                e.preventDefault()
                if (found.length && say) onAdd(found[0]!)
                else void make()
              }}
            >
              <label htmlFor="nx-sb-words">{canAsk ? 'Search, or say what you want in your own words' : 'Search'}</label>
              <textarea
                id="nx-sb-words"
                ref={box}
                rows={2}
                maxLength={600}
                placeholder={canAsk ? 'For example: how the first visit works, in 4 steps' : 'For example: steps'}
                value={words}
                disabled={busy}
                onChange={(e) => {
                  setWords(e.target.value)
                  setProblem('')
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    e.currentTarget.form?.requestSubmit()
                  }
                }}
              />
              {canAsk ? (
                voice.state !== 'idle' ? (
                  <VoiceBar voice={voice} />
                ) : (
                  <div className="nx-sb-say-tools">
                    <SpeakButton voice={voice} disabled={busy} />
                    {busy ? (
                      <button type="button" className="nx-btn nx-btn-ghost" onClick={stop}>
                        Stop
                      </button>
                    ) : (
                      <button type="button" className="nx-btn nx-btn-primary" disabled={!say} onClick={() => void make()}>
                        Make it for me
                      </button>
                    )}
                  </div>
                )
              ) : null}
              {voice.error ? <p role="alert">{voice.error}</p> : null}
              {problem ? <p role="alert">{problem}</p> : null}
            </form>

            {busy ? (
              <div className="nx-sb-making" role="status">
                <img src="/dolphin/thinking.webp" alt="" width={84} height={84} />
                <p>
                  <strong>Making your section…</strong>
                  It goes into your draft. Visitors see it only after you publish.
                </p>
              </div>
            ) : (
              <>
                {canAsk && !say ? (
                  <div className="nx-sb-examples" role="group" aria-label="Things to ask for">
                    {EXAMPLES.map((example) => (
                      <button
                        key={example}
                        type="button"
                        onClick={() => {
                          setWords(example)
                          box.current?.focus()
                        }}
                      >
                        {example}
                      </button>
                    ))}
                  </div>
                ) : null}
                {found.length ? null : (
                  <p className="nx-sb-hint">
                    {canAsk ? 'Press “Make it for me” and I will write it.' : 'No section by that name.'}
                    {near.length ? ' Or start from a ready-made one:' : ''}
                  </p>
                )}
                {near.length ? (
                  <ul className="nx-sb-kinds" aria-label="Kinds of section">
                    {near.map((kind) => (
                      <li key={kind}>
                        <button type="button" data-shown={shown === kind || undefined} onPointerEnter={() => setShown(kind)} onFocus={() => setShown(kind)} onClick={() => onAdd(kind)}>
                          <strong>{SECTION_LABELS[kind]}</strong>
                          <span>{SECTION_HINTS[kind]}</span>
                          <Icon name="plus" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            )}
          </div>

          <div className="nx-sb-picture" aria-hidden>
            <strong>{near.length ? SECTION_LABELS[shown] : 'Something new'}</strong>
            {near.length ? null : (
              <div className="nx-sb-unseen">
                <img src="/dolphin/calm.png" alt="" width={120} height={120} />
                <p>{canAsk ? 'I write it from your words and put it on your page. Then you choose to keep it, or not.' : 'Try another word.'}</p>
              </div>
            )}
            <PreviewFrame
              url={url}
              savedKey={0}
              px={1280}
              title="Picture of the section"
              shown={{ site: picture, page, mode: 'picture', pick: null, names: {}, seek: 0 }}
            >
              {(follows) => (follows ? null : <div className="nx-sb-frame-wait"><p>{follows === null ? 'Drawing it…' : SECTION_HINTS[shown]}</p></div>)}
            </PreviewFrame>
          </div>
        </div>
      </div>
    </dialog>
  )
}
