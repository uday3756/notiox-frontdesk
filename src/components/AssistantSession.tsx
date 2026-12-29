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
import { ASSISTANT_OWNER_ONLY, canUseAssistant } from '~/lib/desk'
import { assistantTaskFor } from '~/lib/assistant-task'
import { applyLiveSiteDraft, liveSiteDraft } from '~/lib/site-draft-bridge'
import { getAccessToken } from '~/lib/session'
import type { SiteConfig } from '~/lib/site-config'
import { assistantBubbleText } from '~/lib/assistant-reply'
import { packChatForTransport, previewChatContextWindow } from '~/lib/assistant-context-window'
import { askAssistant } from '~/server/insights'

export type ChatTurn = { role: 'user' | 'assistant'; content: string; model?: string }

export type SavedChat = {
  id: string
  title: string
  updatedAt: number
  turns: ChatTurn[]
}

export type AssistantContextStats = {
  inWindow: number
  summarized: number
  total: number
  summaryIncluded: boolean
}

type AssistantSessionValue = {
  turns: ChatTurn[]
  contextStats: AssistantContextStats | null
  draft: string
  busy: boolean
  error: string | null
  taskLabel: string | null
  panelOpen: boolean
  historyOpen: boolean
  chats: SavedChat[]
  setDraft: (value: string) => void
  setPanelOpen: (open: boolean) => void
  setHistoryOpen: (open: boolean) => void
  ask: (text: string) => void
  retry: () => void
  startNewChat: () => void
  openChat: (id: string) => void
}

const AssistantSessionContext = createContext<AssistantSessionValue | null>(null)

function storageKey(userId: string, role: string) {
  return `nx-assistant:${userId}:${role}`
}

function chatTitle(turns: ChatTurn[]) {
  const first = turns.find((turn) => turn.role === 'user')?.content.trim() || 'Chat'
  return first.length > 48 ? `${first.slice(0, 48)}…` : first
}

function readStore(key: string): { activeId: string; chats: SavedChat[] } | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { activeId?: string; chats?: SavedChat[] }
    if (!Array.isArray(parsed.chats)) return null
    return { activeId: parsed.activeId || parsed.chats[0]?.id || '', chats: parsed.chats.slice(0, 20) }
  } catch {
    return null
  }
}

function writeStore(key: string, activeId: string, chats: SavedChat[]) {
  window.localStorage.setItem(key, JSON.stringify({ activeId, chats: chats.slice(0, 20) }))
}

