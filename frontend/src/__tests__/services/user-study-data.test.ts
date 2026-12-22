import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  clearPlannedProgress,
  clearUserStudyData,
  onOtherStudentSignIn,
  plannedProgress,
  setStudyDataUser,
  studyKey,
  watchForStudyDataClear,
} from '../../services/user-study-data'
import { syncQueue } from '../../services/sync-queue'
import { annotationSync } from '../../services/annotation-sync'
import { spacedRepetitionService } from '../../services/spaced-repetition'
import { api } from '../../services/api'
import { localStorageManager } from '../../services/localstorage-manager'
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
  sessionStorage.clear()
})

afterEach(() => {
  setStudyDataUser(null)
  vi.restoreAllMocks()
})

describe('clearUserStudyData', () => {
  it('removes the student data and keeps shared content and preferences', () => {
    setStudyDataUser('u1')
    localStorage.clear()
    for (const key of [...PERSONAL.map((k) => studyKey(k)), ...SHARED]) localStorage.setItem(key, 'x')

    clearUserStudyData('u1')

    expect(Object.keys(localStorage).sort()).toEqual([...SHARED].sort())
  })

  it('does not throw when storage fails', () => {
    setStudyDataUser('u1')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied')
    })

    expect(() => clearUserStudyData('u1')).not.toThrow()
    expect(remove.mock.calls.length).toBeGreaterThan(1)
  })

  it('tells work already in progress that the data was cleared', () => {
    setStudyDataUser('u1')
    const cleared = watchForStudyDataClear()
    expect(cleared()).toBe(false)
    clearUserStudyData('u1')
    expect(cleared()).toBe(true)
  })

  it("does not tell another student's work that it was cleared", () => {
    setStudyDataUser('u1')
    const cleared = watchForStudyDataClear()

    setStudyDataUser('u2')
    clearUserStudyData('u2')

    expect(cleared()).toBe(false)
  })

  it('clears the student asked for, not the one now signed in', () => {
    setStudyDataUser('u1')
    const cleared = watchForStudyDataClear()
    setStudyDataUser('u2')
    plannedProgress('a').save(3)
    for (const student of ['u1', 'u2']) {
      localStorage.setItem(`nclex:sync_queue:user:${student}`, '[]')
      localStorage.setItem(`reader-bookmarks-book-1:user:${student}`, '[]')
    }

    clearUserStudyData('u1')

    expect(cleared()).toBe(true)
    setStudyDataUser(null)
    expect(Object.keys(localStorage).filter((k) => k.endsWith(':user:u1'))).toEqual([])
    expect(localStorage.getItem('nclex:sync_queue:user:u2')).toBe('[]')
    expect(localStorage.getItem('reader-bookmarks-book-1:user:u2')).toBe('[]')
    expect(plannedProgress('a').read()).toBe(3)
  })
})

describe('deleting one of several accounts', () => {
  it("leaves the other student's data alone", () => {
    const keys = (student: string) => PERSONAL.map((key) => `${key}:user:${student}`)
    setStudyDataUser('u1')
    // A book key may hold a colon.
    const colon = 'reader-bookmarks-openrn:pharm'
    for (const key of [...keys('u1'), ...keys('u2'), ...PERSONAL, ...SHARED, `${colon}:user:u2`]) {
      localStorage.setItem(key, 'x')
    }

    clearUserStudyData('u1')

    // Unnamed keys are nobody's, so deletion leaves them.
    expect(Object.keys(localStorage).filter((k) => k !== 'nclex:signed_in_user').sort()).toEqual(
      [...keys('u2'), ...PERSONAL, ...SHARED, `${colon}:user:u2`].sort(),
    )
  })
})

