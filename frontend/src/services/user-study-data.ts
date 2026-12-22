/**
 * The signed-in student's own study data in this browser. None of the keys name a user, so
 * it is cleared when the account is deleted, or the next person to sign in would see it and
 * queued changes would sync into their account. Logout keeps it, except for study-plan
 * practice counts: those are cleared at logout too, or browser Back would show them to the
 * next person.
 *
 * Cleared: queued stats/flag/history changes, queued bookmark and highlight changes, the
 * annotation sync timestamp, spaced-repetition progress, each book's highlights and
 * bookmarks, and the study-plan practice counts in sessionStorage. (Reading positions, exam and NGN progress are not stored in the browser.)
 *
 * Kept, because it is shared content or a display preference: static modules (nclex:<module>),
 * db:meta, the offline question bank, the textbooks in IndexedDB, reader font size, font,
 * line height, margin and theme, and the reader-debug switch.
 */

const KEYS = [
  'nclex:sync_queue',
  'nclex:bookmark_queue',
  'nclex:highlight_queue',
  'nclex:last_annotation_sync',
  'nclex:sm2_data',
  'nclex:sm2_reconciled',
]
const KEY_PREFIXES = ['reader-highlights-', 'reader-bookmarks-']

const PLANNED_PREFIX = 'nclex:planned:'

let clearCount = 0
let plannedClearCount = 0

/**
 * Call before an await that is followed by a write of study data. The returned function says
 * whether the data was cleared in the meantime, in which case the write must be dropped.
 */
export function watchForStudyDataClear(): () => boolean {
  const startedAt = clearCount
  return () => clearCount !== startedAt
}

/**
 * The answered count of one study-plan practice run, kept across reload and browser Back.
 * A save is dropped if the counts were cleared after this was called.
 */
export function plannedProgress(id: string) {
  const key = PLANNED_PREFIX + id
  const startedAt = plannedClearCount
  return {
    read(): number {
      try {
        const count = Number(sessionStorage.getItem(key))
        return Number.isInteger(count) && count > 0 ? count : 0
      } catch (e) {
        console.warn('Could not read study plan progress:', e)
        return 0
      }
    },
    save(count: number): void {
      if (plannedClearCount !== startedAt) return
      try {
        sessionStorage.setItem(key, String(count))
      } catch (e) {
        console.warn('Could not save study plan progress:', e)
      }
    },
  }
}

export function clearPlannedProgress(): void {
  plannedClearCount++
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(PLANNED_PREFIX)) sessionStorage.removeItem(key)
    }
  } catch (e) {
    console.warn('Could not clear study plan progress:', e)
  }
}

// Never throws: a storage error must not break account deletion.
export function clearUserStudyData(): void {
  clearCount++
  clearPlannedProgress()
  let perBook: string[] = []
  try {
    perBook = Object.keys(localStorage).filter((key) => KEY_PREFIXES.some((prefix) => key.startsWith(prefix)))
  } catch (e) {
    console.warn('Could not list study data:', e)
  }
  for (const key of [...KEYS, ...perBook]) {
    try {
      localStorage.removeItem(key)
    } catch (e) {
      console.warn(`Could not remove ${key}:`, e)
    }
  }
}
