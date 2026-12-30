import { useState } from 'react'
import type { Progress } from '../types'
import { addDays, dayTime, formatDay } from '../services/dates'
import { Fold } from './Fold'
import './StudyCalendar.css'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const STEPS = [
  { min: 1, label: '1-9' },
  { min: 10, label: '10-24' },
  { min: 25, label: '25-49' },
  { min: 50, label: '50+' },
]

const stepFor = (count: number) => STEPS.filter((s) => count >= s.min).length

/** Months are counted from year 0, so that they can be compared and stepped. */
const monthOf = (day: string) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1

const firstDay = (month: number) =>
  `${Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-01`

type Props = Pick<Progress, 'activity' | 'today' | 'streak'>

export function StudyCalendar({ activity, today, streak }: Props) {
  const current = monthOf(today)
  const earliest = activity.length > 0 ? monthOf(activity[0].date) : current
  const [month, setMonth] = useState(current)

  const counts = new Map(activity.map((a) => [a.date, a.count]))
  const streakEnd = counts.has(today) ? today : addDays(today, -1)
  const inStreak = new Set(Array.from({ length: streak }, (_, i) => addDays(streakEnd, -i)))

  const first = firstDay(month)
  const length = (dayTime(firstDay(month + 1)) - dayTime(first)) / 86_400_000
  const cells: (string | null)[] = [
    ...Array<null>(new Date(dayTime(first)).getUTCDay()).fill(null),
    ...Array.from({ length }, (_, i) => addDays(first, i)),
  ]
  while (cells.length % 7) cells.push(null)

  const practiced = activity.filter((a) => a.count > 0 && monthOf(a.date) === current).length

  const renderDay = (day: string) => {
    const count = counts.get(day) ?? 0
    const future = day > today
    const answered = count === 0 ? 'no questions' : `${count} ${count === 1 ? 'question' : 'questions'}`
    const label = [
      `${formatDay(day, { month: 'long', day: 'numeric' })}: ${future ? 'upcoming' : answered}`,
      ...(inStreak.has(day) ? ['part of your current streak'] : []),
    ].join(', ')
    const tile = future ? 'future' : count > 0 ? `step-${stepFor(count)}` : ''
    return (
      <td key={day} aria-current={day === today ? 'date' : undefined}>
        <span className="sr-only">{label}</span>
        <div className={`day-tile ${tile}`} aria-hidden="true">
          <span className="day-number">{Number(day.slice(8))}</span>
          <span className="day-count">{count > 0 && !future ? count : ''}</span>
        </div>
        <div className={inStreak.has(day) ? 'streak-mark' : 'streak-space'} aria-hidden="true" />
      </td>
    )
  }

  return (
    <Fold
      title="Study calendar"
      line={`${practiced} ${practiced === 1 ? 'day' : 'days'} practiced this month`}
      className="study-calendar"
    >
      <div className="calendar-nav">
        <button type="button" aria-label="Previous month" disabled={month <= earliest} onClick={() => setMonth(month - 1)}>
          ‹
        </button>
        <button type="button" aria-label="Next month" disabled={month >= current} onClick={() => setMonth(month + 1)}>
          ›
        </button>
      </div>
      <table>
        <caption aria-live="polite">{formatDay(first, { month: 'long', year: 'numeric' })}</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th key={name} scope="col" abbr={name}>{name.slice(0, 3)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: cells.length / 7 }, (_, week) => (
            <tr key={week}>
              {cells.slice(week * 7, week * 7 + 7).map((day, i) => (day ? renderDay(day) : <td key={i} />))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="calendar-legend">
        <li>Questions:</li>
        {STEPS.map((s, i) => (
          <li key={s.label}>
            <span className={`legend-swatch step-${i + 1}`} aria-hidden="true" />
            {s.label}
          </li>
        ))}
        <li>
          <span className="legend-swatch legend-today" aria-hidden="true" />
          Today
        </li>
        <li>
          <span className="streak-mark" aria-hidden="true" />
          Bar under a day: current streak
        </li>
      </ul>
      {activity.length === 0 && <p>Start studying to fill in your calendar.</p>}
    </Fold>
  )
}
