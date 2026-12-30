import type { SM2Data } from '../types/content';
import type { FlagCategory, StudentFlagCategory } from '../types';

// Student flags follow fixed steps (PRD 5.7.3), not SM-2: days until the next review after
// 0, 1 and 2 passes in a row. The first of each must match FlaggedQuestionsController.
export const STUDENT_FLAG_STEPS: Record<StudentFlagCategory, number[]> = {
  CONFUSED: [1, 3, 7],
  GUESSED: [3, 7, 7],
  REVIEW: [7, 7, 7],
};

const PASSES_TO_MASTER = 3;

export function isStudentFlag(category: FlagCategory): category is StudentFlagCategory {
  return category in STUDENT_FLAG_STEPS;
}

/** A mastered flag is never due again. */
export function isMastered(category: FlagCategory, sm2: Pick<SM2Data, 'repetitions'>): boolean {
  return isStudentFlag(category) && sm2.repetitions >= PASSES_TO_MASTER;
}
