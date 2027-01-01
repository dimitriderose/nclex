import { api } from './api'
import { readerLog } from '../reader/readerLogger'
import { withTimeout } from './session'
import { getStudyDataUser, studyKey, watchForStudyDataClear } from './user-study-data'
import { isSignedInAs, keepsQueued } from './sync-queue'
import type {
  BookmarkDTO,
  BookmarkSyncItem,
  HighlightDTO,
  HighlightSyncItem,
} from '../types'

// ──────────────────────────────────────────────
// Queue entry shape
// ──────────────────────────────────────────────

interface SyncQueueEntry {
  clientId: string
  action: 'upsert' | 'delete'
  contentKey: string
  data: Record<string, unknown>
  timestamp: string
  retries: number
}

// ──────────────────────────────────────────────
// Storage keys
// ──────────────────────────────────────────────

const BOOKMARK_QUEUE_KEY = 'nclex:bookmark_queue'
const HIGHLIGHT_QUEUE_KEY = 'nclex:highlight_queue'
const LAST_SYNC_KEY = 'nclex:last_annotation_sync'

const EPOCH = new Date(0).toISOString()

// The server stamps a change when its transaction starts, so one committed just after a pull can
// carry a time before that pull's serverTime.
const PULL_OVERLAP_MS = 5 * 60_000

// Covers a whole sync request: a login renewal (which may wait 30s for another tab, then
// make two 15s requests) and the retries with their backoff.
const SYNC_TIMEOUT_MS = 90_000

// ──────────────────────────────────────────────
// Internal helpers
// ──────────────────────────────────────────────

function readQueue(key: string): SyncQueueEntry[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    return JSON.parse(raw) as SyncQueueEntry[]
  } catch {
    readerLog.warn('sync.queue_read_failed', { key })
    return []
  }
}

function writeQueue(key: string, entries: SyncQueueEntry[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(entries))
    return true
  } catch {
    readerLog.warn('sync.queue_write_failed', { key })
    return false
  }
}

// One time per book, as a first pull fetches only that book. '' stands for all books.
function readLastSyncs(student: string | null): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(studyKey(LAST_SYNC_KEY, student)) ?? '{}')
  } catch {
    readerLog.warn('sync.last_sync_read_failed', { key: LAST_SYNC_KEY })
    return {}
  }
}

// Only a pull may call this: after a push, changes made elsewhere before it would be skipped.
function setLastSync(ts: string, student: string | null, contentKey: string): void {
  try {
    const times = { ...readLastSyncs(student), [contentKey]: ts }
    localStorage.setItem(studyKey(LAST_SYNC_KEY, student), JSON.stringify(times))
  } catch {
    readerLog.warn('sync.last_sync_write_failed', { key: LAST_SYNC_KEY })
  }
}

/**
 * Coalesce a new entry into the queue: it replaces any entry with the same clientId, and goes
 * last, because changes under different clientIds can be about the same page.
 */
function coalesce(queue: SyncQueueEntry[], entry: SyncQueueEntry): SyncQueueEntry[] {
  return [...queue.filter((e) => e.clientId !== entry.clientId), entry]
}

// Changes to one page must stay in order, so they share a key and move together.
function pageOf({ clientId, contentKey, data }: SyncQueueEntry): string {
  return JSON.stringify(data.page === undefined ? [clientId] : [contentKey, data.page])
}

// The maxAttempts argument of a sync request, left out for the default.
type Attempts = [maxAttempts?: number]

/**
 * Send one student's queue in batches that stay within server limits, then remove from it
 * what was sent. Entries added or changed meanwhile stay queued, and those replaced or removed
 * before their turn are not sent.
 * The server saves a batch in one transaction, so a failing one is split to find the entry at fault.
 */
