import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../services/api', () => ({
  api: { getFlags: vi.fn(), getMe: vi.fn(), updateFlagReview: vi.fn(), deleteFlag: vi.fn() },
}))

import { api } from '../../services/api'
import {
  addMissToReviewCopy, loadReviewFlags, patchReviewCopy, patchReviewCopyChoice, refreshReviewCopy, savedReviewFlags,
} from '../../services/review-store'
import { questionService } from '../../services/question-service'
import { createInitialSM2, spacedRepetitionService } from '../../services/spaced-repetition'
import { syncQueue } from '../../services/sync-queue'
import { clearUserStudyData, setStudyDataUser } from '../../services/user-study-data'
import type { FlaggedQuestion } from '../../types'

const COPY_KEY = 'nclex:review_flags:user:u1'
const PAST = '2020-01-01T00:00:00.000Z'

function flag(id: string, overrides: Partial<FlaggedQuestion> = {}): FlaggedQuestion {
  return {
    id, userId: 'u1', topic: 'Test', question: {}, category: 'WRONG', notes: null,
    nextReviewDate: PAST, repetitionCount: 1, createdAt: '', updatedAt: '', ...overrides,
  }
}

const later = { easinessFactor: 2.6, repetitionCount: 2, intervalDays: 6, nextReviewDate: '2099-01-01T00:00:00.000Z', lastReviewedAt: PAST }

const serve = (...flags: FlaggedQuestion[]) => vi.mocked(api.getFlags).mockResolvedValue(flags)
const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
const ids = (flags: FlaggedQuestion[]) => flags.map((f) => f.id)
const stored = () => JSON.parse(localStorage.getItem(COPY_KEY)!) as { savedAt: string; flags: FlaggedQuestion[] }

/** A getFlags call that answers when told to. */
function heldAnswer() {
  let answer!: (flags: FlaggedQuestion[]) => void
  vi.mocked(api.getFlags).mockReturnValue(new Promise((resolve) => { answer = resolve }))
  return (flags: FlaggedQuestion[]) => answer(flags)
}

beforeEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
  vi.mocked(api.getFlags).mockReset()
  vi.mocked(api.getMe).mockReset().mockResolvedValue({ authenticated: true, userId: 'u1' })
  vi.mocked(api.updateFlagReview).mockReset().mockResolvedValue({} as never)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  setStudyDataUser('u1')
})

afterEach(() => setStudyDataUser(null))

