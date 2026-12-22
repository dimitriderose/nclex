import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { clearUserStudyData, watchForStudyDataClear } from '../../services/user-study-data'
import { syncQueue } from '../../services/sync-queue'
import { annotationSync } from '../../services/annotation-sync'
import { spacedRepetitionService } from '../../services/spaced-repetition'
import { api } from '../../services/api'
import type { FlaggedQuestion } from '../../types'

const PERSONAL = [
  'nclex:sync_queue',
  'nclex:bookmark_queue',
  'nclex:highlight_queue',
  'nclex:last_annotation_sync',
  'nclex:sm2_data',
  'nclex:sm2_reconciled',
  'reader-highlights-book-1',
  'reader-bookmarks-book-1',
]
const SHARED = [
  'nclex:drugs',
  'db:meta',
  'nclex:offline_bank',
  'nclex:offline_bank_meta',
  'reader-fs',
  'reader-font',
  'reader-lh',
  'reader-margin',
  'reader-theme',
  'reader-debug',
]

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('clearUserStudyData', () => {
  it('removes the student data and keeps shared content and preferences', () => {
    for (const key of [...PERSONAL, ...SHARED]) localStorage.setItem(key, 'x')

    clearUserStudyData()

    expect(Object.keys(localStorage).sort()).toEqual([...SHARED].sort())
  })

  it('does not throw when storage fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied')
    })

    expect(() => clearUserStudyData()).not.toThrow()
    expect(remove.mock.calls.length).toBeGreaterThan(1)
  })

  it('tells work already in progress that the data was cleared', () => {
    const cleared = watchForStudyDataClear()
    expect(cleared()).toBe(false)
    clearUserStudyData()
    expect(cleared()).toBe(true)
  })
})

// Requests still in flight when the account is deleted must not write the data back.
describe('work in flight during deletion', () => {
  function clearThen<T>(result: T) {
    return async () => {
      clearUserStudyData()
      return result
    }
  }

  function clearThenFail() {
    return async (): Promise<never> => {
      clearUserStudyData()
      throw new Error('gone')
    }
  }

  function expectNothingStored() {
    expect(PERSONAL.filter((key) => localStorage.getItem(key) !== null)).toEqual([])
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('drops the rest of a sync queue flush', async () => {
    syncQueue.enqueue('history_append', { n: 1 })
    syncQueue.enqueue('history_append', { n: 2 })
    const append = vi.spyOn(api, 'appendHistory').mockImplementation(clearThenFail())

    await syncQueue.flush()

    expect(append).toHaveBeenCalledTimes(1)
    expectNothingStored()
  })

  it.each([
    ['succeeds', clearThen({ bookmarks: [], serverTime: 'now' })],
    ['fails', clearThenFail()],
  ])('writes nothing when a bookmark push %s', async (_name, push) => {
    annotationSync.enqueueBookmark('upsert', { clientId: 'b', contentKey: 'k' })
    annotationSync.enqueueHighlight('upsert', { id: 'h', contentKey: 'k' })
    vi.spyOn(api, 'syncBookmarks').mockImplementation(push)
    const highlights = vi.spyOn(api, 'syncHighlights')
    const pull = vi.spyOn(api, 'getBookmarks')

    expect(await annotationSync.fullSync('k')).toBeNull()

    expect(highlights).not.toHaveBeenCalled()
    expect(pull).not.toHaveBeenCalled()
    expectNothingStored()
  })

  it.each([
    ['succeeds', clearThen({ highlights: [], serverTime: 'now' })],
    ['fails', clearThenFail()],
  ])('writes nothing when a highlight push %s', async (_name, push) => {
    annotationSync.enqueueHighlight('upsert', { id: 'h', contentKey: 'k' })
    vi.spyOn(api, 'syncHighlights').mockImplementation(push)

    expect(await annotationSync.fullSync('k')).toBeNull()

    expectNothingStored()
  })

  it('discards a first pull', async () => {
    vi.spyOn(api, 'getBookmarks').mockImplementation(clearThen([]))
    vi.spyOn(api, 'getHighlights').mockResolvedValue([])

    expect(await annotationSync.pullChanges()).toBeNull()

    expectNothingStored()
  })

  it('discards a delta pull', async () => {
    localStorage.setItem('nclex:last_annotation_sync', 'before')
    vi.spyOn(api, 'getAnnotationChanges').mockImplementation(
      clearThen({ bookmarks: [], highlights: [], serverTime: 'now' }),
    )

    expect(await annotationSync.pullChanges()).toBeNull()

    expectNothingStored()
  })

  it.each([
    ['succeeds', clearThen({} as FlaggedQuestion)],
    ['fails', clearThenFail()],
  ])('stops spaced-repetition reconciliation when a push %s', async (_name, push) => {
    const sm2 = spacedRepetitionService.getSM2Data('a')
    spacedRepetitionService.saveSM2Data('a', sm2)
    spacedRepetitionService.saveSM2Data('b', sm2)
    const update = vi.spyOn(api, 'updateFlagReview').mockImplementation(push)

    await spacedRepetitionService.reconcileWithBackend([{ id: 'a' }, { id: 'b' }] as FlaggedQuestion[])

    expect(update).toHaveBeenCalledTimes(1)
    expectNothingStored()
  })
})
