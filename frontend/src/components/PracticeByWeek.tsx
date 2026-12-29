import type { Progress } from '../types'
import { addDays, dayTime, formatDay } from '../services/dates'
import { formatScore } from '../services/format-score'
import './PracticeByWeek.css'

const WEEKS = 8
// Below this, a share right would say more about luck than about the student.
const MIN_FOR_BAR = 10

const DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }

type Props = Pick<Progress, 'activity' | 'today'>

export function PracticeByWeek({ activity, today }: Props) {
  const thisSunday = addDays(today, -new Date(dayTime(today)).getUTCDay())
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = addDays(thisSunday, 7 * (i + 1 - WEEKS))
    const end = addDays(start, 6)
    const days = activity.filter((a) => a.date >= start && a.date <= end)
    return {
      start,
      label: start === thisSunday ? 'This week' : `${formatDay(start, DAY)} – ${formatDay(end, DAY)}`,
      count: days.reduce((sum, a) => sum + a.count, 0),
      correct: days.reduce((sum, a) => sum + a.correct, 0),
    }
  })

  return (
    <section className="section practice-weeks" aria-labelledby="practice-weeks-title">
      <h3 id="practice-weeks-title">Your practice by week</h3>
      {weeks.every((w) => w.count === 0) ? (
        <p>No questions answered in the last {WEEKS} weeks.</p>
      ) : (
        <ul>
          {weeks.map(({ start, label, count, correct }) => (
            <li key={start}>
              <span>{label}</span>
              {count >= MIN_FOR_BAR ? (
                <span className="week-track" aria-hidden="true">
                  <span className="week-fill" style={{ width: `${(correct / count) * 100}%` }} />
                </span>
              ) : (
                <span />
              )}
              {count === 0 ? (
                <span className="sr-only">no questions</span>
              ) : (
                <span>
                  {count >= MIN_FOR_BAR ? `${formatScore(correct)} of ${count} right` : `${count} answered`}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
