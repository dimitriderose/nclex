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
 * annotation sync timestamp, spaced-repetition progress, each book's highlights and
 * bookmarks, and the study-plan practice counts in sessionStorage. (Reading positions, exam
 * and NGN progress are not stored in the browser.)
 *
 * Data saved before keys named a student goes to the first student signed in afterwards.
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
// Who took over the data whose keys name nobody. Only they may, so that what a failed write
// left behind does not pass to the next person.
const ADOPTER_KEY = 'nclex:study_data_adopter'

let clearCount = 0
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
  return key === ADOPTER_KEY || KEYS.some((base) => key === base || key.startsWith(base + USER_MARK))
}

export function setStudyDataUser(userId: string | null): void {
  if (userId === currentUser) return
  currentUser = userId
  if (userId) adoptUnnamedData(userId)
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

// Queues and saved lists are arrays, spaced-repetition progress is an object, and the rest
// are timestamps, of which the newer is kept.
function merge(older: string, newer: string): string {
  if (!/^[[{]/.test(older)) return newer
  const a = JSON.parse(older)
  const b = JSON.parse(newer)
  if (!Array.isArray(a)) return JSON.stringify({ ...a, ...b })
  const idOf = (item: { id?: string; clientId?: string }) => item.clientId ?? item.id
  const replaced = new Set(b.map(idOf))
  return JSON.stringify([...a.filter((item) => !replaced.has(idOf(item))), ...b])
}

// Never throws. The old key is removed only once the new one is saved.
function adoptUnnamedData(userId: string): void {
  try {
    const adopter = localStorage.getItem(ADOPTER_KEY)
    if (adopter === null) localStorage.setItem(ADOPTER_KEY, userId)
    else if (adopter !== userId) return
    for (const key of Object.keys(localStorage).filter(isUnnamedKey)) {
      try {
        const older = localStorage.getItem(key) as string
        const target = studyKey(key, userId)
        const newer = localStorage.getItem(target)
        localStorage.setItem(target, newer === null ? older : merge(older, newer))
        localStorage.removeItem(key)
      } catch (e) {
        console.warn(`Could not move ${key}:`, e)
      }
    }
  } catch (e) {
    console.warn('Could not move study data:', e)
  }
}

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
    perBook = Object.keys(localStorage).filter(
      (key) =>
        KEY_PREFIXES.some((prefix) => key.startsWith(prefix)) &&
        (isUnnamedKey(key) || (currentUser !== null && key.endsWith(USER_MARK + currentUser))),
    )
  } catch (e) {
    console.warn('Could not list study data:', e)
  }
  const own = currentUser ? KEYS.map((key) => studyKey(key)) : []
  for (const key of [...KEYS, ...own, ...perBook]) {
    try {
      localStorage.removeItem(key)
    } catch (e) {
      console.warn(`Could not remove ${key}:`, e)
    }
  }
}