describe('loadReviewFlags', () => {
  it("returns the server's flags and saves them, soonest due first and without mastered ones", async () => {
    serve(
      flag('later', { nextReviewDate: '2030-01-01' }),
      flag('mastered', { category: 'GUESSED', repetitionCount: 3 }),
      flag('new', { nextReviewDate: null }),
      flag('soon'),
    )

    const result = await loadReviewFlags()

    expect(result.savedAt).toBeNull()
    expect(result.flags).toHaveLength(4)
    expect(ids(stored().flags)).toEqual(['new', 'soon', 'later'])
  })

  it('uses the saved copy offline, without the network', async () => {
    serve(flag('f1'))
    await loadReviewFlags()
    vi.mocked(api.getFlags).mockClear()
    goOffline()

    const result = await loadReviewFlags()

    expect(ids(result.flags)).toEqual(['f1'])
    expect(result.savedAt).toBe(stored().savedAt)
    expect(api.getFlags).not.toHaveBeenCalled()
  })

  it('uses the saved copy when the fetch fails', async () => {
    serve(flag('f1'))
    await loadReviewFlags()
    vi.mocked(api.getFlags).mockRejectedValue(new Error('boom'))

    expect((await loadReviewFlags()).savedAt).toBe(stored().savedAt)
  })

  it('throws when there is no copy, or it is corrupt', async () => {
    vi.mocked(api.getFlags).mockRejectedValue(new Error('boom'))
    await expect(loadReviewFlags()).rejects.toThrow('boom')

    localStorage.setItem(COPY_KEY, '{nope')
    goOffline()
    await expect(loadReviewFlags()).rejects.toThrow('Offline')
  })

  it('lays unsent grades and removals over a stale answer and the saved copy', async () => {
    syncQueue.enqueueFlagReview({ id: 'f1', ...later })
    syncQueue.enqueue('flag_delete', { id: 'f2' })
    serve(flag('f1'), flag('f2'))

    const { flags } = await loadReviewFlags()

    expect(flags).toEqual([expect.objectContaining({ id: 'f1', ...later })])
    expect(spacedRepetitionService.getDueItems(flags)[0].dueToday).toBe(false)

    localStorage.setItem(COPY_KEY, JSON.stringify({ savedAt: PAST, flags: [flag('f1'), flag('f2')] }))
    goOffline()
    expect((await loadReviewFlags()).flags).toEqual(flags)
  })

  it('keeps a grade that was sent and dequeued while an older answer was on its way', async () => {
    const answer = heldAnswer()
    const load = loadReviewFlags()

    spacedRepetitionService.reviewQuestion('f1', 4)
    await vi.waitFor(() => expect(syncQueue.getQueue()).toEqual([]))
    answer([flag('f1', { repetitionCount: 0 })])

    expect((await load).flags[0].repetitionCount).toBe(1)
    expect(stored().flags[0].repetitionCount).toBe(1)
  })

  it('applies an item that was queued when the fetch began and sent before it ended', async () => {
    const id = syncQueue.enqueueFlagReview({ id: 'f1', ...later })
    const answer = heldAnswer()
    const load = loadReviewFlags()
    syncQueue.remove(id, 'u1')
    answer([flag('f1')])

    expect((await load).flags[0].nextReviewDate).toBe(later.nextReviewDate)
  })

  it.each([
    ['the student changed', () => setStudyDataUser('u2')],
    ['their data was cleared', () => clearUserStudyData('u1')],
  ])('saves and returns nothing when %s mid-fetch', async (_name, happen) => {
    const answer = heldAnswer()
    const load = loadReviewFlags()
    happen()
    answer([flag('f1')])

    await expect(load).rejects.toThrow()
    expect(localStorage.getItem(COPY_KEY)).toBeNull()
    expect(localStorage.getItem('nclex:review_flags:user:u2')).toBeNull()
  })

  it("does not save another account's flags", async () => {
    serve(flag('f1', { userId: 'u2' }))

    await expect(loadReviewFlags()).rejects.toThrow()
    expect(localStorage.getItem(COPY_KEY)).toBeNull()
  })

  it('still returns the flags when the copy cannot be saved', async () => {
    serve(flag('f1'))
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })

    expect(ids((await loadReviewFlags()).flags)).toEqual(['f1'])
  })

  it('stops the copy at about a million characters, keeping the soonest due', async () => {
    const big = { stem: 'x'.repeat(300_000) }
    serve(...[5, 4, 3, 2, 1].map((n) => flag(`f${n}`, { question: big, nextReviewDate: `2020-01-0${n}` })))

    await loadReviewFlags()

    expect(ids(stored().flags)).toEqual(['f1', 'f2', 'f3'])
    expect(localStorage.getItem(COPY_KEY)!.length).toBeLessThanOrEqual(1_000_000)
  })
})

describe('patchReviewCopy', () => {
  it('updates or removes a saved flag, keeping when the copy was saved', async () => {
    serve(flag('f1'), flag('f2'))
    await loadReviewFlags()
    const { savedAt } = stored()

    patchReviewCopy('f1', later)
    patchReviewCopy('f2', null)

    expect(stored()).toEqual({ savedAt, flags: [expect.objectContaining({ id: 'f1', ...later })] })
  })

  it('creates no copy where there is none', () => {
    patchReviewCopy('f1', later)
    expect(localStorage.getItem(COPY_KEY)).toBeNull()
  })
})

