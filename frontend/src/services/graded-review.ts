/**
 * Saving a review grade so that it can be changed. A change works the schedule out again from how
 * it stood before the first grade, so the item is never graded twice.
 */
import type { ReviewFlag, ReviewItem } from '../types/content'
import { isDueNow, isMastered, isStudentFlag, spacedRepetitionService } from './spaced-repetition'

export const activeFlags = (item: ReviewItem) => item.flags.filter((f) => !isMastered(f.category, f.sm2))

export interface GradedReview {
  /** When it next comes back; null once nothing on it is left to review. */
  nextReviewDate: string | null
  /** The flags graded, as they stood before. */
  due: ReviewFlag[]
  /** Other flags on the question that weren't due, which keep their own schedules. */
  waiting: string[]
  /** When each grade saved so far was given. The next change replaces them. */
  at: string[]
}

export function gradeReview(item: ReviewItem, grade: number, right: boolean, replacing?: GradedReview): GradedReview {
  const flags = replacing ? [] : activeFlags(item)
  const due = replacing?.due ?? flags.filter((f) => isDueNow(f.sm2))
  const waiting = replacing?.waiting ?? flags.filter((f) => !isDueNow(f.sm2)).map((f) => f.sm2.nextReviewDate)
  const upcoming = [...waiting]
  const at = [...(replacing?.at ?? [])]
  for (const { id, category, sm2 } of due) {
    const student = isStudentFlag(category) ? { category, correct: right } : undefined
    const updated = replacing
      ? spacedRepetitionService.reviewQuestion(id, grade, sm2, student, replacing.at)
      : spacedRepetitionService.reviewQuestion(id, grade, sm2, student)
    at.push(updated.lastReviewDate)
    if (!isMastered(category, updated)) upcoming.push(updated.nextReviewDate)
  }
  return { nextReviewDate: upcoming.sort()[0] ?? null, due, waiting, at }
}
