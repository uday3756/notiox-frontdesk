import { useState } from 'react'
import { AssistantChat } from '~/components/AssistantChat'
import { DolphinMark } from '~/components/DolphinMark'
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
        aria-label={open ? 'Hide assistant' : 'Assistant'}
        onClick={() => setOpen((value) => !value)}
      >
        <DolphinMark size={30} />
      </button>
    </div>
  )
}
