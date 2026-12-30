import { useEffect, useRef, useState } from 'react'
import { adminApi } from '../../services/admin-api'
import { SHORT_DATE, formatDay } from '../../services/dates'
import { errorMessage } from '../../services/form-helpers'
import { formatScore } from '../../services/format-score'
import { Bars, share } from './Bars'
import { humanize, stepLabel } from './labels'
import type { StudentStats } from '../../types/admin'

const FLAG_LABELS: Record<string, string> = {
  CONFUSED: 'Confused',
  GUESSED: 'Guessed',
  REVIEW: 'Review later',
  FLASHCARD: 'Flashcard',
}
const flagLabel = (category: string) => FLAG_LABELS[category] ?? humanize(category)

const RECENT_DAYS = 14

const accuracyBars = (rows: { label: string; correct: number; total: number }[]) =>
  rows.map(({ label, correct, total }) => ({
    label,
    value: correct,
    total,
    text: total > 0 ? `${share(Math.round(correct * 10) / 10, total)} right` : 'Not answered',
  }))

export function StudentStatsPanel({ userId, email, onClose }: { userId: string; email: string; onClose: () => void }) {
  const [stats, setStats] = useState<StudentStats | null>(null)
  const [error, setError] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => { headingRef.current?.focus() }, [])

  useEffect(() => {
    adminApi.getUserStats(userId)
      .then(setStats)
      .catch((err) => setError(errorMessage(err, 'Could not load the figures for this student.')))
  }, [userId])

  return (
    <section className="student-stats" aria-label={`Stats for ${email}`}>
      <button type="button" className="adm-btn" onClick={onClose}>Back to users</button>
      <h2 ref={headingRef} tabIndex={-1}>Stats for {email}</h2>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {!stats && !error && <p role="status">Loading stats...</p>}
      {stats && <Figures stats={stats} />}
    </section>
  )
}

function Figures({ stats: { user, dailyStudyMinutes, progress, exams, flags } }: { stats: StudentStats }) {
  const examDate = user.examDate ?? progress.examDate
  const days = (progress.activity ?? []).filter((a) => a.count > 0).slice(-RECENT_DAYS).reverse()
  const counts = Object.entries(flags.counts ?? {})
  const summary = [
    ['Questions answered', progress.questionsAnswered],
    ['Day streak', progress.streak],
    ['Exam date', examDate ? formatDay(examDate, SHORT_DATE) : 'Not set'],
    ['Readiness', user.readinessScore
      ? `${user.readinessScore.toFixed(1)}${user.readinessBand ? ` (${user.readinessBand})` : ''}`
      : 'Not yet'],
    ['Daily study time', `${dailyStudyMinutes} minutes`],
  ]

  return (
    <>
      <dl className="stat-tiles">
        {summary.map(([label, value]) => (
          <div key={label} className="stat-tile">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <h3>Topic scores</h3>
      <Bars
        empty="No topic scores yet."
        bars={accuracyBars((progress.topics ?? []).map((t) => ({ ...t, label: t.topic })))}
      />

      <h3>Clinical judgment steps</h3>
      <Bars
        empty="No clinical judgment figures yet."
        bars={accuracyBars((progress.ncjmmSteps ?? []).map((s) => ({ ...s, label: stepLabel(s.step) })))}
      />

      <h3>Recent daily activity</h3>
      {days.length === 0 ? <p className="stat-empty">No questions answered yet.</p> : (
        <ul className="stat-list">
          {days.map((day) => (
            <li key={day.date}>
              {formatDay(day.date, SHORT_DATE)}: {day.count} answered
              {day.correct !== undefined && `, ${formatScore(day.correct)} right`}
            </li>
          ))}
        </ul>
      )}

      <h3>Exams</h3>
      {exams.length === 0 ? <p className="stat-empty">No exams yet.</p> : (
        <ul className="stat-list">
          {exams.map((exam) => (
            <li key={exam.id}>
              {new Date(exam.startedAt).toLocaleDateString()}: {formatScore(exam.correct)} of {exam.answered} right.{' '}
              {humanize(exam.status)}
            </li>
          ))}
        </ul>
      )}

      <h3>Flagged questions</h3>
      {counts.length === 0 && flags.recent.length === 0 ? <p className="stat-empty">Nothing flagged yet.</p> : (
        <>
          <p className="flag-counts">{counts.map(([category, count]) => `${flagLabel(category)}: ${count}`).join(' · ')}</p>
          <table className="admin-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Flag</th>
                <th>Topic</th>
                <th>Question</th>
              </tr>
            </thead>
            <tbody>
              {flags.recent.map((flag) => (
                <tr key={flag.id}>
                  <td data-label="Date">{new Date(flag.createdAt).toLocaleDateString()}</td>
                  <td data-label="Flag">{flagLabel(flag.category)}</td>
                  <td data-label="Topic" className="wrap-cell">{flag.topic}</td>
                  <td data-label="Question" className="wrap-cell">{flag.stem ?? 'No question text'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}
