/**
 * The signed-in student's own study data in this browser. Several students may share a
 * browser, so each key names its student: get it from studyKey() at the time of use, or, when
 * the write follows an await, for the student captured before it. App sets the student before
 * any signed-in component renders. Logout keeps the data, so unsent changes are sent when
 * that student is next signed in here. Study-plan practice counts are the exception: they
 * are cleared at logout, and when a tab's next sign-in is someone else's, or browser Back
 * would show them to the next person. Deleting the account clears that student's data only.
 *
 * Per student: queued stats/flag/history changes, queued bookmark and highlight changes, the
 * annotation sync time of each book, spaced-repetition progress, the flags saved for offline review, when a refill of the
 * offline question bank last failed, each book's highlights and
 * bookmarks, the chosen reading voice, whether the first sign-in questions were answered or skipped, the date of the
 * privacy change notice closed here, and
 * the study-plan practice counts in sessionStorage. (Reading positions, exam and NGN progress are not
 * stored in the browser.)
 *
 * Data saved before keys named a student is moved to the student whom the page load finds
 * still signed in. Where they already have data of their own under a key, that stays and the
 * unnamed data is removed; only the queued stats/flag/history changes are joined. A sign-in
 * with the login form removes the unnamed data, as it could be anyone's.
 *
 * Tabs share cookies, so each sign-in is also announced to the other tabs.
 *
 * The last confirmed login (nclex:saved_login, see saved-login.ts) is not study data either, but
 * must not be treated as content. It is removed at logout, session end and account deletion.
 *
 * Shared, because it is shared content or a display preference: static modules
 * (nclex:<module>), db:meta, the offline question bank and case studies, the textbooks in IndexedDB, reader
 * font size, font, line height, margin and theme, Voice's answer length, and the reader-debug
 * switch.
 */

const KEYS = [
  'nclex:sync_queue',
  'nclex:bookmark_queue',
  'nclex:highlight_queue',
  'nclex:last_annotation_sync',
  'nclex:sm2_data',
  'nclex:sm2_reconciled',
  'nclex:review_flags',
  'nclex:welcomed',
  'nclex:privacy_notice',
  'voice-name',
  'nclex:offline_bank_failed_at',
]
const KEY_PREFIXES = ['reader-highlights-', 'reader-bookmarks-']

const PLANNED_PREFIX = 'nclex:planned:'
// In sessionStorage: the student who last signed in in this tab.
const TAB_STUDENT_KEY = 'nclex:tab_student'
// Comes between a key and its student. Book keys may contain a colon, so a colon is not enough.
const USER_MARK = ':user:'
// The student of the latest sign-in in any tab.
const SIGNED_IN_KEY = 'nclex:signed_in_user'
export const SAVED_LOGIN_KEY = 'nclex:saved_login'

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
  return key === SIGNED_IN_KEY || key === SAVED_LOGIN_KEY || KEYS.some((base) => key === base || key.startsWith(base + USER_MARK))
}

/** Whether the signed-in student has answered or skipped the first sign-in questions here. */
export function wasWelcomed(): boolean {
  try {
    return localStorage.getItem(studyKey('nclex:welcomed')) !== null
  } catch (e) {
    console.warn('Could not read whether the welcome was seen:', e)
    return false
  }
}

export function noteWelcomed(userId: string | null = currentUser): void {
  try {
    localStorage.setItem(studyKey('nclex:welcomed', userId), 'true')
  } catch (e) {
    console.warn('Could not save that the welcome was seen:', e)
  }
}

/** `freshSignIn`: with the login form, not a login that the page load found. */
export function setStudyDataUser(userId: string | null, freshSignIn = false): void {
  if (userId === currentUser) return
  currentUser = userId
  if (userId) {
    noteTabStudent(userId)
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

function tabStudent(): string | null {
  try {
    return sessionStorage.getItem(TAB_STUDENT_KEY)
  } catch (e) {
    console.warn('Could not read who last signed in:', e)
    return null
  }
}

function noteTabStudent(userId: string): void {
  const last = tabStudent()
  if (last !== null && last !== userId) clearPlannedProgress()
  try {
    sessionStorage.setItem(TAB_STUDENT_KEY, userId)
  } catch (e) {
    console.warn('Could not save who signed in:', e)
  }
}

// Never throws.
function settleUnnamedData(userId: string, theirs: boolean): void {
  try {
    for (const key of Object.keys(localStorage).filter(isUnnamedKey)) {
      try {
        const value = localStorage.getItem(key) as string
        const target = studyKey(key, userId)
        const own = localStorage.getItem(target)
        let next: string | null = null
        // The old sync time covered books that were never fetched.
        if (theirs && key !== 'nclex:last_annotation_sync') {
          if (own === null) next = value
          // Both sets of changes still have to be sent, and their ids are unique.
          else if (key === 'nclex:sync_queue') next = JSON.stringify([...JSON.parse(value), ...JSON.parse(own)])
        }
        // Removed first, so that moving takes no extra space.
        localStorage.removeItem(key)
        if (next === null) continue
        try {
          localStorage.setItem(target, next)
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
      // With no counts left, there is also no need to remember whose they were.
      if (key.startsWith(PLANNED_PREFIX) || key === TAB_STUDENT_KEY) sessionStorage.removeItem(key)
    }
  } catch (e) {
    console.warn('Could not clear study plan progress:', e)
  }
}

// Never throws: a storage error must not break account deletion.
export function clearUserStudyData(userId: string): void {
  clearCounts.set(userId, (clearCounts.get(userId) ?? 0) + 1)
  // Unless someone else has signed in here since, in which case the counts are theirs.
  const last = tabStudent()
  if (last === null || last === userId) clearPlannedProgress()
  let perBook: string[] = []
  try {
    perBook = Object.keys(localStorage).filter(
      (key) => KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) && key.endsWith(USER_MARK + userId),
    )
  } catch (e) {
    console.warn('Could not list study data:', e)
  }
  for (const key of [...KEYS.map((base) => studyKey(base, userId)), ...perBook]) {
    try {
      localStorage.removeItem(key)
    } catch (e) {
      console.warn(`Could not remove ${key}:`, e)
    }
  }
}