async function pushQueue(
  type: 'bookmarks' | 'highlights',
  baseKey: string,
  student: string,
  queue: SyncQueueEntry[],
  send: (batch: SyncQueueEntry[], signal: AbortSignal, ...attempts: Attempts) => Promise<unknown>,
  cleared: () => boolean,
): Promise<void> {
  const BATCH_SIZE = 500
  const key = studyKey(baseKey, student)
  const sent = new Set<string>()
  const failedPages = new Set<string>()
  const counted = new Set<string>()
  const batches: SyncQueueEntry[][] = []
  for (let i = 0; i < queue.length; i += BATCH_SIZE) batches.push(queue.slice(i, i + BATCH_SIZE))
  const halves = new WeakSet<SyncQueueEntry[]>()
  let failuresInARow = 0
  try {
    let batch: SyncQueueEntry[] | undefined
    while ((batch = batches.shift())) {
      if (cleared() || getStudyDataUser() !== student) break
      // Another tab may have sent a newer change since the push began.
      const current = new Set(readQueue(key).map((e) => JSON.stringify(e)))
      const items = batch.filter((e) => current.has(JSON.stringify(e)))
      if (items.length === 0) continue
      // Each try takes seconds and the pull waits, so the requests of a split get one.
      const attempts: Attempts = halves.has(batch) ? [1] : []
      try {
        await withTimeout(SYNC_TIMEOUT_MS, (signal) => send(items, signal, ...attempts))
      } catch (err) {
        if (cleared()) return
        const { status = 0 } = (err ?? {}) as { status?: number }
        const atFault = status === 500 || (status >= 400 && status < 500 && !keepsQueued(err))
        if (!atFault || getStudyDataUser() !== student) throw err
        readerLog.error(`sync.push_${type}_refused`, err, { count: items.length })
        if (items.length > 1) {
          const half = Math.ceil(items.length / 2)
          const split = [items.slice(0, half), items.slice(half)]
          split.forEach((part) => halves.add(part))
          batches.unshift(...split)
          continue
        }
        failedPages.add(pageOf(items[0]))
        if (!keepsQueued(err)) counted.add(JSON.stringify(items[0]))
        // This many with none accepted between them: more likely the server than the entries.
        if (++failuresInARow >= 3) break
        continue
      }
      if (cleared()) return
      failuresInARow = 0
      items.forEach((e) => sent.add(JSON.stringify(e)))
    }
    readerLog.info(`sync.push_${type}_complete`, { count: sent.size })
  } catch (err) {
    readerLog.error(`sync.push_${type}_failed`, err)
    if (!keepsQueued(err) && getStudyDataUser() === student) {
      queue.forEach((e) => counted.add(JSON.stringify(e)))
    }
  }
  if (cleared()) return

  // Increment retries of what failed, drop entries that exceed max. What failed on its own goes
  // last, with the rest of its page, or a few at the front would end every push before the rest.
  const unsent = readQueue(key)
    .filter((e) => !sent.has(JSON.stringify(e)))
    .sort((a, b) => Number(failedPages.has(pageOf(a))) - Number(failedPages.has(pageOf(b))))
    .map((e) => (counted.has(JSON.stringify(e)) ? { ...e, retries: e.retries + 1 } : e))
  const kept = unsent.filter((e) => e.retries <= 5)
  if (kept.length < unsent.length) {
    readerLog.warn('sync.entries_dropped', { type, dropped: unsent.length - kept.length })
  }
  writeQueue(key, kept)
}

// Pushes of one student take turns: they all send the same queues, so a retried older
// change could otherwise arrive after a newer one. Only one push waits for the running one,
// or each caller would use up a retry of the same failing entries.
const runningPushes = new Map<string, Promise<void>>()
const waitingPushes = new Map<string, Promise<void>>()