describe('refreshReviewCopy', () => {
  it('shares a run that is in flight', async () => {
    const answer = heldAnswer()
    const first = refreshReviewCopy()
    expect(refreshReviewCopy()).toBe(first)
    answer([flag('f1')])
    await first

    expect(api.getFlags).toHaveBeenCalledTimes(1)
    expect(ids(stored().flags)).toEqual(['f1'])
  })

  it('never rejects', async () => {
    vi.mocked(api.getFlags).mockRejectedValue(new Error('boom'))
    await expect(refreshReviewCopy()).resolves.toBeUndefined()
  })

  it.each([
    ['offline', () => goOffline()],
    ['signed out', () => setStudyDataUser(null)],
  ])('does nothing %s', async (_name, arrange) => {
    arrange()
    await refreshReviewCopy()
    expect(api.getFlags).not.toHaveBeenCalled()
  })
})

describe('a grade given offline', () => {
  it('is queued, sent on flush, and not due again', async () => {
    serve(flag('f1'))
    await loadReviewFlags()
    const offline = goOffline()

    const [item] = spacedRepetitionService.getDueItems((await loadReviewFlags()).flags)
    spacedRepetitionService.reviewQuestion('f1', 4, item.sm2)

    expect(api.updateFlagReview).not.toHaveBeenCalled()
    expect(syncQueue.getQueue()).toEqual([expect.objectContaining({ type: 'flag_review' })])
    expect(spacedRepetitionService.getDueCount((await loadReviewFlags()).flags)).toBe(0)

    offline.mockReturnValue(true)
    expect(await syncQueue.flush()).toEqual({ success: 1, failed: 0 })

    expect(api.updateFlagReview).toHaveBeenCalledWith('f1', expect.objectContaining({ repetitionCount: 2 }))
    expect(syncQueue.getQueue()).toEqual([])
    offline.mockReturnValue(false)
    expect(spacedRepetitionService.getDueCount((await loadReviewFlags()).flags)).toBe(0)
  })
})

it("deleting the account removes that student's saved copy", async () => {
  serve(flag('f1'))
  await loadReviewFlags()

  clearUserStudyData('u1')

  expect(localStorage.getItem(COPY_KEY)).toBeNull()
})

