/**
 * The SM-2 sums, apart from storage and syncing so that the sync queue can use them too.
 */

import type { FlaggedQuestion } from '../types';
import type { SM2Data } from '../types/content';

/** A grade given to a missed question under its stand-in id, and when. */
export type StandInGrade = [grade: number, at: string];

/**
 * SM-2 Algorithm implementation
 * Grade: 0-5 (0=complete blackout, 5=perfect response)
 */
export function calculateSM2(
  current: SM2Data,
  grade: number,
  at = new Date()
): SM2Data {
  const clampedGrade = Math.max(0, Math.min(5, grade));

  let { easeFactor, interval, repetitions } = current;

  if (clampedGrade >= 3) {
    // Correct response
    if (repetitions === 0) {
      interval = 1;
    } else if (repetitions === 1) {
      interval = 6;
    } else {
      interval = Math.round(interval * easeFactor);
    }
    repetitions++;
  } else {
    // Incorrect response - reset
    repetitions = 0;
    interval = 1;
  }

  // Update ease factor
  easeFactor = easeFactor + (0.1 - (5 - clampedGrade) * (0.08 + (5 - clampedGrade) * 0.02));
  easeFactor = Math.max(1.3, easeFactor); // Minimum EF is 1.3

  const nextReviewDate = new Date(at);
  nextReviewDate.setDate(nextReviewDate.getDate() + interval);
  // Due from the start of that day, so "Tomorrow" means tomorrow morning too.
  nextReviewDate.setHours(0, 0, 0, 0);

  return {
    easeFactor,
    interval,
    repetitions,
    nextReviewDate: nextReviewDate.toISOString(),
    lastReviewDate: at.toISOString(),
    lastGrade: clampedGrade,
  };
}

/**
 * True once a backend flag carries durable SM-2 progress — i.e. it's been reviewed at
 * least once via the new PATCH /api/flags/{id}/review path (repetitionCount > 0 or
 * lastReviewedAt set). Flags that only have the column defaults (easinessFactor 2.5,
 * repetitionCount 0, no lastReviewedAt) haven't been reviewed under the durable scheme yet
 * — either they're brand new, or their progress still only lives in localStorage pending
 * reconciliation.
 */
export function hasBackendProgress(flag: FlaggedQuestion): boolean {
  return (flag.repetitionCount ?? 0) > 0 || !!flag.lastReviewedAt;
}

/**
 * Hydrates SM2Data straight from a backend flag's durable SM-2 columns (V8 migration) —
 * this is what lets the review queue survive a refresh/cache-clear/different device.
 */
export function sm2FromFlag(flag: FlaggedQuestion): SM2Data {
  return {
    easeFactor: flag.easinessFactor ?? 2.5,
    interval: flag.intervalDays ?? 0,
    repetitions: flag.repetitionCount ?? 0,
    nextReviewDate: flag.nextReviewDate ?? new Date().toISOString(),
    lastReviewDate: flag.lastReviewedAt ?? new Date().toISOString(),
    lastGrade: 0, // not persisted server-side; only meaningful within a single review session
  };
}

export function toColumns(sm2: SM2Data) {
  return {
    easinessFactor: sm2.easeFactor,
    repetitionCount: sm2.repetitions,
    intervalDays: sm2.interval,
    nextReviewDate: sm2.nextReviewDate,
    lastReviewedAt: sm2.lastReviewDate,
  };
}

/**
 * A grade given to a stand-in starts from a blank schedule. Where the server's flag already has
 * progress, this works it out again from there. Null when the flag has these grades, or newer ones.
 * Where the flag holds a grade that is being changed (`replaces`), it is not built on: the new one
 * goes on `base`, the flag as it was before that grade, or failing that stands as worked out here.
 */
export function regrade<T>(
  flag: FlaggedQuestion,
  columns: T,
  grades?: StandInGrade[],
  replaces?: string[],
  base?: FlaggedQuestion
): T | ReturnType<typeof toColumns> | null {
  if (!grades) return columns;
  const held = Date.parse(flag.lastReviewedAt ?? '');
  const holdsReplaced = !!replaces?.some((at) => Date.parse(at) === held);
  const from = holdsReplaced ? base : flag;
  if (!from || !hasBackendProgress(from)) return columns;
  const seen = Date.parse(from.lastReviewedAt ?? '');
  const unseen = grades.filter(([, at]) => !(Date.parse(at) <= seen));
  if (unseen.length === 0) return null;
  return toColumns(unseen.reduce((sm2, [grade, at]) => calculateSM2(sm2, grade, new Date(at)), sm2FromFlag(from)));
}
