import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { NCJMM_STEPS } from '../types/content'
import { errorMessage } from '../services/form-helpers'
import { formatScore } from '../services/format-score'
import { chapterUrl } from '../services/textbook'
import { examHeadline } from '../services/dates'
import { PlaceHeader } from '../components/PlaceHeader'
import { NotLoaded } from '../components/NotLoaded'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { connectionLoss } from '../services/connection'
import { waitBriefly } from '../services/answer-saves'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'
import { StudyIcon } from '../components/StudyIcons'
import type { StudyPlan, StudyPlanItem, StudyPlanLevel } from '../types'
import '../styles/StudyPlanPage.css'

export const STUDY_MINUTES = [15, 30, 60, 90]

const LEVEL_LABELS: Record<StudyPlanLevel, string> = {
  PRIORITY: 'Needs work',
  EXPLORE: 'Get started',
  REINFORCE: 'Keep going',
  REVIEW: 'Review',
}

export function StudyPlanPage() {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [loadError, setLoadError] = useState('')
  const [lost, setLost] = useState<ReturnType<typeof connectionLoss>>(null)
  const [changing, setChanging] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)

  // The focus goes back once the button is no longer disabled.
  useEffect(() => {
    if (saved) toggle.current?.focus()
  }, [saved])

  const load = useCallback(async () => {
    setLoadError('')
    // Answers on their way count too, though a slow send must not hold the page up.
    await waitBriefly(syncQueue.settled(getStudyDataUser()))
    try {
      setPlan(await api.getStudyPlan())
      setLost(null)
    } catch (err) {
      setLost(connectionLoss(err))
      setLoadError(errorMessage(err, 'Could not load your study plan.'))
    }
  }, [])
  useEffect(() => { load() }, [load])
  useReloadOnReconnect(lost, load)

  if (!plan) {
    return (
      <>
        <PlaceHeader place="study" />
        {!loadError ? <div className="study-plan-message">Loading your study plan...</div>
          : lost ? <NotLoaded what="plan" lost={lost} onRetry={load} />
          : <div className="study-plan-message" role="alert">{loadError}</div>}
      </>
    )
  }

  function handleSaved(next: StudyPlan) {
    setPlan(next)
    setChanging(false)
    setSaving(false)
    setSaved(true)
  }

  const dated = plan.examStatus === 'UPCOMING' || plan.examStatus === 'TODAY'

  return (
    <>
      <PlaceHeader place="study" />
      {/* While the form is open, its Save is the one filled button. */}
      <div className={changing ? 'study-plan changing' : 'study-plan'}>
        <section className="study-plan-exam" aria-label="Exam date and daily study time">
          <div className="study-plan-exam-line">
            <span className="study-plan-icon"><StudyIcon name="calendar" size={21} /></span>
            <p>
              <strong>{plan.examStatus === 'NOT_SET' ? 'No exam date yet' : examHeadline(plan)}</strong>
              <span>{plan.dailyStudyMinutes} minutes a day</span>
            </p>
            <button
              ref={toggle}
              type="button"
              aria-expanded={changing}
              // Closing mid-save would lose a failure's message with the form.
              disabled={saving}
              onClick={() => { setChanging(!changing); setSaved(false) }}
            >
              {changing ? 'Close' : dated ? 'Change' : 'Set date'}
            </button>
          </div>
          {changing && <PreferencesForm plan={plan} onSaved={handleSaved} onSaving={setSaving} />}
          <span className="sr-only" role="status">{saved ? 'Saved' : ''}</span>
        </section>
        <TodaysPlan plan={plan} />
      </div>
    </>
  )
}

export function PreferencesForm({ plan, onSaved, onSaving }: {
  plan: StudyPlan
  onSaved: (plan: StudyPlan) => void
  onSaving?: (saving: boolean) => void
}) {
  const [examDate, setExamDate] = useState(plan.examDate ?? '')
  const [minutes, setMinutes] = useState(plan.dailyStudyMinutes)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    onSaving?.(true)
    setError('')
    setSaved(false)
    try {
      onSaved(await api.updateStudyPreferences({ examDate: examDate || null, dailyStudyMinutes: minutes }))
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not save your study preferences.'))
    } finally {
      setSaving(false)
      onSaving?.(false)
    }
  }

  return (
    <form className="study-plan-preferences" onSubmit={handleSubmit}>
      <label>
        Exam date
        <input type="date" value={examDate} onChange={(e) => { setExamDate(e.target.value); setSaved(false) }} />
      </label>
      <fieldset>
        <legend>Daily study time</legend>
        {STUDY_MINUTES.map((m) => (
          <label key={m}>
            <input
              type="radio"
              name="daily-study-time"
              checked={minutes === m}
              onChange={() => { setMinutes(m); setSaved(false) }}
            />
            <span>{m} min</span>
          </label>
        ))}
      </fieldset>
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
      {saved && <span className="study-plan-saved" role="status">Saved</span>}
      {error && <span className="study-plan-error" role="alert">{error}</span>}
    </form>
  )
}