describe('data saved before keys named a student', () => {
  const item = (id: string) => ({ id })
  const stored = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null')
  const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value))
  const MOVED = PERSONAL.filter((key) => key !== 'nclex:last_annotation_sync')

  it('goes to the student whom the page load finds signed in', () => {
    for (const key of PERSONAL) save(key, [item('old')])
    for (const key of SHARED) localStorage.setItem(key, 'x')

    setStudyDataUser('u1')

    for (const key of PERSONAL) expect(localStorage.getItem(key)).toBeNull()
    for (const key of MOVED) expect(stored(`${key}:user:u1`)).toEqual([item('old')])
    // It covered books that were never fetched.
    expect(localStorage.getItem('nclex:last_annotation_sync:user:u1')).toBeNull()
    for (const key of SHARED) expect(localStorage.getItem(key)).toBe('x')
  })

  it('is removed at a sign-in with the login form', () => {
    for (const key of PERSONAL) save(key, [item('old')])
    save('nclex:sync_queue:user:u1', [item('own')])

    setStudyDataUser('u1', true)

    for (const key of PERSONAL) expect(localStorage.getItem(key)).toBeNull()
    expect(stored('nclex:sync_queue:user:u1')).toEqual([item('own')])
    expect(stored('nclex:sm2_data:user:u1')).toBeNull()
  })

  it("is combined with what the student already has, the student's own winning", () => {
    save('nclex:sync_queue', [item('old'), { id: 'both', from: 'unnamed' }])
    save('nclex:sync_queue:user:u1', [{ id: 'both', from: 'own' }, item('new')])
    save('nclex:bookmark_queue', [{ clientId: 'old' }])
    save('nclex:bookmark_queue:user:u1', [])
    save('reader-highlights-book-1', [item('old')])
    save('reader-highlights-book-1:user:u1', [])
    save('nclex:sm2_data', { old: 1, both: 1 })
    save('nclex:sm2_data:user:u1', { both: 2, new: 2 })
    localStorage.setItem('nclex:sm2_reconciled', '2025-01-01T00:00:00Z')
    localStorage.setItem('nclex:sm2_reconciled:user:u1', '2026-01-01T00:00:00Z')

    setStudyDataUser('u1')

    expect(stored('nclex:sync_queue:user:u1')).toEqual([item('old'), { id: 'both', from: 'own' }, item('new')])
    expect(stored('nclex:bookmark_queue:user:u1')).toEqual([{ clientId: 'old' }])
    expect(stored('reader-highlights-book-1:user:u1')).toEqual([item('old')])
    expect(stored('nclex:sm2_data:user:u1')).toEqual({ old: 1, both: 2, new: 2 })
    expect(localStorage.getItem('nclex:sm2_reconciled:user:u1')).toBe('2026-01-01T00:00:00Z')
    expect(Object.keys(localStorage).filter((k) => !k.includes('user'))).toEqual([])
  })

  it('keeps both sides when they cannot be combined and saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    save('nclex:sync_queue', [item('old')])
    save('nclex:sync_queue:user:u1', [item('own')])
    localStorage.setItem('nclex:bookmark_queue', 'not json')
    save('nclex:bookmark_queue:user:u1', [])
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.includes(':user:')) throw new Error('quota')
      setItem.call(this, key, value)
    })

    expect(() => setStudyDataUser('u1')).not.toThrow()

    expect(stored('nclex:sync_queue')).toEqual([item('old')])
    expect(stored('nclex:sync_queue:user:u1')).toEqual([item('own')])
    expect(localStorage.getItem('nclex:bookmark_queue')).toBe('not json')
    expect(stored('nclex:bookmark_queue:user:u1')).toEqual([])
  })

  it('moves without needing twice the space', () => {
    save('nclex:sync_queue', [item('a')])
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.startsWith('nclex:sync_queue:user:') && this.getItem('nclex:sync_queue')) throw new Error('quota')
      setItem.call(this, key, value)
    })

    setStudyDataUser('u1')

    expect(stored('nclex:sync_queue:user:u1')).toEqual([item('a')])
  })

  it('is put back when it cannot be saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    save('nclex:sync_queue', [item('a')])
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.includes(':user:')) throw new Error('quota')
      setItem.call(this, key, value)
    })

    expect(() => setStudyDataUser('u1')).not.toThrow()

    expect(stored('nclex:sync_queue')).toEqual([item('a')])
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('does not throw when storage cannot be read', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })

    expect(() => setStudyDataUser('u1')).not.toThrow()
  })
})

