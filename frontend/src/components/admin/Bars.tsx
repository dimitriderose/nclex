/** "4 of 12 (33%)": a share is never shown without the counts behind it. */
export function share(count: number, total: number): string {
  if (total <= 0) return `${count} of ${total}`
  const percent = (count / total) * 100
  // Small shares would otherwise read as none.
  return `${count} of ${total} (${percent > 0 && percent < 1 ? percent.toFixed(1) : Math.round(percent)}%)`
}

export interface Bar {
  label: string
  value: number
  // What the bar is out of. Without it, bars are compared with the largest.
  total?: number
  text?: string
}

/** Horizontal bars of one measure. The text beside each carries the figures. */
export function Bars({ bars, empty }: { bars: Bar[]; empty: string }) {
  if (bars.length === 0) return <p className="stat-empty">{empty}</p>
  const largest = Math.max(1, ...bars.map((b) => b.value))
  return (
    <ul className="admin-bars">
      {bars.map(({ label, value, total, text }) => (
        <li key={label}>
          <span className="admin-bar-label">{label}</span>
          <span className="admin-bar-text">{text ?? (total === undefined ? String(value) : share(value, total))}</span>
          <span className="admin-bar-track" aria-hidden="true">
            <span
              className="admin-bar-fill"
              style={{ width: `${Math.min(100, (value / Math.max(1, total ?? largest)) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  )
}
