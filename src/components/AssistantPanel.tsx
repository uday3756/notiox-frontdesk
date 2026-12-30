import { useEffect, useRef } from 'react'
import { AssistantChat } from '~/components/AssistantChat'
import { useAssistantSession } from '~/components/AssistantSession'

/** The assistant, opened from Ask. Beside the page on wide screens, over it on small ones. */
export function AssistantPanel() {
  const { panelOpen, setPanelOpen } = useAssistantSession()
  const panel = useRef<HTMLElement>(null)

  // Only move focus when Ask opened it, not when a page change draws it again.
  useEffect(() => {
    if (panelOpen && document.activeElement?.closest('[data-ask]')) panel.current?.focus()
  }, [panelOpen])

  if (!panelOpen) return null

  return (
    <section ref={panel} className="nx-ai-panel" aria-label="AI assistant" tabIndex={-1}>
      <div className="nx-ai-panel-bar">
        <button
          type="button"
          className="nx-btn nx-btn-ghost"
          onClick={() => {
            setPanelOpen(false)
            const asks = [...document.querySelectorAll<HTMLElement>('[data-ask]')]
            asks.find((b) => b.offsetParent)?.focus()
          }}
        >
          Close
        </button>
      </div>
      <AssistantChat compact />
    </section>
  )
}
