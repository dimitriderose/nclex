/** The grade buttons and the "Saved" bar of the dark hands-free screen. */
import { whenBack } from './grades'
import type { Grade, SavedGrade } from './grades'
import './GradeControls.css'

export function GradeButtons({ grades, current, ask, onGrade }: {
  grades: Grade[]
  /** Marked as the one saved now. */
  current?: number
  /** Shown above them. */
  ask?: string
  onGrade: (grade: number) => void
}) {
  return (
    <div className="hf-grades" role="group" aria-label="How well did you know this?">
      {ask && <p aria-hidden="true">{ask}</p>}
      {grades.map(({ label, value }) => (
        <button
          key={label}
          type="button"
          className={`hf-btn${value === current ? ' now' : ''}`}
          aria-pressed={current === undefined ? undefined : value === current}
          onClick={() => onGrade(value)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function SavedGradeBar({ saved, grades, onChange }: { saved: SavedGrade; grades: Grade[]; onChange: () => void }) {
  const when = whenBack(saved.nextReviewDate)
  return (
    <div className="hf-saved">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 13l4 4L19 7" />
      </svg>
      <span>
        Saved: {grades.find((g) => g.value === saved.value)?.label}
        <small>{saved.nextReviewDate ? `Back ${when.toLowerCase()}` : when}</small>
      </span>
      <button type="button" className="hf-btn" onClick={onChange}>Change</button>
    </div>
  )
}
