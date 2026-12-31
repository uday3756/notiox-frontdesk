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
import { useBin } from '~/components/BinProvider'
import { useDesk } from '~/components/DeskProvider'
import { useFrontdeskFeatures } from '~/components/FeaturesProvider'
import {
  emailBodyHtml,
  turnForModel,
  answerToShare,
  saysUndo,
  type ActionCard,
  type AssistantAction,
  type AssistantLink,
  type AssistantReply,
  type AssistantStep,
} from '~/lib/assistant-actions'
import { packChatForTransport } from '~/lib/assistant-context-window'
import type { UploadedMedia } from '~/lib/media-files'
import { uploadMedia, type UploadProgress } from '~/lib/media-upload'
import { binTitle, putPartBack, removedSiteParts } from '~/lib/bin'
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { EMAIL_DRAFT_EVENT, EMAIL_TEMPLATE_STORAGE_KEY } from '~/lib/email-html'
import { ideaDraftKey, loadOfferingDraft, saveOfferingDraft, type KeptIdea } from '~/lib/offering-draft'
import { fullIdea, ideaToSave } from '~/lib/offering-idea'
import { getAccessToken } from '~/lib/session'
import { siteFingerprint, type SiteConfig } from '~/lib/site-config'
import { applyLiveSiteDraft, liveSiteDraft, liveSiteFocus } from '~/lib/site-draft-bridge'
import { runAssistantAction } from '~/server/assistant-actions'
import { askAssistant } from '~/server/insights'
import { discardMediaUpload } from '~/server/storefront-media'

export const MAX_FILES = 4

/** A photo or video in the message box, on its way to storage or there already. */
export type AttachedFile = {
  id: string
  name: string
  progress: UploadProgress | null
  media?: UploadedMedia
  error?: string
}

export type ChatTurn = {
  role: 'user' | 'assistant'
  content: string
  cards?: ActionCard[]
  choices?: string[]
  link?: AssistantLink
  /** Photos and videos the owner sent with this message. */
  files?: UploadedMedia[]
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
  files: AttachedFile[]
  setDraft: (value: string) => void
  attach: (files: Iterable<File>) => void
  detach: (id: string) => void
  setPanelOpen: (open: boolean) => void
  /** A place on the page that holds the panel, instead of it floating over the page. */
  dock: HTMLElement | null
  setDock: (place: HTMLElement | null) => void
  setHistoryOpen: (open: boolean) => void
  ask: (text: string, screen?: string) => void
  retry: (screen?: string) => void
  stop: () => void
  startNewChat: () => void
  openChat: (id: string) => void
  /** The owner said yes to a card. */
  approve: (card: ActionCard) => void
  decline: (card: ActionCard) => void
  /** The owner chose another place, or described the photo, on its card. */
  adjust: (card: ActionCard, change: { place?: string; alt?: string }) => void
  /** Brings back what a card deleted. */
  undo: (card: ActionCard) => void
  /** Opens a finished card again, to put the file somewhere else. */
  moveIt: (card: ActionCard) => void
  /** Opens a suggested offering in the form instead of creating it as it is. */
  editFirst: (card: ActionCard) => void
}

const AssistantSessionContext = createContext<AssistantSessionValue | null>(null)

/** These change the website, so an open builder has to hear about them. */
const SITE_ACTIONS = new Set<AssistantAction['kind']>(['edit-site', 'place-media', 'bring-back'])

const EMPTY: Store = { activeId: '', chats: [] }

function storageKey(userId: string, role: string) {
  return `nx-assistant:${userId}:${role}`
}

function chatTitle(turns: ChatTurn[]) {
  const first = turns.find((turn) => turn.role === 'user')?.content.trim() || 'Chat'
  return first.length > 48 ? `${first.slice(0, 48)}…` : first
}

