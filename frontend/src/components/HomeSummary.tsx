import { Link } from 'react-router-dom'
import { daysBetween, examHeadline } from '../services/dates'
import { useTodaySummary } from '../hooks/useTodaySummary'
import type { StudyPlan } from '../types'
import './HomeSummary.css'

/** `saves` goes up each time an answer on this page is saved, or queued for later. */
export function HomeSummary({ saves }: { saves: number }) {
  const { plan, today, due } = useTodaySummary(saves)

  const exam = plan && (plan.examStatus === 'UPCOMING' || plan.examStatus === 'TODAY') ? plan : null
  const goal = plan && today < plan.dailyQuestionGoal ? plan.dailyQuestionGoal : null

  if (!exam && goal === null && due === 0) return null

  const goalText = `${today} of ${goal} questions today`

  return (
    <div className="home-summary">
      {exam && (
        <div className="home-summary-item">
          <span>{examHeadline(exam)}</span>
          {exam.examStatus === 'UPCOMING' && <ExamBar plan={exam} />}
        </div>
      )}
      {goal !== null && (
        <div className="home-summary-item">
          <span>{goalText}</span>
          <div
            className="home-summary-bar"
            role="progressbar"
            aria-label="Daily goal"
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={today}
            aria-valuetext={goalText}
          >
            <div style={{ width: `${(today / goal) * 100}%` }} />
          </div>
        </div>
      )}
      {due > 0 && <Link to="/review" className="home-summary-due">{due} due for review</Link>}
    </div>
  )
}

/** How much of the time from the first answer to the exam has gone by. */
function ExamBar({ plan }: { plan: StudyPlan }) {
  const { firstAnsweredOn, examDate, daysToExam } = plan
  if (!firstAnsweredOn || !examDate || daysToExam === null) return null
  const total = daysBetween(firstAnsweredOn, examDate)

  return (
    <div className="home-summary-bar exam-bar" aria-hidden="true">
      <div style={{ width: `${((total - daysToExam) / total) * 100}%` }} />
    </div>
  )
}
