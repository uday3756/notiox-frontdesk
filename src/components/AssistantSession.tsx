import { useNavigate } from '@tanstack/react-router'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useDesk } from '~/components/DeskProvider'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import {
  emailBodyHtml,
  turnForModel,
  type ActionCard,
  type AssistantLink,
  type AssistantReply,
  type AssistantStep,
} from '~/lib/assistant-actions'
import { packChatForTransport } from '~/lib/assistant-context-window'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { EMAIL_DRAFT_EVENT, EMAIL_TEMPLATE_STORAGE_KEY } from '~/lib/email-html'
import { clearOfferingDraft, hasOfferingDraft, offeringDraftKey, saveOfferingDraft } from '~/lib/offering-draft'
import { getAccessToken } from '~/lib/session'
import { siteFingerprint, type SiteConfig } from '~/lib/site-config'
import { applyLiveSiteDraft, liveSiteDraft } from '~/lib/site-draft-bridge'
import { runAssistantAction } from '~/server/assistant-actions'
import { askAssistant } from '~/server/insights'

export type ChatTurn = {
  role: 'user' | 'assistant'
  content: string
  cards?: ActionCard[]
  choices?: string[]
  link?: AssistantLink
}

export type SavedChat = {
  id: string
  title: string
  updatedAt: number
  turns: ChatTurn[]
}

type Store = { activeId: string; chats: SavedChat[] }

type AssistantSessionValue = {
  turns: ChatTurn[]
  draft: string
  busy: boolean
  /** Steps the server has reached for this question. The last one is under way. */
  steps: AssistantStep[]
  stopped: boolean
  error: string | null
  /** An answer came while the panel was closed. */
  unread: boolean
  panelOpen: boolean
  historyOpen: boolean
  chats: SavedChat[]
  setDraft: (value: string) => void
  setPanelOpen: (open: boolean) => void
  setHistoryOpen: (open: boolean) => void
  ask: (text: string, screen?: string) => void
  retry: (screen?: string) => void
  stop: () => void
  startNewChat: () => void
  openChat: (id: string) => void
  /** The owner said yes to a card. */
  approve: (card: ActionCard) => void
  decline: (card: ActionCard) => void
  /** Opens a suggested offering in the form instead of creating it as it is. */
  editFirst: (card: ActionCard) => void
}

const AssistantSessionContext = createContext<AssistantSessionValue | null>(null)

const EMPTY: Store = { activeId: '', chats: [] }

function storageKey(userId: string, role: string) {
  return `nx-assistant:${userId}:${role}`
}

function chatTitle(turns: ChatTurn[]) {
  const first = turns.find((turn) => turn.role === 'user')?.content.trim() || 'Chat'
  return first.length > 48 ? `${first.slice(0, 48)}…` : first
}

function mapCards(store: Store, change: (card: ActionCard) => ActionCard): Store {
  return {
    ...store,
    chats: store.chats.map((chat) =>
      chat.turns.some((turn) => turn.cards)
        ? { ...chat, turns: chat.turns.map((turn) => (turn.cards ? { ...turn, cards: turn.cards.map(change) } : turn)) }
        : chat,
    ),
  }
}

function readStore(key: string): Store {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || 'null') as Partial<Store> | null
    if (!parsed || !Array.isArray(parsed.chats)) return EMPTY
    const store = { activeId: parsed.activeId || parsed.chats[0]?.id || '', chats: parsed.chats.slice(0, 20) }
    // The page closed before the answer came back, so nobody knows how it ended.
    return mapCards(store, (card) =>
      card.status === 'running'
        ? { ...card, status: 'failed', note: 'The page closed before I heard back. Check if it is there before you try again.' }
        : card,
    )
  } catch {
    return EMPTY
  }
}

function writeStore(key: string, store: Store) {
  try {
    window.localStorage.setItem(key, JSON.stringify(store))
  } catch {
    /* Storage is full or blocked: the chat still works, it just is not kept. */
  }
}

