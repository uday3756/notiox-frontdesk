/** Front Desk assistant mascot. Same still used by the notiolive production companion. */
export function DolphinMark({ size = 28 }: { size?: number }) {
  return (
    <img
      className="nx-dolphin-mark"
      src="/dolphin/calm.png"
      alt=""
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      aria-hidden="true"
    />
  )
}