describe('a sign-in in another tab', () => {
  const change = (key: string, newValue: string | null) =>
    window.dispatchEvent(new StorageEvent('storage', { key, newValue }))

  it('is announced to the other tabs', () => {
    setStudyDataUser('u1')
    expect(localStorage.getItem('nclex:signed_in_user')).toBe('u1')

    setStudyDataUser(null)
    expect(localStorage.getItem('nclex:signed_in_user')).toBe('u1')
  })

  it('is reported when it is another student', () => {
    setStudyDataUser('u1')
    const listener = vi.fn()
    const unsubscribe = onOtherStudentSignIn(listener)

    change('nclex:signed_in_user', 'u1')
    change('nclex:signed_in_user', null)
    change('nclex:sync_queue:user:u2', 'u2')
    expect(listener).not.toHaveBeenCalled()

    change('nclex:signed_in_user', 'u2')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    change('nclex:signed_in_user', 'u3')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('study data beside the content', () => {
  it('is not listed, searched or cleared as content', () => {
    localStorage.setItem('nclex:drugs', '{"a":"x"}')
    setStudyDataUser('u1')
    syncQueue.enqueue('history_append', { topic: 'x' })

    expect(localStorageManager.getAllKeys()).toEqual(['drugs'])
    expect(localStorageManager.search('x').map((r) => r.key)).toEqual(['drugs'])
    localStorageManager.clearAll()
    expect(syncQueue.getQueue()).toHaveLength(1)
  })
})

describe('plannedProgress', () => {
  it('keeps a count for each run', () => {
    expect(plannedProgress('a').read()).toBe(0)
    plannedProgress('a').save(6)
    expect(plannedProgress('a').read()).toBe(6)
    expect(plannedProgress('b').read()).toBe(0)
  })

  it.each(['abc', '-1', '2.5', 'Infinity', ''])('reads %j as zero', (stored) => {
    sessionStorage.setItem('nclex:planned:a', stored)
    expect(plannedProgress('a').read()).toBe(0)
  })

  it('does not throw when storage fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    plannedProgress('a').save(1)
    const fail = () => {
      throw new Error('denied')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(fail)

    expect(plannedProgress('a').read()).toBe(0)
    expect(() => plannedProgress('a').save(2)).not.toThrow()
    expect(() => clearPlannedProgress()).not.toThrow()
  })

  it.each([
    ['logout', clearPlannedProgress],
    ['account deletion', () => clearUserStudyData('u1')],
  ])('is cleared at %s, and a late save is dropped', (_name, clear) => {
    const run = plannedProgress('a')
    run.save(6)
    sessionStorage.setItem('other', 'x')

    clear()
    run.save(7)

    expect(Object.keys(sessionStorage)).toEqual(['other'])
  })

  it('is kept for the same student and cleared for another', () => {
    setStudyDataUser('u1')
    plannedProgress('a').save(6)

    setStudyDataUser(null)
    setStudyDataUser('u1', true)
    expect(plannedProgress('a').read()).toBe(6)

    setStudyDataUser(null)
    setStudyDataUser('u2', true)
    expect(plannedProgress('a').read()).toBe(0)
  })
})

// Requests still in flight when the account is deleted must not write the data back.
describe('work in flight during deletion', () => {
  function clearThen<T>(result: T) {
    return async () => {
      clearUserStudyData('u1')
      return result
    }
  }

  function clearThenFail() {
    return async (): Promise<never> => {
      clearUserStudyData('u1')
      throw new Error('gone')
    }
  }

  function expectNothingStored() {
    const keys = [...PERSONAL, ...PERSONAL.map((key) => studyKey(key))]
    expect(keys.filter((key) => localStorage.getItem(key) !== null)).toEqual([])
  }

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(api, 'getMe').mockResolvedValue({ authenticated: true, userId: 'u1' })
    setStudyDataUser('u1')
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
    const pull = vi.spyOn(api, 'getAnnotationChanges')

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
    vi.spyOn(api, 'getAnnotationChanges').mockImplementation(
      clearThen({ bookmarks: [], highlights: [], serverTime: 'now' }),
    )

    expect(await annotationSync.pullChanges()).toBeNull()

    expectNothingStored()
  })

  it('discards a delta pull', async () => {
    localStorage.setItem(studyKey('nclex:last_annotation_sync'), JSON.stringify({ '': 'before' }))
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