const actionName = (card: ActionCard) => (card.action.kind === 'share-offering' ? card.action.title : '')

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
        : card.undoing
          ? { ...card, undoing: false }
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
  const bin = useBin()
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
  const [dock, setDock] = useState<HTMLElement | null>(null)
  const storeRef = useRef<Store>(EMPTY)
  const keyRef = useRef('')
  const panelRef = useRef(false)
  /** The question being answered. Anything that arrives for an older one is ignored. */
  const request = useRef<AbortController | null>(null)
  const running = useRef(new Set<string>())
  const [files, setFiles] = useState<AttachedFile[]>([])
  const filesRef = useRef<AttachedFile[]>([])
  const uploads = useRef(new Map<string, AbortController>())

  const changeFiles = useCallback((next: AttachedFile[]) => {
    filesRef.current = next
    setFiles(next)
  }, [])

  const dropFiles = useCallback(() => {
    uploads.current.forEach((upload) => upload.abort())
    uploads.current.clear()
    changeFiles([])
  }, [changeFiles])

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
    dropFiles()
    setDraft('')
    setError(null)
    setStopped(false)
    keyRef.current = key
    commit(readStore(key))
  }, [key, commit, letGo, dropFiles])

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
        const focus = liveSiteFocus()
        const sentFiles = [...history].reverse().find((t) => t.files?.length)?.files
        const packed = packChatForTransport(history.map((t) => ({ role: t.role, content: turnForModel(t) })))
        const events = await askAssistant({
          data: {
            accessToken,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(screen ? { screen } : {}),
            ...(live ? { site: live } : {}),
            ...(focus ? { focus } : {}),
            ...(sentFiles ? { files: sentFiles, filesAreNew: Boolean(history.at(-1)?.files) } : {}),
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

  const attach = useCallback(
    (picked: Iterable<File>) => {
      if (!canUseAssistant(desk.role)) return
      const room = MAX_FILES - filesRef.current.length
      const all = [...picked]
      setError(all.length > room ? `You can send ${MAX_FILES} files at a time. I left the rest out.` : null)
      for (const file of all.slice(0, Math.max(0, room))) {
        const id = crypto.randomUUID()
        const upload = new AbortController()
        uploads.current.set(id, upload)
        const update = (change: Partial<AttachedFile>) =>
          changeFiles(filesRef.current.map((f) => (f.id === id ? { ...f, ...change } : f)))
        changeFiles([...filesRef.current, { id, name: file.name || 'Photo', progress: { stage: 'preparing', part: 0 } }])
        void uploadMedia(file, { signal: upload.signal, onProgress: (progress) => update({ progress }) })
          .then((media) => update({ media, progress: null }))
          .catch((e) => {
            if (!upload.signal.aborted) {
              update({ progress: null, error: e instanceof Error ? e.message : 'The file did not upload. Try again.' })
            }
          })
          .finally(() => uploads.current.delete(id))
      }
    },
    [changeFiles, desk.role],
  )

  const detach = useCallback(
    (id: string) => {
      const file = filesRef.current.find((f) => f.id === id)
      uploads.current.get(id)?.abort()
      changeFiles(filesRef.current.filter((f) => f.id !== id))
      const path = file?.media?.path
      if (path) {
        void getAccessToken()
          .then((token) => discardMediaUpload({ data: { accessToken: token || undefined, path } }))
          // It was never used anywhere, so a leftover file does no harm.
          .catch(() => undefined)
      }
    },
    [changeFiles],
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
    if (request.current) return
    setDraft('')
    dropFiles()
    switchTo(`chat-${Date.now()}`)
  }, [switchTo, dropFiles])

  const updateCard = useCallback(
    (id: string, change: Partial<ActionCard>) =>
      commit(mapCards(storeRef.current, (card) => (card.id === id ? { ...card, ...change } : card))),
    [commit],
  )

  /** Puts the next question under the card it came from. */
  const addCardAfter = useCallback(
    (id: string, action: AssistantAction) => {
      const next: ActionCard = { id: crypto.randomUUID(), action, status: 'waiting' }
      const { chats } = storeRef.current
      const withNext = (turn: ChatTurn) =>
        turn.cards?.some((c) => c.id === id) ? { ...turn, cards: turn.cards.flatMap((c) => (c.id === id ? [c, next] : [c])) } : turn
      commit({ ...storeRef.current, chats: chats.map((chat) => ({ ...chat, turns: chat.turns.map(withNext) })) })
      if (!panelRef.current) setUnread(true)
    },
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

      if (action.kind === 'share-offering' && !action.to) return
      running.current.add(id)
      updateCard(id, { action, status: 'running', note: undefined })
      const account = keyRef.current
      void (async () => {
        try {
          const accessToken = (await getAccessToken()) || undefined
          const live = SITE_ACTIONS.has(action.kind) ? liveSiteDraft() : null
          const from = action.kind === 'place-media' ? card.placed : undefined
          const asked =
            action.kind === 'share-offering'
              ? { ...action, to: action.to! }
              : action.kind === 'create-offering'
                ? { ...action, offering: ideaToSave(action.offering) }
                : action
          const result = await runAssistantAction({
            data: { accessToken, action: asked, ...(live ? { site: live } : {}), ...(from ? { from } : {}) },
          })
          if (keyRef.current !== account) return
          if (result.site) {
            if (siteFingerprint(liveSiteDraft()) !== siteFingerprint(live)) {
              updateCard(id, { status: 'failed', note: 'The draft changed while I worked, so I left it alone. Try again.' })
              return
            }
            const next = result.site as SiteConfig
            applyLiveSiteDraft(next)
            const gone = live ? removedSiteParts(live, next) : []
            if (gone.length) {
              bin.offerUndo(`${gone.map((part) => `“${binTitle(part)}”`).join(' and ')} ${gone.length === 1 ? 'is' : 'are'} deleted from your draft.`, () => {
                const now = liveSiteDraft()
                if (!now) throw new Error('The draft is not open any more. What you had saved is still there.')
                applyLiveSiteDraft(gone.reduce((site, part) => putPartBack(site, part, true)?.site ?? site, now))
                return gone.length === 1 ? 'It is back.' : 'They are back.'
              })
            }
          }
          updateCard(id, { status: result.ok ? 'done' : 'failed', note: result.note, link: result.link, url: result.url, binned: result.binned, ...(result.placed ? { placed: result.placed } : {}) })
          if (!result.ok) return
          if (result.next) addCardAfter(id, result.next)
          if (SITE_ACTIONS.has(action.kind) && !result.site) window.dispatchEvent(new Event('nx-storefront-reload'))
          if (action.kind !== 'edit-site') window.dispatchEvent(new Event('nx-offerings-changed'))
        } catch (e) {
          if (keyRef.current === account) {
            updateCard(id, { status: 'failed', note: e instanceof Error ? e.message : 'It did not work. Try again.' })
          }
        } finally {
          running.current.delete(id)
        }
      })()
    },
    [addCardAfter, bin, desk.role, navigate, updateCard],
  )

  const undo = useCallback(
    (card: ActionCard) => {
      const { id, binned } = card
      if (!canUseAssistant(desk.role) || !binned?.length || running.current.has(id)) return
      running.current.add(id)
      updateCard(id, { undoing: true })
      const account = keyRef.current
      void (async () => {
        const notes: string[] = []
        let left = binned
        try {
          for (const binId of binned) {
            notes.push((await bin.bringBack(binId)).note)
            left = left.filter((x) => x !== binId)
          }
          if (keyRef.current === account) updateCard(id, { status: 'undone', undoing: false, binned: [], note: notes.join(' ') })
        } catch (e) {
          notes.push(e instanceof Error ? e.message : 'It did not come back. Look in the Bin.')
          if (keyRef.current === account) updateCard(id, { undoing: false, binned: left, note: notes.join(' ') })
        } finally {
          running.current.delete(id)
        }
      })()
    },
    [bin, desk.role, updateCard],
  )

  const decline = useCallback(
    (card: ActionCard) => {
      if (running.current.has(card.id)) return
      if (card.placed) updateCard(card.id, { status: 'done', note: 'Left where it was.' })
      else {
        const asked = card.action.kind === 'share-offering' && !card.action.to
        updateCard(card.id, {
          status: 'declined',
          note: asked ? `“${actionName(card)}” stays a draft. Ask me any time to make it public.` : 'Left as it is.',
        })
      }
    },
    [updateCard],
  )

  const ask = useCallback(
    (text: string, screen?: string) => {
      if (!canUseAssistant(desk.role)) {
        setError(ASSISTANT_OWNER_ONLY)
        return
      }
      if (request.current) return
      const attached = filesRef.current
      // Still uploading, or one failed: the owner sees which on the file itself.
      if (attached.some((f) => !f.media)) return
      const sent = attached.map((f) => f.media!)
      const q = text.trim() || (sent.length ? `Put ${sent.length > 1 ? 'these' : 'this'} where it fits best.` : '')
      if (!q) return
      const { activeId, chats } = storeRef.current
      const id = activeId || `chat-${Date.now()}`
      const history: ChatTurn[] = [
        ...(chats.find((chat) => chat.id === id)?.turns ?? []),
        { role: 'user', content: q, ...(sent.length ? { files: sent } : {}) },
      ]
      setDraft('')
      changeFiles([])
      const asked = history.at(-2)?.cards?.find(
        (c) => c.status === 'waiting' && c.action.kind === 'share-offering' && !c.action.to,
      )
      const said = asked && !sent.length ? answerToShare(q) : null
      if (asked?.action.kind === 'share-offering' && said) {
        // “Yes” or “private” answers the question on the card, so the card moves down to the answer.
        const before = history.map((t) => (t.cards?.includes(asked) ? { ...t, cards: t.cards.filter((c) => c !== asked) } : t))
        saveTurns(id, [...before, { role: 'assistant', content: said === 'skip' ? 'No problem.' : 'On it.', cards: [asked] }])
        if (said === 'skip') decline(asked)
        else approve({ ...asked, action: { ...asked.action, to: said } })
        return
      }
      const deleted = !sent.length && saysUndo(q) ? [...(history.at(-2)?.cards ?? [])].reverse().find((c) => c.status === 'done' && c.binned?.length) : undefined
      if (deleted) {
        const before = history.map((t) => (t.cards?.includes(deleted) ? { ...t, cards: t.cards.filter((c) => c !== deleted) } : t))
        saveTurns(id, [...before, { role: 'assistant', content: 'On it.', cards: [deleted] }])
        undo(deleted)
        return
      }
      saveTurns(id, history)
      void send(id, history, screen)
    },
    [approve, changeFiles, decline, desk.role, saveTurns, send, undo],
  )

  const adjust = useCallback(
    (card: ActionCard, change: { place?: string; alt?: string }) => {
      if (card.action.kind === 'place-media' && !running.current.has(card.id)) {
        updateCard(card.id, { action: { ...card.action, ...change, ...(change.place ? { why: '' } : {}) } })
      }
    },
    [updateCard],
  )

  const moveIt = useCallback((card: ActionCard) => updateCard(card.id, { status: 'waiting', note: undefined }), [updateCard])

  const editFirst = useCallback(
    (card: ActionCard) => {
      if (card.action.kind !== 'create-offering' || running.current.has(card.id)) return
      const draftKey = ideaDraftKey(userId)
      if (loadOfferingDraft<KeptIdea>(draftKey, '')?.idea) {
        updateCard(card.id, { note: 'You are already checking an offering on the Offerings page. Save or discard that one first.' })
        return
      }
      const { offering, guessed = [] } = card.action
      saveOfferingDraft<KeptIdea>(draftKey, '', { id: crypto.randomUUID(), words: '', idea: fullIdea(offering), guessed, note: '' })
      updateCard(card.id, { status: 'opened', note: 'Opened in Offerings. Save it there when it is right. It stays a draft until you say who can see it.' })
      void navigate({ to: '/offerings', search: { do: 'create-offering' } })
    },
    [navigate, updateCard, userId],
  )

  const value = useMemo(
    () => ({
      turns,
      draft,
      files,
      attach,
      detach,
      adjust,
      undo,
      moveIt,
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
      dock,
      setDock,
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
    [turns, draft, files, attach, detach, adjust, undo, moveIt, busy, steps, stopped, error, unread, panelOpen, dock, historyOpen, store.chats, setPanelOpen, ask, retry, stop, startNewChat, switchTo, approve, decline, editFirst],
  )

  return <AssistantSessionContext.Provider value={value}>{children}</AssistantSessionContext.Provider>
}

export function useAssistantSession() {
  const value = useContext(AssistantSessionContext)
  if (!value) throw new Error('Assistant session is missing')
  return value
}
