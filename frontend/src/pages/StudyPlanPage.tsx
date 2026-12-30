import { Fragment, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { NCJMM_STEPS } from '../types/content'
import { errorMessage } from '../services/form-helpers'
import { formatScore } from '../services/format-score'
import { chapterUrl } from '../services/textbook'
import type { StudyPlan, StudyPlanItem, StudyPlanLevel } from '../types'
import '../styles/StudyPlanPage.css'

const STUDY_MINUTES = [15, 30, 60, 90]

const LEVEL_LABELS: Record<StudyPlanLevel, string> = {
  PRIORITY: 'Priority',
  EXPLORE: 'Get started',
  REINFORCE: 'Reinforce',
  REVIEW: 'Review',
}

function examHeadline(plan: StudyPlan): string {
  switch (plan.examStatus) {
    case 'NOT_SET':
      return 'Set your exam date to see a countdown.'
    case 'PAST':
      return 'Your exam date has passed. Set a new one if you are testing again.'
    case 'TODAY':
      return 'Your NCLEX is today. Good luck!'
    case 'UPCOMING':
      return `${plan.daysToExam} ${plan.daysToExam === 1 ? 'day' : 'days'} to your NCLEX`
  }
}

export function StudyPlanPage() {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    api.getStudyPlan()
      .then(setPlan)
      .catch((err) => setLoadError(errorMessage(err, 'Could not load your study plan.')))
  }, [])

  if (loadError) return <div className="study-plan-message" role="alert">{loadError}</div>
  if (!plan) return <div className="study-plan-message">Loading your study plan...</div>

  return (
    <div className="study-plan">
      <h2>Today's Plan</h2>
      <p className="study-plan-exam">{examHeadline(plan)}</p>
      <PreferencesForm plan={plan} onSaved={setPlan} />
      <TodaysPlan plan={plan} />
    </div>
  )
}

export function PreferencesForm({ plan, onSaved }: { plan: StudyPlan; onSaved: (plan: StudyPlan) => void }) {
  const [examDate, setExamDate] = useState(plan.examDate ?? '')
  const [minutes, setMinutes] = useState(plan.dailyStudyMinutes)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      onSaved(await api.updateStudyPreferences({ examDate: examDate || null, dailyStudyMinutes: minutes }))
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not save your study preferences.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="study-plan-preferences" onSubmit={handleSubmit}>
      <label>
        Exam date
        <input type="date" value={examDate} onChange={(e) => { setExamDate(e.target.value); setSaved(false) }} />
      </label>
      <label>
        Daily study time
        <select value={minutes} onChange={(e) => { setMinutes(Number(e.target.value)); setSaved(false) }}>
          {STUDY_MINUTES.map((m) => <option key={m} value={m}>{m} minutes</option>)}
        </select>
      </label>
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
      {saved && <span className="study-plan-saved" role="status">Saved</span>}
      {error && <span className="study-plan-error" role="alert">{error}</span>}
    </form>
  )
}

function TodaysPlan({ plan }: { plan: StudyPlan }) {
  const { items, weakestStep } = plan
  const stepLabel = NCJMM_STEPS.find((s) => s.key === weakestStep?.name)?.label

  return (
    <>
      <p className="study-plan-progress">
        {plan.answeredToday} of {plan.dailyQuestionGoal} questions answered today
        {items.length > 0 && ` · about ${plan.estimatedMinutes} min left`}
      </p>

      {!plan.enoughHistory && (
        <p className="study-plan-note">
          You haven't answered enough questions yet to show your weak areas, so this plan starts with
          the topics that carry the most weight on the exam.
        </p>
      )}

      {items.length === 0
        ? <p className="study-plan-note">You've reached today's goal. Your next plan starts tomorrow.</p>
        : <ol className="study-plan-items">{items.map((item) => <PlanItem key={item.topic} item={item} />)}</ol>}

      {weakestStep && (
        <p className="study-plan-note">
          Your weakest clinical judgment step is{' '}
          {stepLabel
            ? <Link to={`/?step=${weakestStep.name}`}><strong>{stepLabel}</strong></Link>
            : <strong>{weakestStep.name}</strong>}{' '}
          ({weakestStep.percent}%). Watch for it in every topic.
        </p>
      )}
    </>
  )
}

function PlanItem({ item }: { item: StudyPlanItem }) {
  const practiceUrl = `/?${new URLSearchParams({ topic: item.topic, count: String(item.questionCount) })}`

  return (
    <li className={`study-plan-item level-${item.level.toLowerCase()}`}>
      <div>
        <div className="study-plan-level">{LEVEL_LABELS[item.level]}</div>
        <h3>{item.topic}</h3>
        <p>
          {item.questionCount} questions · about {item.estimatedMinutes} min ·{' '}
          {item.accuracyPercent === null
            ? `${item.answered} answered so far`
            : `${item.accuracyPercent}% of your last ${item.answered} correct`}
        </p>
        {item.focusAreas.length > 0 && (
          <p>
            Weakest areas:{' '}
            {item.focusAreas.map((area, i) => (
              <Fragment key={area.name}>
                {i > 0 && ', '}
                <Link to={`/?${new URLSearchParams({ topic: item.topic, subtopic: area.name, count: String(item.questionCount) })}`}>
                  {area.name} ({formatScore(area.correct)} of {area.answered} correct)
                </Link>
              </Fragment>
            ))}
          </p>
        )}
        {item.reading && (
          <p>
            <Link to={chapterUrl(item.reading)}>📖 Read: {item.reading.title} · {item.reading.bookTitle}</Link>
          </p>
        )}
      </div>
      <Link className="study-plan-start" to={practiceUrl} aria-label={`Start practice: ${item.topic}`}>
        Start practice
      </Link>
    </li>
  )
}