export function AssistantSessionProvider({ children }: { children: ReactNode }) {
  const desk = useDesk()
  const features = useFrontdeskFeatures()
  const navigate = useNavigate()
  const userId = features.status === 'ready' ? features.session.userId : ''
  const role = desk.role || ''
  const key = userId && role ? storageKey(userId, role) : ''

  const [store, setStore] = useState<Store>(EMPTY)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [steps, setSteps] = useState<AssistantStep[]>([])
  const [stopped, setStopped] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unread, setUnread] = useState(false)
  const [panelOpen, setPanelState] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const storeRef = useRef<Store>(EMPTY)
  const keyRef = useRef('')
  const panelRef = useRef(false)
  /** The question being answered. Anything that arrives for an older one is ignored. */
  const request = useRef<AbortController | null>(null)
  const running = useRef(new Set<string>())

  const commit = useCallback((next: Store) => {
    storeRef.current = next
    setStore(next)
    if (keyRef.current) writeStore(keyRef.current, next)
  }, [])

  const letGo = useCallback(() => {
    request.current?.abort()
    request.current = null
    setBusy(false)
    setSteps([])
  }, [])

  useEffect(() => {
    if (!key || keyRef.current === key) return
    // Another person signed in: their chats, and no late answer to the last person's question.
    letGo()
    setDraft('')
    setError(null)
    setStopped(false)
    keyRef.current = key
    commit(readStore(key))
  }, [key, commit, letGo])

  const turns = useMemo(() => store.chats.find((chat) => chat.id === store.activeId)?.turns ?? [], [store])

  const saveTurns = useCallback(
    (id: string, nextTurns: ChatTurn[]) => {
      const saved: SavedChat = { id, title: chatTitle(nextTurns), updatedAt: Date.now(), turns: nextTurns }
      const { chats } = storeRef.current
      commit({ activeId: id, chats: [saved, ...chats.filter((chat) => chat.id !== id)].slice(0, 20) })
    },
    [commit],
  )

  const setPanelOpen = useCallback((open: boolean) => {
    panelRef.current = open
    setPanelState(open)
    if (open) setUnread(false)
  }, [])

  const send = useCallback(
    async (chatId: string, history: ChatTurn[], screen?: string) => {
      const mine = new AbortController()
      request.current = mine
      setBusy(true)
      setSteps([])
      setError(null)
      setStopped(false)
      setHistoryOpen(false)
      try {
        const accessToken = (await getAccessToken()) || undefined
        const live = liveSiteDraft()
        const packed = packChatForTransport(history.map((t) => ({ role: t.role, content: turnForModel(t) })))
        const events = await askAssistant({
          data: {
            accessToken,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(screen ? { screen } : {}),
            ...(live ? { site: live } : {}),
            messages: packed.messages,
            ...(packed.priorContext ? { priorContext: packed.priorContext } : {}),
            chatTurnCount: packed.totalTurnCount,
          },
          signal: mine.signal,
        })
        let answer: AssistantReply | null = null
        for await (const event of events) {
          if (request.current !== mine) return
          if ('step' in event) setSteps((current) => [...current, event.step])
          else if ('error' in event) throw new Error(event.error)
          else answer = event.reply
        }
        if (request.current !== mine) return
        if (!answer) throw new Error('The answer did not arrive. Try again.')
        saveTurns(chatId, [
          ...history,
          {
            role: 'assistant',
            content: answer.reply,
            ...(answer.actions.length
              ? { cards: answer.actions.map((action) => ({ id: crypto.randomUUID(), action, status: 'waiting' as const })) }
              : {}),
            ...(answer.choices.length ? { choices: answer.choices } : {}),
            ...(answer.link ? { link: answer.link } : {}),
          },
        ])
        if (!panelRef.current) setUnread(true)
      } catch (e) {
        if (request.current === mine) setError(e instanceof Error ? e.message : 'The assistant could not answer')
      } finally {
        if (request.current === mine) letGo()
      }
    },
    [letGo, saveTurns],
  )

  const ask = useCallback(
    (text: string, screen?: string) => {
      if (!canUseAssistant(desk.role)) {
        setError(ASSISTANT_OWNER_ONLY)
        return
      }
      const q = text.trim()
      if (!q || request.current) return
      const { activeId, chats } = storeRef.current
      const id = activeId || `chat-${Date.now()}`
      const history: ChatTurn[] = [
        ...(chats.find((chat) => chat.id === id)?.turns ?? []),
        { role: 'user', content: q },
      ]
      saveTurns(id, history)
      setDraft('')
      void send(id, history, screen)
    },
    [desk.role, saveTurns, send],
  )

  const retry = useCallback(
    (screen?: string) => {
      const chat = storeRef.current.chats.find((item) => item.id === storeRef.current.activeId)
      if (request.current || chat?.turns.at(-1)?.role !== 'user') return
      void send(chat.id, chat.turns, screen)
    },
    [send],
  )

  const stop = useCallback(() => {
    if (!request.current) return
    letGo()
    setStopped(true)
  }, [letGo])

  const switchTo = useCallback(
    (id: string) => {
      if (request.current) return
      setError(null)
      setStopped(false)
      setHistoryOpen(false)
      commit({ ...storeRef.current, activeId: id })
    },
    [commit],
  )

  const startNewChat = useCallback(() => {
    if (!request.current) setDraft('')
    switchTo(`chat-${Date.now()}`)
  }, [switchTo])

  const updateCard = useCallback(
    (id: string, change: Partial<ActionCard>) =>
      commit(mapCards(storeRef.current, (card) => (card.id === id ? { ...card, ...change } : card))),
    [commit],
  )

  const approve = useCallback(
    (card: ActionCard) => {
      const { action, id } = card
      if (!canUseAssistant(desk.role) || running.current.has(id)) return

      if (action.kind === 'draft-email') {
        window.sessionStorage.setItem(
          EMAIL_TEMPLATE_STORAGE_KEY,
          JSON.stringify({
            subject: action.subject,
            bodyHtml: emailBodyHtml(action.body),
            recipientMode: action.everyone ? 'all' : 'selected',
            clientIds: action.clientIds,
          }),
        )
        updateCard(id, { status: 'opened', note: 'Opened in Email. Nothing is sent until you send it there.' })
        window.dispatchEvent(new Event(EMAIL_DRAFT_EVENT))
        void navigate({ to: '/email' })
        return
      }

      running.current.add(id)
      updateCard(id, { status: 'running', note: undefined })
      const account = keyRef.current
      void (async () => {
        try {
          const accessToken = (await getAccessToken()) || undefined
          const live = action.kind === 'edit-site' ? liveSiteDraft() : null
          const result = await runAssistantAction({ data: { accessToken, action, ...(live ? { site: live } : {}) } })
          if (keyRef.current !== account) return
          if (result.site) {
            if (siteFingerprint(liveSiteDraft()) !== siteFingerprint(live)) {
              updateCard(id, { status: 'failed', note: 'The draft changed while I worked, so I left it alone. Try again.' })
              return
            }
            applyLiveSiteDraft(result.site as SiteConfig)
          }
          updateCard(id, { status: result.ok ? 'done' : 'failed', note: result.note, link: result.link })
          if (!result.ok) return
          if (action.kind === 'remove-offering') clearOfferingDraft(offeringDraftKey(userId, action.offeringId))
          if (action.kind === 'edit-site') {
            if (!result.site) window.dispatchEvent(new Event('nx-storefront-reload'))
          } else {
            window.dispatchEvent(new Event('nx-offerings-changed'))
          }
        } catch (e) {
          if (keyRef.current === account) {
            updateCard(id, { status: 'failed', note: e instanceof Error ? e.message : 'It did not work. Try again.' })
          }
        } finally {
          running.current.delete(id)
        }
      })()
    },
    [desk.role, navigate, updateCard, userId],
  )

  const decline = useCallback(
    (card: ActionCard) => {
      if (!running.current.has(card.id)) updateCard(card.id, { status: 'declined', note: 'Left as it is.' })
    },
    [updateCard],
  )

  const editFirst = useCallback(
    (card: ActionCard) => {
      if (card.action.kind !== 'create-offering' || running.current.has(card.id)) return
      const draftKey = offeringDraftKey(userId, null)
      if (hasOfferingDraft(draftKey)) {
        updateCard(card.id, { note: 'You already have an unfinished offering in the form. Finish it or start over there first.' })
        return
      }
      const { offering } = card.action
      saveOfferingDraft(draftKey, '', {
        title: offering.title,
        description: offering.description ?? '',
        kind: offering.kind ?? 'class',
        oneToOne: offering.isOneToOne ?? false,
        mode: offering.mode ?? 'onsite',
        place: offering.place ?? '',
        onlineUrl: offering.onlineUrl ?? '',
        step: 'Title',
        byAssistant: true,
      })
      updateCard(card.id, { status: 'opened', note: 'Opened in the form. Press Create there when it is right.' })
      void navigate({ to: '/offerings', search: { do: 'create-offering' } })
    },
    [navigate, updateCard, userId],
  )

  const value = useMemo(
    () => ({
      turns,
      draft,
      busy,
      steps,
      stopped,
      error,
      unread,
      panelOpen,
      historyOpen,
      chats: store.chats,
      setDraft,
      setPanelOpen,
      setHistoryOpen,
      ask,
      retry,
      stop,
      startNewChat,
      openChat: switchTo,
      approve,
      decline,
      editFirst,
    }),
    [turns, draft, busy, steps, stopped, error, unread, panelOpen, historyOpen, store.chats, setPanelOpen, ask, retry, stop, startNewChat, switchTo, approve, decline, editFirst],
  )

  return <AssistantSessionContext.Provider value={value}>{children}</AssistantSessionContext.Provider>
}

export function useAssistantSession() {
  const value = useContext(AssistantSessionContext)
  if (!value) throw new Error('Assistant session is missing')
  return value
}