export function AssistantSessionProvider({ children }: { children: ReactNode }) {
  const desk = useDesk()
  const features = useFrontdeskFeatures()
  const navigate = useNavigate()
  const userId = features.status === 'ready' ? features.session.userId : ''
  const role = desk.role || ''
  const key = userId && role ? storageKey(userId, role) : ''

  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [taskLabel, setTaskLabel] = useState<string | null>(null)
  const [panelOpen, setPanelOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [chats, setChats] = useState<SavedChat[]>([])
  const [activeId, setActiveId] = useState('')
  const [contextStats, setContextStats] = useState<AssistantContextStats | null>(null)
  const loadedKey = useRef('')

  useEffect(() => {
    if (!turns.length) {
      setContextStats(null)
      return
    }
    const window = previewChatContextWindow(turns)
    setContextStats({
      inWindow: window.recentTurnCount,
      summarized: window.summarizedTurnCount,
      total: window.totalTurnCount,
      summaryIncluded: window.summaryIncluded,
    })
  }, [turns])

  useEffect(() => {
    if (!key || loadedKey.current === key) return
    loadedKey.current = key
    const stored = readStore(key)
    if (!stored) {
      setChats([])
      setActiveId('')
      setTurns([])
      return
    }
    const active = stored.chats.find((chat) => chat.id === stored.activeId) || stored.chats[0]
    setChats(stored.chats)
    setActiveId(active?.id || '')
    setTurns(active?.turns || [])
  }, [key])

  const persist = useCallback(
    (nextTurns: ChatTurn[], nextChats: SavedChat[], nextActive: string) => {
      if (!key) return
      writeStore(key, nextActive, nextChats)
    },
    [key],
  )

  const remember = useCallback(
    (nextTurns: ChatTurn[]) => {
      setTurns(nextTurns)
      if (!nextTurns.length) return
      const id = activeId || `chat-${Date.now()}`
      const saved: SavedChat = { id, title: chatTitle(nextTurns), updatedAt: Date.now(), turns: nextTurns }
      setActiveId(id)
      setChats((current) => {
        const next = [saved, ...current.filter((chat) => chat.id !== id)].slice(0, 20)
        persist(nextTurns, next, id)
        return next
      })
    },
    [activeId, persist],
  )

  const send = useCallback(
    async (history: ChatTurn[]) => {
      if (!canUseAssistant(desk.role)) {
        setError(ASSISTANT_OWNER_ONLY)
        return
      }
      const owner = desk.role === 'owner'
      const lastAsk = history[history.length - 1]?.content || ''
      const task = assistantTaskFor(lastAsk, owner)
      setBusy(true)
      setError(null)
      setHistoryOpen(false)
      if (task) {
        setTaskLabel(task.label)
        setPanelOpen(true)
        if (task.kind === 'offering') {
          void navigate({ to: '/offerings', search: { do: 'create-offering' } })
        } else {
          void navigate({ to: '/storefront' })
        }
      }
      try {
        const accessToken = (await getAccessToken()) || undefined
        const live = owner ? liveSiteDraft() : null
        const packed = packChatForTransport(history)
        const res = await askAssistant({
          data: {
            accessToken,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            allowSiteEdits: owner,
            ...(live ? { site: live } : {}),
            messages: packed.messages,
            ...(packed.priorContext ? { priorContext: packed.priorContext } : {}),
            chatTurnCount: packed.totalTurnCount,
          },
        })
        if (res.site && live) applyLiveSiteDraft(res.site as SiteConfig)
        if (res.siteSaved) window.dispatchEvent(new Event('nx-storefront-reload'))
        if (res.createdOffering) {
          window.dispatchEvent(new Event('nx-offerings-changed'))
          void navigate({ to: '/offerings', search: { focus: res.createdOffering.id } })
        }
        if (res.context) setContextStats(res.context)
        remember([
          ...history,
          { role: 'assistant', content: assistantBubbleText(res.reply, res.siteNote), model: res.model },
        ])
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The assistant could not answer')
      } finally {
        setBusy(false)
        setTaskLabel(null)
      }
    },
    [desk.role, navigate, remember],
  )

  const ask = useCallback(
    (text: string) => {
      if (!canUseAssistant(desk.role)) {
        setError(ASSISTANT_OWNER_ONLY)
        return
      }
      const q = text.trim()
      if (!q || busy) return
      const history = [...turns, { role: 'user' as const, content: q }]
      remember(history)
      setDraft('')
      void send(history)
    },
    [busy, desk.role, remember, send, turns],
  )

  const retry = useCallback(() => {
    if (busy || turns.length === 0) return
    void send(turns)
  }, [busy, send, turns])

  const startNewChat = useCallback(() => {
    if (busy) return
    setTurns([])
    setError(null)
    setDraft('')
    setHistoryOpen(false)
    const id = `chat-${Date.now()}`
    setActiveId(id)
    if (key) writeStore(key, id, chats)
  }, [busy, chats, key])

  const openChat = useCallback(
    (id: string) => {
      const chat = chats.find((item) => item.id === id)
      if (!chat || busy) return
      setActiveId(chat.id)
      setTurns(chat.turns)
      setError(null)
      setHistoryOpen(false)
      if (key) writeStore(key, chat.id, chats)
    },
    [busy, chats, key],
  )

  const value = useMemo(
    () => ({
      turns,
      contextStats,
      draft,
      busy,
      error,
      taskLabel,
      panelOpen,
      historyOpen,
      chats,
      setDraft,
      setPanelOpen,
      setHistoryOpen,
      ask,
      retry,
      startNewChat,
      openChat,
    }),
    [turns, contextStats, draft, busy, error, taskLabel, panelOpen, historyOpen, chats, ask, retry, startNewChat, openChat],
  )

  return <AssistantSessionContext.Provider value={value}>{children}</AssistantSessionContext.Provider>
}

export function useAssistantSession() {
  const value = useContext(AssistantSessionContext)
  if (!value) throw new Error('Assistant session is missing')
  return value
}