describe('reviewQuestion and the queue', () => {
  const columns = () => vi.mocked(api.updateFlagReview).mock.calls.map(([, data]) => data.repetitionCount)

  it('keeps one queued review per flag, the newest', () => {
    goOffline()
    spacedRepetitionService.reviewQuestion('f1', 4)
    spacedRepetitionService.reviewQuestion('f2', 4)
    spacedRepetitionService.reviewQuestion('f1', 1)

    expect(syncQueue.getQueue().map((i) => [i.payload.id, i.payload.repetitionCount])).toEqual([['f2', 1], ['f1', 0]])
  })

  it('dequeues a review the server has, or whose flag is gone', async () => {
    spacedRepetitionService.reviewQuestion('f1', 4)
    vi.mocked(api.updateFlagReview).mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }))
    spacedRepetitionService.reviewQuestion('f2', 4)

    await vi.waitFor(() => expect(syncQueue.getQueue()).toEqual([]))
  })

  it('leaves a failed review queued', async () => {
    vi.mocked(api.updateFlagReview).mockRejectedValue(new TypeError('Failed to fetch'))
    spacedRepetitionService.reviewQuestion('f1', 4)
    await vi.waitFor(() => expect(console.warn).toHaveBeenCalled())

    expect(syncQueue.getQueue()).toHaveLength(1)
  })

  it('waits for a flush that may be sending an older review, so the new one lands last', async () => {
    syncQueue.enqueueFlagReview({ id: 'f1', ...later, repetitionCount: 7 })
    let release!: () => void
    vi.mocked(api.updateFlagReview).mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve({} as never) })
    )
    const flushed = syncQueue.flush()
    await vi.waitFor(() => expect(api.updateFlagReview).toHaveBeenCalledTimes(1))

    spacedRepetitionService.reviewQuestion('f1', 4)
    expect(api.updateFlagReview).toHaveBeenCalledTimes(1)
    release()
    await flushed

    await vi.waitFor(() => expect(syncQueue.getQueue()).toEqual([]))
    expect(columns()).toEqual([7, 1])
  })

  it('does not send a queued review that was replaced since the flush began', async () => {
    syncQueue.enqueue('flag_delete', { id: 'other' })
    syncQueue.enqueueFlagReview({ id: 'f1', ...later, repetitionCount: 7 })
    vi.mocked(api.deleteFlag).mockImplementationOnce(async () => {
      syncQueue.enqueueFlagReview({ id: 'f1', ...later, repetitionCount: 8 })
    })

    await syncQueue.flush()

    expect(api.updateFlagReview).not.toHaveBeenCalled()
    expect(syncQueue.getQueue()).toMatchObject([{ payload: { repetitionCount: 8 } }])
  })

  it.each([
    ['flag_review', 0],
    ['flag_delete', 1],
  ] as const)('a flush drops a %s for a flag that is gone', async (type, success) => {
    const gone = Object.assign(new Error('gone'), { status: 404 })
    vi.mocked(api.updateFlagReview).mockRejectedValue(gone)
    vi.mocked(api.deleteFlag).mockRejectedValue(gone)
    syncQueue.enqueue(type, { id: 'f1' })

    expect(await syncQueue.flush()).toEqual({ success, failed: 0 })
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('still sends an online review when storage is full', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })

    expect(() => spacedRepetitionService.reviewQuestion('f1', 4)).not.toThrow()

    await vi.waitFor(() => expect(api.updateFlagReview).toHaveBeenCalledTimes(1))
  })

  it("does not send a student's review once another has signed in", async () => {
    syncQueue.enqueueFlagReview({ id: 'f1', ...later })
    spacedRepetitionService.reviewQuestion('f1', 4)
    setStudyDataUser('u2')
    await new Promise((resolve) => setTimeout(resolve))

    expect(api.updateFlagReview).not.toHaveBeenCalled()
    expect(syncQueue.getQueue('u1')).toHaveLength(1)
    expect(syncQueue.getQueue('u2')).toEqual([])
  })
})

describe('a queued grade older than the flag', () => {
  it('is not laid over it, comparing times rather than text', async () => {
    // As text, the first of these sorts after the second.
    syncQueue.enqueueFlagReview({ id: 'f1', ...later, lastReviewedAt: '2026-01-01T10:00:00.000Z' })
    syncQueue.enqueueFlagReview({ id: 'f2', ...later, lastReviewedAt: '2026-01-01T10:00:00.500Z' })
    serve(
      flag('f1', { lastReviewedAt: '2026-01-01T11:00:00+00:00' }),
      flag('f2', { lastReviewedAt: '2026-01-01T10:00:00Z' }),
    )

    const { flags } = await loadReviewFlags()

    expect(flags.map((f) => f.repetitionCount)).toEqual([1, 2])
  })
})

