import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../services/api'
import { daysBetween, examHeadline } from '../services/dates'
import { logger } from '../services/logger'
import { isViewingStudent } from '../services/session'
import { spacedRepetitionService } from '../services/spaced-repetition'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'
import type { StudyPlan } from '../types'
import './HomeSummary.css'

/** Today's practice answers that the server does not have yet. */
const queuedToday = () => {
  // The queue is the admin's own while they view a student.
  if (isViewingStudent()) return 0
  const today = new Date().toDateString()
  return syncQueue
    .getQueue()
    .filter((item) => item.type === 'history_append' && new Date(String(item.payload.timestamp)).toDateString() === today)
    .length
}

/** `saves` goes up each time an answer on this page is saved, or queued for later. */
export function HomeSummary({ saves }: { saves: number }) {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [queued, setQueued] = useState(0)
  const [due, setDue] = useState(0)
  // Goes up when the student comes back to the page or online, which may be on another day.
  const [returns, setReturns] = useState(0)

  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') setReturns((n) => n + 1) }
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener('online', onReturn)
    return () => {
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener('online', onReturn)
    }
  }, [])

  useEffect(() => {
    let stale = false
    async function load() {
      // Signing in and coming online also start a sync, right after this effect or event.
      await new Promise((resolve) => setTimeout(resolve))
      // Its answers stay in the queue until it ends, so counting before that could count them twice.
      await syncQueue.settled(getStudyDataUser()).catch(() => {})
      if (stale) return
      const unsent = queuedToday()
      try {
        const latest = await api.getStudyPlan()
        if (stale) return
        setPlan(latest)
      } catch (err) {
        logger.warn('Failed to load the study plan', { error: String(err) })
      }
      if (!stale) setQueued(unsent)
    }
    load()
    return () => { stale = true }
  }, [saves, returns])

  useEffect(() => {
    let stale = false
    api.getFlags()
      .then((flags) => { if (!stale) setDue(spacedRepetitionService.getDueCount(flags)) })
      .catch((err) => logger.warn('Failed to load flagged questions', { error: String(err) }))
    return () => { stale = true }
  }, [returns])

  const exam = plan && (plan.examStatus === 'UPCOMING' || plan.examStatus === 'TODAY') ? plan : null
  const today = plan ? plan.answeredToday + queued : 0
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
