import { useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { useNoticeWait } from '../hooks/useNoticeWait'
import { useOfflineSaved } from '../hooks/useOfflineSaved'
import { useTodaySummary } from '../hooks/useTodaySummary'
import { examHeadline } from '../services/dates'
import { isViewingStudent } from '../services/session'
import { chapterUrl } from '../services/textbook'
import { wasWelcomed } from '../services/user-study-data'
import { WelcomePage } from './WelcomePage'
import type { StudyPlan } from '../types'
import './TodayPage.css'

export function TodayPage({ greetingName }: { greetingName: string }) {
  const { plan, setPlan, failed, today, due, dueCards } = useTodaySummary()
  // Decided by the first load, so that a later one doesn't put the welcome over a page already
  // in use. Null until then.
  const [welcome, setWelcome] = useState<boolean | null>(null)
  if (welcome === null && (plan || failed)) setWelcome(!!plan && !failed && isNewStudent(plan, today))
  // The questions were answered on another device meanwhile: asking again could overwrite that.
  if (welcome && (plan?.examDate || plan?.firstAnsweredOn)) setWelcome(false)
  // Not over the welcome questions, nor before it is known whether they are coming.
  useNoticeWait(welcome !== false)
  const unavailable = !plan && failed
  const reading = plan?.items[0]?.reading

  if (welcome && plan) {
    return (
      <WelcomePage
        minutes={plan.dailyStudyMinutes}
        onDone={(saved) => {
          if (saved) setPlan(saved)
          setWelcome(false)
        }}
      />
    )
  }

  return (
    <div className="today-page">
      <div className="today-head">
        <h2>Hi, {greetingName}</h2>
        {plan && (
          <Link to="/plan" className="today-exam">
            {plan.examDate ? examHeadline(plan) : 'Set your exam date'}
          </Link>
        )}
      </div>

      {unavailable ? (
        <div className="today-card">
          <p>Today's plan couldn't be loaded.</p>
          <Link to="/practice" className="today-start">Start practicing</Link>
        </div>
      ) : (
        <div className="today-goal">
          {plan ? <Goal plan={plan} today={today} /> : <p role="status">Loading today's plan...</p>}
        </div>
      )}

      {due > 0 && (
        <Link to="/review" className="today-card today-due">
          <span>
            {/* Flashcards are due too, and are not questions. */}
            <strong>{due} {dueCards > 0 ? (due === 1 ? 'item' : 'items') : due === 1 ? 'question' : 'questions'} to review</strong>
            <span className="today-note">{dueCards > 0 ? 'Questions and flashcards due today' : 'Ones you missed or flagged'}</span>
          </span>
          <span className="today-action">Review</span>
        </Link>
      )}

      {reading && (
        <div className="today-card">
          <strong>Read before you practice</strong>
          <Link to={chapterUrl(reading)} className="today-link">{reading.title}</Link>
          <span className="today-note">{reading.bookTitle}</span>
        </div>
      )}

      {!unavailable && <Link to="/practice" className="today-link today-choose">Choose my own topic</Link>}

      {/* The saved copy is not the viewed student's, and says nothing about their device. */}
      {!isViewingStudent() && <OfflineLine />}
    </div>
  )
}

function watchConnection(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

const count = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : '')

/** "Can I study on the bus?" */
function OfflineLine() {
  const online = useSyncExternalStore(watchConnection, () => navigator.onLine)
  const { saving, questions, cases } = useOfflineSaved()
  const saved = [count(questions, 'question', 'questions'), count(cases, 'case study', 'case studies')].filter(Boolean)

  let text: string
  if (!online) {
    text = saved.length ? `You can practice ${saved.join(' and ')} offline.` : 'Nothing saved. Connect to the internet to practice.'
  } else if (!saved.length) {
    text = 'Nothing saved for offline yet.'
  } else {
    text = saving ? `Saving for offline: ${saved.join(', ')} so far` : `Saved for offline: ${saved.join(', ')}`
  }

  return <p className="today-offline" role="status">{text}</p>
}

/** `today` counts answers not yet sent, which the plan does not know about. */
function isNewStudent(plan: StudyPlan, today: number): boolean {
  return (
    plan.examStatus === 'NOT_SET' &&
    // Not undefined: an older backend leaves it out, whatever the student has answered.
    plan.firstAnsweredOn === null &&
    today === 0 &&
    navigator.onLine &&
    !isViewingStudent() &&
    !wasWelcomed()
  )
}

function Goal({ plan, today }: { plan: StudyPlan; today: number }) {
  const goal = plan.dailyQuestionGoal
  // Answers not yet sent can reach the goal before the plan knows.
  const next = today < goal ? plan.items[0] : undefined
  const title = `Today: ${today} of ${goal} questions done`

  return (
    <>
      <h3>{title}</h3>
      <div
        className="today-bar"
        role="progressbar"
        aria-label="Daily goal"
        aria-valuemin={0}
        aria-valuemax={goal}
        aria-valuenow={Math.min(today, goal)}
        aria-valuetext={title}
      >
        <div style={{ width: `${goal > 0 ? Math.min(1, today / goal) * 100 : 0}%` }} />
      </div>
      {next ? (
        <>
          <p>
            Next: {next.topic}, {next.questionCount} {next.questionCount === 1 ? 'question' : 'questions'}, about{' '}
            {next.estimatedMinutes} {next.estimatedMinutes === 1 ? 'minute' : 'minutes'}
          </p>
          <Link to={`/?${new URLSearchParams({ topic: next.topic, count: String(next.questionCount) })}`} className="today-start">
            {today === 0 ? 'Start' : 'Continue'}
          </Link>
        </>
      ) : (
        <>
          <p>You've reached today's goal.</p>
          <Link to="/practice" className="today-start">Keep practicing</Link>
        </>
      )}
    </>
  )
}
