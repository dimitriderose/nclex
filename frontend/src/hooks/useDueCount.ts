import { useCallback, useEffect, useState } from 'react'
import { onReviewCopyChange, savedReviewFlags } from '../services/review-store'
import { spacedRepetitionService } from '../services/spaced-repetition'
import { onSyncQueueChange } from '../services/sync-queue'

/**
 * How many questions and flashcards are due, from the copy saved on this device, which grading,
 * removing and every fetch of the flags keep up to date. `page` changes when the student moves.
 */
export function useDueCount(page: string): number {
  const [count, setCount] = useState(0)

  const recount = useCallback(() => {
    const flags = savedReviewFlags()
    setCount(flags ? spacedRepetitionService.getDueCount(flags) : 0)
  }, [])

  useEffect(recount, [recount, page])

  useEffect(() => {
    const unsubscribeCopy = onReviewCopyChange(recount)
    const unsubscribeQueue = onSyncQueueChange(recount)
    // Another tab, or another day since the page was last looked at.
    window.addEventListener('storage', recount)
    document.addEventListener('visibilitychange', recount)
    return () => {
      unsubscribeCopy()
      unsubscribeQueue()
      window.removeEventListener('storage', recount)
      document.removeEventListener('visibilitychange', recount)
    }
  }, [recount])

  return count
}
