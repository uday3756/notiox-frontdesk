import { AssistantChat } from '~/components/AssistantChat'
import { useAssistantSession } from '~/components/AssistantSession'
import { DolphinMark } from '~/components/DolphinMark'
import { useDesk } from '~/components/DeskProvider'
import { canUseAssistant } from '~/lib/desk'

export function FloatingAssistant() {
  const desk = useDesk()
  const session = useAssistantSession()
  if (!canUseAssistant(desk.role)) return null

  return (
    <div className="nx-ai-float">
      {session.panelOpen ? (
        <section className="nx-ai-panel" aria-label="AI assistant">
          <div className="nx-ai-panel-bar">
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => session.setPanelOpen(false)}>
              Close
            </button>
          </div>
          <AssistantChat compact />
        </section>
      ) : null}
      <button
        type="button"
        className="nx-ai-launch"
        aria-expanded={session.panelOpen}
        aria-label={session.panelOpen ? 'Hide assistant' : 'Assistant'}
        onClick={() => session.setPanelOpen(!session.panelOpen)}
      >
        <DolphinMark size={50} />
      </button>
    </div>
  )
}
