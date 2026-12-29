import { useState } from 'react'
import { AssistantChat } from '~/components/AssistantChat'
import { useDesk } from '~/components/DeskProvider'

export function FloatingAssistant() {
  const desk = useDesk()
  const [open, setOpen] = useState(false)
  if (desk.role !== 'owner' && desk.role !== 'staff') return null

  return (
    <div className="nx-ai-float">
      {open ? (
        <section className="nx-ai-panel" aria-label="AI assistant">
          <div className="nx-ai-panel-bar">
            <button type="button" className="nx-btn nx-btn-ghost" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          <AssistantChat compact />
        </section>
      ) : null}
      <button
        type="button"
        className="nx-ai-launch"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? 'Hide assistant' : 'Assistant'}
      </button>
    </div>
  )
}
