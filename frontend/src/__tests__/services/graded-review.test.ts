import { describe, it, expect, vi } from 'vitest'
import { regrade, calculateSM2, sm2FromFlag, toColumns } from '../../services/sm2'
import { parseGrade, isChangeRequest, isStrayPhrase, whenBack, QUESTION_GRADES, CARD_GRADES } from '../../components/voice/grades'
import type { FlaggedQuestion } from '../../types'
import { api } from '../../services/api'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'

vi.mock('../../services/api', () => ({ api: { getFlags: vi.fn(), updateFlagReview: vi.fn() } }))

const flag = (more: Partial<FlaggedQuestion> = {}) =>
  ({ id: 'f', repetitionCount: 0, easinessFactor: 2.5, intervalDays: 0, ...more }) as FlaggedQuestion
const first = '2026-03-01T10:00:00.000Z'
const second = '2026-03-01T10:01:00.000Z'
const columns = toColumns(calculateSM2(sm2FromFlag(flag()), 5, new Date(second)))

describe('changing a grade on a stand-in', () => {
  const grades: [number, string][] = [[5, second]]

  it('never builds on the grade being replaced', () => {
    const held = flag({ repetitionCount: 1, intervalDays: 1, lastReviewedAt: first })
    // With the flag as it was before: worked out from there.
    const base = flag({ repetitionCount: 1, intervalDays: 1, lastReviewedAt: '2026-02-01T00:00:00.000Z' })
    expect(regrade(held, columns, grades, [first], base)).toMatchObject({ repetitionCount: 2, intervalDays: 6 })
    // Without it, as after a reload in another tab: the browser's own figures stand.
    expect(regrade(held, columns, grades, [first])).toBe(columns)
    // A flag that had no schedule before takes them too.
    expect(regrade(held, columns, grades, [first], flag())).toBe(columns)
  })

  it('still works out on top of progress it has not seen', () => {
    const held = flag({ repetitionCount: 1, intervalDays: 1, lastReviewedAt: '2026-02-01T00:00:00.000Z' })
    expect(regrade(held, columns, grades, [first])).toMatchObject({ repetitionCount: 2, intervalDays: 6 })
  })
})

describe('what is heard as a grade', () => {
  it('takes the whole of it only', () => {
    const value = (words: string, of = QUESTION_GRADES) => parseGrade(words, of)?.label
    expect(value('New it.')).toBe('Knew it')
    expect(value('I knew it')).toBe('Knew it')
    expect(value('it was hard')).toBe('Hard')
    expect(value('I guessed')).toBe('Guessed')
    expect(value('I didn’t know', CARD_GRADES)).toBe("Didn't know")
    expect(value('why is it hard')).toBeUndefined()
    expect(isChangeRequest('Change that.')).toBe(true)
    expect(isChangeRequest('change the dose')).toBe(false)
    expect(isStrayPhrase('um the other')).toBe(true)
    expect(isStrayPhrase('why not C')).toBe(false)
    expect(isStrayPhrase('tell me more')).toBe(false)
    expect(isStrayPhrase('the pulse was too low here')).toBe(false)
  })

  it('says when it comes back', () => {
    expect(whenBack(null)).toBe("Done, won't come back")
    expect(whenBack(new Date().toISOString())).toBe('Later today')
  })
})

describe('a stand-in grade changed after it was sent', () => {
  it('goes on the flag as it was before, not on the first grade', async () => {
    setStudyDataUser('u1')
    const before = flag({
      id: 'server', userId: 'u1', questionId: 'q', category: 'WRONG',
      repetitionCount: 1, intervalDays: 1, lastReviewedAt: '2026-02-01T00:00:00.000Z',
    })
    const item = (at: string, more = {}) => ({
      id: at, type: 'flag_review' as const, createdAt: at, retries: 0,
      payload: { id: 'missed:q', ...columns, grades: [[5, at]], ...more },
    })
    vi.mocked(api.getFlags).mockResolvedValue([before])
    await syncQueue.processItem(item(first), 'u1')
    vi.mocked(api.getFlags).mockResolvedValue([{ ...before, repetitionCount: 2, intervalDays: 6, lastReviewedAt: first }])
    await syncQueue.processItem(item(second, { replaces: [first] }), 'u1')

    const [, changed] = vi.mocked(api.updateFlagReview).mock.calls[1]
    expect(changed).toMatchObject({ repetitionCount: 2, intervalDays: 6, lastReviewedAt: second })
  })

  it('still does after the first grade arrived but its answer was lost', async () => {
    setStudyDataUser('u1')
    vi.mocked(api.updateFlagReview).mockReset().mockRejectedValueOnce(new TypeError('lost'))
    const before = flag({
      id: 'lost', userId: 'u1', questionId: 'r', category: 'WRONG',
      repetitionCount: 1, intervalDays: 1, lastReviewedAt: '2026-02-01T00:00:00.000Z',
    })
    const graded = { ...before, repetitionCount: 2, intervalDays: 6, lastReviewedAt: first }
    const item = (at: string, more = {}) => ({
      id: at, type: 'flag_review' as const, createdAt: at, retries: 0,
      payload: { id: 'missed:r', ...columns, grades: [[5, at]], ...more },
    })
    vi.mocked(api.getFlags).mockResolvedValue([before])
    await expect(syncQueue.processItem(item(first), 'u1')).rejects.toThrow('lost')
    vi.mocked(api.getFlags).mockResolvedValue([graded])
    await syncQueue.processItem(item(first), 'u1')
    await syncQueue.processItem(item(second, { replaces: [first] }), 'u1')

    const [, changed] = vi.mocked(api.updateFlagReview).mock.lastCall!
    expect(changed).toMatchObject({ repetitionCount: 2, intervalDays: 6, lastReviewedAt: second })
  })
})