async function pushQueues(student: string): Promise<void> {
  // The student may have changed while this waited for an earlier push.
  if (getStudyDataUser() !== student) return
  // Checked after every request: once the data is cleared, nothing here may write it back.
  const cleared = watchForStudyDataClear()
  const bQueue = readQueue(studyKey(BOOKMARK_QUEUE_KEY, student))
  const hQueue = readQueue(studyKey(HIGHLIGHT_QUEUE_KEY, student))
  readerLog.info('sync.push_start', { bookmarkQueueSize: bQueue.length, highlightQueueSize: hQueue.length })
  if (bQueue.length === 0 && hQueue.length === 0) return
  if (!(await isSignedInAs(student))) return

  // Push bookmarks
  try {
    if (bQueue.length > 0) {
      await pushQueue('bookmarks', BOOKMARK_QUEUE_KEY, student, bQueue, (batch, signal, ...attempts) => {
        const items: BookmarkSyncItem[] = batch.map((e) => ({
          clientId: e.clientId,
          contentKey: e.contentKey,
          page: (e.data.page as number) ?? 0,
          label: (e.data.label as string) ?? '',
          action: e.action,
        }))
        return api.syncBookmarks(items, signal, ...attempts)
      }, cleared)
    }
  } catch (err) {
    readerLog.error('sync.push_bookmarks_queue_failed', err)
  }

  // Push highlights
  try {
    if (hQueue.length > 0) {
      await pushQueue('highlights', HIGHLIGHT_QUEUE_KEY, student, hQueue, (batch, signal, ...attempts) => {
        const items: HighlightSyncItem[] = batch.map((e) => ({
          clientId: e.clientId,
          contentKey: e.contentKey,
          color: (e.data.color as string) ?? 'yellow',
          text: (e.data.text as string) ?? '',
          note: (e.data.note as string) ?? '',
          startXpath: (e.data.startXpath as string) ?? '',
          startOffset: (e.data.startOffset as number) ?? 0,
          endXpath: (e.data.endXpath as string) ?? '',
          endOffset: (e.data.endOffset as number) ?? 0,
          action: e.action,
        }))
        return api.syncHighlights(items, signal, ...attempts)
      }, cleared)
    }
  } catch (err) {
    readerLog.error('sync.push_highlights_queue_failed', err)
  }
}

/** clientIds of the student's bookmarks and highlights with a change still to be sent. */
function queuedClientIds(student: string | null): string[] {
  return [BOOKMARK_QUEUE_KEY, HIGHLIGHT_QUEUE_KEY].flatMap((key) =>
    readQueue(studyKey(key, student)).map((e) => e.clientId),
  )
}

// ──────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────

const activeSyncs = new Map<string, Promise<{ bookmarks: BookmarkDTO[]; highlights: HighlightDTO[] } | null>>()

