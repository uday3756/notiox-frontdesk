export function MoreToggle(props: {
  open: boolean
  onToggle: () => void
  controls: string
  label?: string
  hideLabel?: string
}) {
  const closed = props.label ?? 'More'
  const opened = props.hideLabel ?? 'Hide more'
  return (
    <button
      type="button"
      className="nx-btn nx-btn-ghost"
      aria-expanded={props.open}
      aria-controls={props.controls}
      onClick={props.onToggle}
    >
      {props.open ? opened : closed}
    </button>
  )
}
