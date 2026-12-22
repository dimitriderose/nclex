/**
 * The signed-in student's own study data in this browser. Several students may share a
 * browser, so each key names its student: get it from studyKey() at the time of use, or, when
 * the write follows an await, for the student captured before it. App sets the student before
 * any signed-in component renders. Logout keeps the data, so unsent changes are sent when
 * that student is next signed in here. Study-plan practice counts are the exception: they
 * are cleared at logout, or browser Back would show them to the next person. Deleting the
 * account clears that student's data only.
 *
 * Per student: queued stats/flag/history changes, queued bookmark and highlight changes, the
 * annotation sync time of each book, spaced-repetition progress, each book's highlights and
 * bookmarks, and the study-plan practice counts in sessionStorage. (Reading positions, exam
 * and NGN progress are not stored in the browser.)
 *
 * Data saved before keys named a student is moved to the student whom the page load finds
 * still signed in. A sign-in with the login form removes it, as it could be anyone's.
 *
 * Tabs share cookies, so each sign-in is also announced to the other tabs.
 *
 * Shared, because it is shared content or a display preference: static modules
 * (nclex:<module>), db:meta, the offline question bank, the textbooks in IndexedDB, reader
 * font size, font, line height, margin and theme, and the reader-debug switch.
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
// Comes between a key and its student. Book keys may contain a colon, so a colon is not enough.
const USER_MARK = ':user:'
// The student of the latest sign-in in any tab.
const SIGNED_IN_KEY = 'nclex:signed_in_user'

const clearCounts = new Map<string | null, number>()
let plannedClearCount = 0
let currentUser: string | null = null
const userListeners = new Set<() => void>()

export function getStudyDataUser(): string | null {
  return currentUser
}

export function studyKey(base: string, userId: string | null = currentUser): string {
  return userId ? `${base}${USER_MARK}${userId}` : base
}

/** True for the `nclex:` keys that hold study data, not content. */
export function isStudyDataKey(key: string): boolean {
  return key === SIGNED_IN_KEY || KEYS.some((base) => key === base || key.startsWith(base + USER_MARK))
}

/** `freshSignIn`: with the login form, not a login that the page load found. */
export function setStudyDataUser(userId: string | null, freshSignIn = false): void {
  if (userId === currentUser) return
  currentUser = userId
  if (userId) {
    settleUnnamedData(userId, !freshSignIn)
    announceSignIn(userId)
  }
  userListeners.forEach((listener) => listener())
}

/** Returns an unsubscribe function. */
export function onStudyDataUserChange(listener: () => void): () => void {
  userListeners.add(listener)
  return () => {
    userListeners.delete(listener)
  }
}

function isUnnamedKey(key: string): boolean {
  return KEYS.includes(key) || (KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) && !key.includes(USER_MARK))
}

// Never throws.
function settleUnnamedData(userId: string, theirs: boolean): void {
  try {
    for (const key of Object.keys(localStorage).filter(isUnnamedKey)) {
      try {
        const value = localStorage.getItem(key) as string
        const target = studyKey(key, userId)
        // The old sync time covered books that were never fetched.
        const move = theirs && key !== 'nclex:last_annotation_sync' && localStorage.getItem(target) === null
        // Removed first, so that moving takes no extra space.
        localStorage.removeItem(key)
        if (!move) continue
        try {
          localStorage.setItem(target, value)
        } catch (e) {
          localStorage.setItem(key, value)
          throw e
        }
      } catch (e) {
        console.warn(`Could not move ${key}:`, e)
      }
    }
  } catch (e) {
    console.warn('Could not move study data:', e)
  }
}

function announceSignIn(userId: string): void {
  try {
    localStorage.setItem(SIGNED_IN_KEY, userId)
  } catch (e) {
    console.warn('Could not tell other tabs about the sign-in:', e)
  }
}

/** Called when another tab signs in as a different student. Returns an unsubscribe function. */
export function onOtherStudentSignIn(listener: () => void): () => void {
  const check = (event: StorageEvent) => {
    if (event.key === SIGNED_IN_KEY && event.newValue && event.newValue !== currentUser) listener()
  }
  window.addEventListener('storage', check)
  return () => window.removeEventListener('storage', check)
}

/**
 * Call before an await that is followed by a write of study data. The returned function says
 * whether the current student's data was cleared in the meantime, in which case the write must
 * be dropped.
 */
export function watchForStudyDataClear(): () => boolean {
  const student = currentUser
  const startedAt = clearCounts.get(student)
  return () => clearCounts.get(student) !== startedAt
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
  clearCounts.set(currentUser, (clearCounts.get(currentUser) ?? 0) + 1)
  clearPlannedProgress()
  if (!currentUser) return
  let perBook: string[] = []
  try {
    perBook = Object.keys(localStorage).filter(
      (key) => KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) && key.endsWith(USER_MARK + currentUser),
    )
  } catch (e) {
    console.warn('Could not list study data:', e)
  }
  for (const key of [...KEYS.map((base) => studyKey(base)), ...perBook]) {
    try {
      localStorage.removeItem(key)
    } catch (e) {
      console.warn(`Could not remove ${key}:`, e)
    }
  }
}