function TodaysPlan({ plan }: { plan: StudyPlan }) {
  const { items, weakestStep, answeredToday, dailyQuestionGoal } = plan
  const stepLabel = NCJMM_STEPS.find((s) => s.key === weakestStep?.name)?.label
  const [first, ...rest] = items
  const done = dailyQuestionGoal > 0 ? Math.min(100, (answeredToday / dailyQuestionGoal) * 100) : 0

  return (
    <>
      <div className="study-plan-main">
        <div className="study-plan-progress">
          <h2>Today's plan</h2>
          <p>
            {answeredToday} of {dailyQuestionGoal} questions done
            {first && ` · about ${plan.estimatedMinutes} min left`}
          </p>
          <div className="study-plan-bar" aria-hidden="true"><div style={{ width: `${done}%` }} /></div>
        </div>

        {first ? (
          <PlanItem item={first} first />
        ) : (
          <div className="study-plan-card study-plan-goal">
            <span><StudyIcon name="check" size={26} /></span>
            <div>
              <h3>You've reached today's goal.</h3>
              <p>Your next plan starts tomorrow.</p>
            </div>
          </div>
        )}

        {!plan.enoughHistory && (
          <p className="study-plan-note">
            You haven't answered enough questions yet to show your weak areas, so this plan starts with
            the topics that carry the most weight on the exam.
          </p>
        )}
      </div>

      <div className="study-plan-rest">
        {rest.map((item) => <PlanItem key={item.topic} item={item} />)}

        {weakestStep && (
          <div className="study-plan-card study-plan-step">
            <p>
              <strong>Your weakest step:</strong>{' '}
              {stepLabel
                ? <Link to={`/?step=${weakestStep.name}`}>{stepLabel}</Link>
                : <strong>{weakestStep.name}</strong>}
            </p>
            <p>Watch for it in every topic.</p>
          </div>
        )}
      </div>
    </>
  )
}

function PlanItem({ item, first = false }: { item: StudyPlanItem; first?: boolean }) {
  const practiceUrl = `/?${new URLSearchParams({ topic: item.topic, count: String(item.questionCount) })}`

  const summary = (
    <div className="study-plan-summary">
      <span className={`study-plan-level level-${item.level.toLowerCase()}`}>{LEVEL_LABELS[item.level]}</span>
      <h3>{item.topic}</h3>
      <p>{item.questionCount} {item.questionCount === 1 ? 'question' : 'questions'} · about {item.estimatedMinutes} min</p>
      <p>
        {item.accuracyPercent === null
          ? `${item.answered} answered so far`
          : `${formatScore(item.correct)} of ${item.answered} right`}
      </p>
    </div>
  )

  const start = (
    <Link className="study-plan-start" to={practiceUrl} aria-label={`Start: ${item.topic}`}>Start</Link>
  )

  const reading = item.reading && (
    <Link className="study-plan-reading" to={chapterUrl(item.reading)}>
      <StudyIcon name="book" size={21} />
      <span>
        <span className="sr-only">Read: </span>
        <strong>{item.reading.title}</strong>
        <span>{item.reading.bookTitle}</span>
      </span>
    </Link>
  )

  const areas = item.focusAreas.length > 0 && (
    <div className="study-plan-areas">
      <h4>Practice just a weak area</h4>
      <ul>
        {item.focusAreas.map((area) => (
          <li key={area.name}>
            <Link to={`/?${new URLSearchParams({ topic: item.topic, subtopic: area.name, count: String(item.questionCount) })}`}>
              <strong>{area.name}</strong>{' '}
              <span>{formatScore(area.correct)} of {area.answered} right</span>
              <StudyIcon name="right" size={19} />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )

  if (first) {
    return (
      <div className="study-plan-card study-plan-first">
        {summary}
        {reading}
        {start}
        {areas}
      </div>
    )
  }
  return (
    <div className="study-plan-card">
      <div className="study-plan-row">{summary}{start}</div>
      {reading && <div className="study-plan-divided">{reading}</div>}
      {areas}
    </div>
  )
}
