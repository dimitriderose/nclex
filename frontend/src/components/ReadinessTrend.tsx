import { Component, lazy, Suspense, useState, type ReactNode } from 'react'
import type { Progress } from '../types'
import { addDays, daysBetween, formatDay, SHORT_DATE } from '../services/dates'
import { logger } from '../services/logger'
import { bandFor } from './readiness-bands'
import './ReadinessTrend.css'

// Keeps recharts out of the main bundle.
const ReadinessTrendChart = lazy(() => import('./ReadinessTrendChart'))

// A chunk that can't be fetched must not reach the app-wide ErrorBoundary.
class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch(error: Error) {
    logger.error('Failed to load readiness chart', { error: String(error) })
  }

  render() {
    if (this.state.failed) return <p role="alert">The chart couldn't be loaded. Reload the page to try again.</p>
    return this.props.children
  }
}

const RANGES = [
  { label: '7 days', days: 7 },
  { label: '30 days', days: 30 },
  { label: '90 days', days: 90 },
  { label: 'Full history', days: null },
]

function examCaption(today: string, examDate: string) {
  const away = daysBetween(today, examDate)
  const date = formatDay(examDate, SHORT_DATE)
  if (away === 0) return 'Your exam is today'
  if (away < 0) return `Your exam was on ${date}`
  return `Your exam is on ${date} (in ${away} ${away === 1 ? 'day' : 'days'})`
}

type Props = Pick<Progress, 'today' | 'examDate'> & { trend: Progress['readinessTrend'] }

export function ReadinessTrend({ trend, today, examDate }: Props) {
  const [days, setDays] = useState<number | null>(30)

  const start = days === null ? (trend[0]?.date ?? today) : addDays(today, 1 - days)
  const shown = trend.filter((p) => p.date >= start && p.date <= today)
  const daysShown = daysBetween(start, today) + 1
  // The exam is marked if it is in the range, or close enough ahead to stretch the axis to it.
  const marker = examDate && examDate >= start && daysBetween(today, examDate) <= daysShown ? examDate : null
  const end = marker && marker > today ? marker : today

  return (
    <section className="section readiness-trend" aria-labelledby="readiness-trend-title">
      <h3 id="readiness-trend-title">Readiness Trend</h3>
      {trend.length === 0 ? (
        <p>Answer 50 questions across 3 topics to unlock your readiness trend.</p>
      ) : (
        <>
          <div className="trend-ranges" role="group" aria-label="Trend range">
            {RANGES.map((range) => (
              <button key={range.label} type="button" aria-pressed={days === range.days} onClick={() => setDays(range.days)}>
                {range.label}
              </button>
            ))}
          </div>
          {examDate && <p>{examCaption(today, examDate)}</p>}
          {shown.length === 0 ? (
            <p>No readiness scores in the last {days} days. Try a longer range.</p>
          ) : (
            <>
              <ChartBoundary>
                <div
                  className="trend-chart"
                  role="img"
                  aria-label={`Line chart of your readiness score, ${formatDay(start, SHORT_DATE)} to ${formatDay(end, SHORT_DATE)}`}
                >
                  <Suspense fallback={<p>Loading chart...</p>}>
                    <ReadinessTrendChart points={shown} start={start} end={end} examDate={marker} />
                  </Suspense>
                </div>
              </ChartBoundary>
              {trend.length === 1 && <p>Your trend builds up as you study on more days.</p>}
              <details>
                <summary>Show as table</summary>
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Score</th>
                      <th scope="col">Band</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <tr key={p.date}>
                        <td>{formatDay(p.date, SHORT_DATE)}</td>
                        <td>{Math.floor(p.score)}%</td>
                        <td>{bandFor(p.score)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </>
          )}
        </>
      )}
    </section>
  )
}
