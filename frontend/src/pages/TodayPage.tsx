import { Link } from 'react-router-dom'
import { useTodaySummary } from '../hooks/useTodaySummary'
import { examHeadline } from '../services/dates'
import { chapterUrl } from '../services/textbook'
import type { StudyPlan } from '../types'
import './TodayPage.css'

export function TodayPage({ greetingName }: { greetingName: string }) {
  const { plan, failed, today, due, dueCards } = useTodaySummary(0)
  const unavailable = !plan && failed
  const reading = plan?.items[0]?.reading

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
    </div>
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
