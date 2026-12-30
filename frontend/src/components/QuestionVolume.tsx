import type { Progress } from '../types'
import { addDays, weekStart } from '../services/dates'
import { formatScore } from '../services/format-score'
import { Fold } from './Fold'
import './QuestionVolume.css'

const TYPE_LABELS = {
  mc: 'Multiple choice',
  sata: 'Select all that apply',
  ngn: 'Case study (NGN)',
  dosage: 'Dosage calculation',
}

export function QuestionVolume({ progress }: { progress: Progress }) {
  const { questionsAnswered, questionTypes, sessions, activity, today } = progress
  // An older backend answers without these.
  if (!today || !questionTypes || !sessions) return null

  const countBetween = (from: string, to: string) =>
    activity.filter((a) => a.date >= from && a.date <= to).reduce((sum, a) => sum + a.count, 0)
  const sunday = weekStart(today)
  const thisWeek = countBetween(sunday, today)
  // The same days of last week: a part week against a whole one would mislead.
  const change = thisWeek - countBetween(addDays(sunday, -7), addDays(today, -7))
  const typed = questionTypes.reduce((sum, t) => sum + t.total, 0)
  const untyped = questionsAnswered - typed
  const perSession = Math.round(questionsAnswered / sessions)

  return (
    <Fold title="Question volume" line={`${perSession} per session on average`} className="question-volume">
      <div className="volume-cards">
        <div className="stat-card">
          <div className="stat-value">{thisWeek}</div>
          <div className="stat-label">Questions this week</div>
          <p>
            {change === 0 ? (
              'Same as by this day last week'
            ) : (
              <>
                <span aria-hidden="true">{change > 0 ? '▲ ' : '▼ '}</span>
                {Math.abs(change)} {change > 0 ? 'more' : 'fewer'} than by this day last week
              </>
            )}
          </p>
        </div>
        <div className="stat-card">
          <div className="stat-value">{perSession}</div>
          <div className="stat-label">Average questions per session</div>
          <p>{sessions} {sessions === 1 ? 'session' : 'sessions'}. A 30-minute break starts a new one.</p>
        </div>
      </div>

      <h4>Share of your questions by type</h4>
      <div className="topic-bars">
        {questionTypes.map((t) => (
          <div key={t.type} className="topic-row">
            <div className="topic-name">{TYPE_LABELS[t.type]}</div>
            <div className="topic-bar-container" aria-hidden="true">
              <div className="topic-bar-fill volume-fill" style={{ width: `${typed ? (t.total / typed) * 100 : 0}%` }} />
            </div>
            <div className="volume-count">{t.total ? `${t.total} answered, ${formatScore(t.correct)} right` : 'None yet'}</div>
          </div>
        ))}
      </div>
      {untyped > 0 && (
        <p className="volume-note">
          {untyped} earlier {untyped === 1 ? 'question has' : 'questions have'} no type recorded.
        </p>
      )}
    </Fold>
  )
}