export const annotationSync = {
  /**
   * Enqueue a bookmark change (upsert or delete).
   * Coalesces with any existing entry for the same clientId.
   */
  enqueueBookmark(
    action: 'upsert' | 'delete',
    bookmark: { clientId: string; contentKey: string; [key: string]: unknown },
  ): void {
    try {
      const entry: SyncQueueEntry = {
        clientId: bookmark.clientId,
        action,
        contentKey: bookmark.contentKey as string,
        data: bookmark as Record<string, unknown>,
        timestamp: new Date().toISOString(),
        retries: 0,
      }
      const key = studyKey(BOOKMARK_QUEUE_KEY)
      const success = writeQueue(key, coalesce(readQueue(key), entry))
      if (!success) {
        readerLog.error('sync.enqueue_bookmark_failed', new Error('localStorage quota exceeded'), { clientId: bookmark.clientId })
      }
    } catch (err) {
      readerLog.error('sync.enqueue_bookmark_failed', err)
    }
  },

  /** clientIds of the student's bookmarks still waiting to be sent. */
  queuedBookmarkUpserts(student: string | null): Set<string> {
    const queue = readQueue(studyKey(BOOKMARK_QUEUE_KEY, student))
    return new Set(queue.filter((e) => e.action === 'upsert').map((e) => e.clientId))
  },

  /**
   * Enqueue a highlight change (upsert or delete).
   */
  enqueueHighlight(
    action: 'upsert' | 'delete',
    highlight: { id: string; contentKey: string; [key: string]: unknown },
  ): void {
    try {
      const entry: SyncQueueEntry = {
        clientId: highlight.id,
        action,
        contentKey: highlight.contentKey as string,
        data: highlight as Record<string, unknown>,
        timestamp: new Date().toISOString(),
        retries: 0,
      }
      const key = studyKey(HIGHLIGHT_QUEUE_KEY)
      const success = writeQueue(key, coalesce(readQueue(key), entry))
      if (!success) {
        readerLog.error('sync.enqueue_highlight_failed', new Error('localStorage quota exceeded'), { id: highlight.id })
      }
    } catch (err) {
      readerLog.error('sync.enqueue_highlight_failed', err)
    }
  },

  /**
   * Push all queued changes to the server.
   * Successfully synced entries are removed from the queue.
   * Failed entries have their retry count incremented (dropped after 5 retries), unless
   * the failure was a timeout, an expired login, an unreachable or busy server, or a server
   * fault. A batch that gets a 500 or a refusal is split, so only the entry at fault is held back.
   * Callers that arrive while a push is running share the one that follows it.
   */
  async pushChanges(): Promise<void> {
    const student = getStudyDataUser()
    if (student === null) return
    let push = waitingPushes.get(student)
    if (!push) {
      push = (runningPushes.get(student) ?? Promise.resolve()).then(() => {
        // The queues are read from here on, so later callers need another push.
        waitingPushes.delete(student)
        const run = pushQueues(student)
        runningPushes.set(student, run.catch(() => {}))
        return run
      })
      waitingPushes.set(student, push)
    }
    return push
  },

  /**
   * Pull changes from the server since last sync.
   * Returns the server data for the caller to merge into local state.
   */
  async pullChanges(
    contentKey?: string,
  ): Promise<{ bookmarks: BookmarkDTO[]; highlights: HighlightDTO[] } | null> {
    const student = getStudyDataUser()
    const cleared = watchForStudyDataClear()
    // What arrives after the student has changed is not saved or returned.
    const stale = () => cleared() || getStudyDataUser() !== student
    try {
      // Or another student's annotations would be saved as this one's.
      if (student !== null && !(await isSignedInAs(student))) return null
      if (stale()) return null
      const book = contentKey ?? ''
      // A first pull also asks for changes: unlike the lists, they include deletions.
      const saved = Date.parse(readLastSyncs(student)[book] ?? '')
      const since = Number.isNaN(saved) ? EPOCH : new Date(saved - PULL_OVERLAP_MS).toISOString()
      readerLog.info('sync.pull_start', { since, contentKey })
      // Read on both sides of the request: another tab may send a change while it is on its way.
      const queuedBefore = queuedClientIds(student)
      const result = await withTimeout(SYNC_TIMEOUT_MS, (signal) => api.getAnnotationChanges(since, signal))
      if (stale()) return null
      if (result.serverTime) {
        setLastSync(result.serverTime, student, book)
      }
      // The changes cover every book.
      const inBook = (item: { contentKey: string }) => !contentKey || item.contentKey === contentKey
      // A live row is older than a change still to be sent, and would undo it here.
      const queued = new Set([...queuedBefore, ...queuedClientIds(student)])
      const wanted = (item: { clientId: string; contentKey: string; deletedAt?: string | null }) =>
        inBook(item) && (!!item.deletedAt || !queued.has(item.clientId))
      const bookmarks = result.bookmarks.filter(wanted)
      const highlights = result.highlights.filter(wanted)
      readerLog.info('sync.pull_complete', { bookmarks: bookmarks.length, highlights: highlights.length })
      return { bookmarks, highlights }
    } catch (err) {
      readerLog.error('sync.pull_failed', err)
      return null
    }
  },

  /**
   * Full sync: push local changes first, then pull server changes.
   * Callers that arrive while the same student's sync of this book is running share its result.
   */
  async fullSync(
    contentKey?: string,
  ): Promise<{ bookmarks: BookmarkDTO[]; highlights: HighlightDTO[] } | null> {
    const key = JSON.stringify([getStudyDataUser(), contentKey])
    const active = activeSyncs.get(key)
    if (active) {
      readerLog.info('sync.deduplicated')
      return active
    }
    const sync = this._doFullSync(contentKey)
    activeSyncs.set(key, sync)
    try {
      return await sync
    } finally {
      activeSyncs.delete(key)
    }
  },

  async _doFullSync(
    contentKey?: string,
  ): Promise<{ bookmarks: BookmarkDTO[]; highlights: HighlightDTO[] } | null> {
    readerLog.info('sync.full_start', { contentKey })
    const student = getStudyDataUser()
    const cleared = watchForStudyDataClear()
    try {
      await this.pushChanges()
      if (cleared() || getStudyDataUser() !== student) return null
      const result = await this.pullChanges(contentKey)
      readerLog.info('sync.full_complete', { contentKey })
      return result
    } catch (err) {
      readerLog.error('sync.full_failed', err)
      return null
    }
  },
}