describe('a queued question flag', () => {
  const student = (id: string, questionId = 'q1', overrides: Partial<FlaggedQuestion> = {}) =>
    flag(id, { questionId, category: 'GUESSED', lastReviewedAt: PAST, ...overrides })
  const choose = (category: string | null, questionId = 'q1') =>
    syncQueue.enqueue('question_flag', { questionId, category })

  it("removes the student's flag, and no other on the question", async () => {
    choose(null)
    serve(student('s'), flag('w', { questionId: 'q1' }), flag('c', { questionId: 'q1', category: 'FLASHCARD' }), student('other', 'q2'))

    expect(ids((await loadReviewFlags()).flags).sort()).toEqual(['c', 'other', 'w'])
  })

  it('changes the category and restarts the schedule from the day of the choice', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 0, 10, 15, 30))
    choose('CONFUSED')
    vi.useRealTimers()
    serve(student('s'), flag('w', { questionId: 'q1' }))

    const { flags } = await loadReviewFlags()

    expect(flags[0]).toMatchObject({
      category: 'CONFUSED', repetitionCount: 0, intervalDays: 1, lastReviewedAt: null,
      nextReviewDate: new Date(2026, 0, 11).toISOString(),
    })
    expect(flags[1]).toMatchObject({ category: 'WRONG', nextReviewDate: PAST })
    // The same from the saved copy.
    goOffline()
    expect((await loadReviewFlags()).flags).toEqual(expect.arrayContaining(flags))
  })

  it('adds nothing when there is no student flag', async () => {
    choose('REVIEW')
    serve(flag('w', { questionId: 'q1' }))

    expect((await loadReviewFlags()).flags).toEqual([flag('w', { questionId: 'q1' })])
  })

  it('is not undone by a grade queued before it, or one made while the flags were on their way', async () => {
    syncQueue.enqueueFlagReview({ id: 's', ...later })
    choose('REVIEW')
    const answer = heldAnswer()
    const load = loadReviewFlags()
    patchReviewCopy('s', later)
    answer([student('s')])

    expect((await load).flags[0]).toMatchObject({ category: 'REVIEW', repetitionCount: 0, lastReviewedAt: null })
  })

  it('counts only the newest of two choices seen during one fetch', async () => {
    const first = choose(null)
    const answer = heldAnswer()
    const load = loadReviewFlags()
    syncQueue.remove(first, 'u1')
    choose('CONFUSED')
    answer([student('s')])

    expect((await load).flags).toEqual([expect.objectContaining({ id: 's', category: 'CONFUSED' })])
  })
})

describe('refreshReviewCopy during a run', () => {
  it('fetches once more, shared, and waits for it', async () => {
    const first = heldAnswer()
    const run = refreshReviewCopy()
    await vi.waitFor(() => expect(api.getFlags).toHaveBeenCalledTimes(1))
    const second = heldAnswer()
    let done = false
    const later1 = refreshReviewCopy()
    const later2 = refreshReviewCopy()
    later1.then(() => { done = true })
    expect(later1).toBe(run)
    expect(later2).toBe(run)

    first([flag('old')])
    await vi.waitFor(() => expect(api.getFlags).toHaveBeenCalledTimes(2))
    expect(done).toBe(false)
    second([flag('new')])
    await later1

    expect(api.getFlags).toHaveBeenCalledTimes(2)
    expect(ids(stored().flags)).toEqual(['new'])
  })

  it('takes calls made before the request went out into that request', async () => {
    serve(flag('f1'))
    const run = refreshReviewCopy()
    // As between two listeners of one event.
    await Promise.resolve()
    refreshReviewCopy()
    await run

    expect(api.getFlags).toHaveBeenCalledTimes(1)
  })
})

it("saving a copy removes other students' copies, and nothing else of theirs", async () => {
  localStorage.setItem('nclex:review_flags:user:u2', '{}')
  localStorage.setItem('nclex:sync_queue:user:u2', '[]')
  serve(flag('f1'))

  await loadReviewFlags()

  expect(localStorage.getItem('nclex:review_flags:user:u2')).toBeNull()
  expect(localStorage.getItem('nclex:sync_queue:user:u2')).toBe('[]')
  expect(stored().flags).toHaveLength(1)
})

