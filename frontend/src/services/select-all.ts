/**
 * The select-all rule, the same as the exam's answerCredit: a point per right pick, less one per
 * wrong pick, never below 0, out of the number of right answers.
 */
import { formatScore } from './format-score'

export interface SelectAllTally {
  right: number
  wrong: number
  missed: number
  points: number
  of: number
}

export function selectAllTally(correctIds: string[], pickedIds: string[]): SelectAllTally {
  const correct = new Set(correctIds)
  const picked = [...new Set(pickedIds)]
  const right = picked.filter((id) => correct.has(id)).length
  const wrong = picked.length - right
  return { right, wrong, missed: correct.size - right, points: Math.max(0, right - wrong), of: correct.size }
}

/** "Partly right, 1 of 3 points". `points` can be a share worked back from a stored credit. */
export function selectAllTitle(points: number, of: number): string {
  const word = points >= of ? 'Correct' : points > 0 ? 'Partly right' : 'Not quite'
  return `${word}, ${formatScore(points)} of ${of} ${of === 1 ? 'point' : 'points'}`
}

/** "2 right, 1 wrong, 1 missed." for an answer that isn't perfect; empty otherwise. */
export function selectAllCounts({ right, wrong, missed }: SelectAllTally): string {
  if (!wrong && !missed) return ''
  const parts = [[right, 'right'], [wrong, 'wrong'], [missed, 'missed']].filter(([n]) => n)
  return `${parts.map(([n, word]) => `${n} ${word}`).join(', ')}.`
}
