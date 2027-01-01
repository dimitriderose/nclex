import { useCallback, useEffect, useState } from 'react'
import { answersSaved } from '../services/answer-saves'
import { api } from '../services/api'
import { onReconnect } from '../services/connection'
import { logger } from '../services/logger'
import { loadReviewFlags, onReviewCopyChange, savedReviewFlags } from '../services/review-store'
import { isViewingStudent } from '../services/session'
import { spacedRepetitionService } from '../services/spaced-repetition'
import { syncQueue } from '../services/sync-queue'
import { getStudyDataUser } from '../services/user-study-data'
import type { FlaggedQuestion, StudyPlan } from '../types'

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

/** The study plan, today's answered count and what is due for review. */
export function useTodaySummary() {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  // The latest request for the plan failed. An earlier plan is kept.
  const [failed, setFailed] = useState(false)
  const [queued, setQueued] = useState(0)
  const [due, setDue] = useState(0)
  const [dueCards, setDueCards] = useState(0)
  // Goes up when the student comes back to the page or the connection does, which may be on another day.
  const [returns, setReturns] = useState(0)

  useEffect(() => {
    const onReturn = () => { if (document.visibilityState === 'visible') setReturns((n) => n + 1) }
    document.addEventListener('visibilitychange', onReturn)
    const unwatch = onReconnect(onReturn)
    return () => {
      document.removeEventListener('visibilitychange', onReturn)
      unwatch()
    }
  }, [])

  useEffect(() => {
    let stale = false
    async function load() {
      // Signing in and coming online also start a sync, right after this effect or event.
      await new Promise((resolve) => setTimeout(resolve))
      await answersSaved()
      // Its answers stay in the queue until it ends, so counting before that could count them twice.
      await syncQueue.settled(getStudyDataUser()).catch(() => {})
      if (stale) return
      const unsent = queuedToday()
      try {
        const latest = await api.getStudyPlan()
        if (stale) return
        setPlan(latest)
        setFailed(false)
      } catch (err) {
        logger.warn('Failed to load the study plan', { error: String(err) })
        if (!stale) setFailed(true)
      }
      if (!stale) setQueued(unsent)
    }
    load()
    return () => { stale = true }
  }, [returns])

  const countDue = useCallback((flags: FlaggedQuestion[]) => {
    setDue(spacedRepetitionService.getDueCount(flags))
    setDueCards(spacedRepetitionService.getDueCount(flags.filter((f) => f.category === 'FLASHCARD')))
  }, [])

  // As the bar does, so that the two numbers agree.
  useEffect(() => {
    if (isViewingStudent()) return
    return onReviewCopyChange(() => {
      const flags = savedReviewFlags()
      if (flags) countDue(flags)
    })
  }, [countDue])

  useEffect(() => {
    let stale = false
    // The saved copy stands in offline. While an admin views a student it is left alone: the
    // answer is the student's, and the copy is the admin's own.
    const load = isViewingStudent() ? api.getFlags() : loadReviewFlags().then((saved) => saved.flags)
    load
      .then((flags) => {
        if (!stale) countDue(flags)
      })
      .catch((err) => logger.warn('Failed to load flagged questions', { error: String(err) }))
    return () => { stale = true }
  }, [returns, countDue])

  const today = plan ? plan.answeredToday + queued : 0

  return { plan, setPlan, failed, today, due, dueCards }
}