describe('a question missed before the server has it', () => {
  const miss = {
    questionId: 'q9', correct: false, attemptedAt: PAST,
    question: { id: 'q9', topic: 'Test', stem: 'Missed stem?', options: [], type: 'mc', rationale: 'Why.' } as never,
  }
  const due = () => spacedRepetitionService.getDueCount(savedReviewFlags()!)
  /** As Practice does it. */
  const recordMiss = () => {
    syncQueue.enqueue('attempt_record', miss)
    addMissToReviewCopy(miss)
  }
  const goOnline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)

  beforeEach(async () => {
    serve(flag('a'))
    await loadReviewFlags()
    goOffline()
    vi.mocked(api.deleteFlag).mockReset().mockResolvedValue(undefined)
    vi.spyOn(questionService, 'recordAttempt').mockResolvedValue(undefined)
  })

  it('counts at once, is in Review, and stays once the attempt is sent', async () => {
    recordMiss()
    expect(due()).toBe(2)
    const { flags } = await loadReviewFlags()
    expect(ids(flags).sort()).toEqual(['a', 'missed:q9'])
    // Sent, with the fresh copy not yet fetched.
    syncQueue.saveQueue([])
    expect(due()).toBe(2)
  })

  it('counts once, and not for a right answer or a question already there', () => {
    syncQueue.enqueue('attempt_record', { ...miss, correct: true })
    expect(due()).toBe(1)
    recordMiss()
    recordMiss()
    expect(due()).toBe(2)
  })

  it('is graded offline, and the grade reaches the flag the server then makes', async () => {
    recordMiss()
    spacedRepetitionService.reviewQuestion('missed:q9', 3, createInitialSM2())
    expect(due()).toBe(1)
    goOnline()
    serve(flag('a'), flag('real', { questionId: 'q9', repetitionCount: 0 }))
    await syncQueue.flush()
    expect(api.updateFlagReview).toHaveBeenCalledWith('real', expect.objectContaining({ repetitionCount: 1 }))
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('keeps a grade until the attempt has been sent', async () => {
    recordMiss()
    spacedRepetitionService.reviewQuestion('missed:q9', 3, createInitialSM2())
    goOnline()
    vi.mocked(questionService.recordAttempt).mockRejectedValue(new TypeError('Failed to fetch'))
    await syncQueue.flush()
    expect(syncQueue.getQueue().map((i) => i.type)).toEqual(['attempt_record', 'flag_review'])
  })

  it('drops the removal of a flag the server never made', async () => {
    recordMiss()
    syncQueue.saveQueue([])
    syncQueue.enqueue('flag_delete', { id: 'missed:q9' })
    goOnline()
    await syncQueue.flush()
    expect(api.deleteFlag).not.toHaveBeenCalled()
    expect(syncQueue.getQueue()).toEqual([])
  })
})

describe("a stand-in once the server's flag has taken its place", () => {
  const miss = {
    questionId: 'q9', correct: false, attemptedAt: PAST,
    question: { id: 'q9', topic: 'Test', stem: 'Missed stem?', options: [], type: 'mc', rationale: 'Why.' } as never,
  }
  const real = (overrides: Partial<FlaggedQuestion> = {}) =>
    flag('real', { questionId: 'q9', repetitionCount: 0, ...overrides })
  // As the server has it after reviews on another device.
  const progress = { repetitionCount: 4, intervalDays: 60, easinessFactor: 2.5, lastReviewedAt: PAST }
  const due = () => spacedRepetitionService.getDueCount(savedReviewFlags()!)
  const sent = () => vi.mocked(api.updateFlagReview).mock.calls
  const goOnline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const missOffline = () => {
    goOffline()
    syncQueue.enqueue('attempt_record', miss)
    addMissToReviewCopy(miss)
  }
  const grade = (value: number) => spacedRepetitionService.reviewQuestion('missed:q9', value, createInitialSM2())

  beforeEach(async () => {
    serve()
    await loadReviewFlags()
    vi.mocked(api.deleteFlag).mockReset().mockResolvedValue(undefined)
    vi.spyOn(questionService, 'recordAttempt').mockResolvedValue(undefined)
  })

  it.each([
    ['graded', () => patchReviewCopy('missed:q9', later), 0],
    ['removed', () => patchReviewCopy('missed:q9', null), 0],
  ])('is still found when %s', async (_name, act, count) => {
    serve(real())
    await loadReviewFlags()
    expect(due()).toBe(1)
    act()
    expect(due()).toBe(count)
  })

  it("is swapped for the server's flag in the saved copy after a grade online", async () => {
    missOffline()
    goOnline()
    serve(real())
    grade(4)
    await vi.waitFor(() => expect(ids(stored().flags)).toEqual(['real']))
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('sends a grade given while an earlier sync is running', async () => {
    let release!: () => void
    goOffline()
    syncQueue.enqueue('attempt_record', miss)
    vi.mocked(questionService.recordAttempt).mockImplementationOnce(
      () => new Promise((resolve) => { release = () => resolve(undefined) })
    )
    goOnline()
    serve(real())
    const running = syncQueue.flush()
    await vi.waitFor(() => expect(questionService.recordAttempt).toHaveBeenCalled())
    grade(4)
    release()
    await running
    await vi.waitFor(() => expect(sent()).toHaveLength(1))
  })

  it.each([
    ['a pass builds on', 4, { repetitionCount: 5, intervalDays: 150 }],
    ['a miss resets', 2, { repetitionCount: 0, intervalDays: 1 }],
  ])("%s the server's progress", async (_name, value, expected) => {
    missOffline()
    grade(value)
    goOnline()
    serve(real(progress))
    expect((await loadReviewFlags()).flags[0]).toMatchObject(expected)
    await syncQueue.flush()
    expect(sent()).toEqual([['real', expect.objectContaining(expected)]])
    expect(sent()[0][1]).not.toHaveProperty('grades')
  })

  it('keeps an earlier miss when a later grade replaces it in the queue', async () => {
    missOffline()
    grade(2)
    await new Promise((resolve) => setTimeout(resolve, 5))
    grade(4)
    goOnline()
    serve(real(progress))
    await syncQueue.flush()
    expect(sent()[0][1]).toMatchObject({ repetitionCount: 1, intervalDays: 1 })
  })

  it('does not apply a grade the server already has', async () => {
    missOffline()
    grade(4)
    const { lastReviewedAt } = syncQueue.getQueue()[1].payload as { lastReviewedAt: string }
    goOnline()
    serve(real({ ...progress, lastReviewedAt }))
    await syncQueue.flush()
    expect(sent()).toEqual([])
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('does not come back when a question with a server flag is missed again and then removed', async () => {
    serve(real())
    await loadReviewFlags()
    missOffline()
    syncQueue.enqueue('flag_delete', { id: 'real', questionId: 'q9' })
    patchReviewCopy('real', null, undefined, { removedMiss: 'q9' })
    expect(savedReviewFlags()).toEqual([])
    expect((await loadReviewFlags()).flags).toEqual([])
  })

  it.each([
    ['has a flag', [real({ userId: 'u2' })]],
    ['has none', []],
  ])('waits, changing nothing, when another student who %s has signed in', async (_name, answer) => {
    goOffline()
    syncQueue.enqueue('flag_delete', { id: 'missed:q9' })
    goOnline()
    serve(...answer)
    vi.mocked(api.getMe).mockResolvedValueOnce({ authenticated: true, userId: 'u1' })
      .mockResolvedValue({ authenticated: true, userId: 'u2' })

    expect(await syncQueue.flush()).toEqual({ success: 0, failed: 1 })

    expect(api.deleteFlag).not.toHaveBeenCalled()
    expect(syncQueue.getQueue('u1')).toMatchObject([{ retries: 0 }])
  })
})

describe('patchReviewCopyChoice', () => {
  it('puts a flag the student has just removed or changed out of the count', async () => {
    serve(flag('a', { questionId: 'q1', category: 'GUESSED' }), flag('b', { questionId: 'q2', category: 'CONFUSED' }))
    await loadReviewFlags()
    patchReviewCopyChoice('q1', null)
    patchReviewCopyChoice('q2', 'REVIEW')
    expect(spacedRepetitionService.getDueCount(savedReviewFlags()!)).toBe(0)
  })
})
