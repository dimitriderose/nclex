import { describe, it, expect, vi, beforeEach } from 'vitest'
import { syncQueue } from '../../services/sync-queue'
import { api } from '../../services/api'
import { questionService } from '../../services/question-service'
import { getStudyDataUser, setStudyDataUser } from '../../services/user-study-data'
import { onSessionEnded } from '../../services/session'

vi.mock('../../services/question-service', () => ({
  questionService: { recordAttempt: vi.fn() },
}))

// Mock the api module
vi.mock('../../services/api', () => ({
  api: {
    getMe: vi.fn(),
    updateStats: vi.fn().mockResolvedValue({}),
    setQuestionFlag: vi.fn().mockResolvedValue({}),
    clearQuestionFlag: vi.fn().mockResolvedValue(undefined),
    createFlag: vi.fn().mockResolvedValue({}),
    updateFlag: vi.fn().mockResolvedValue({}),
    deleteFlag: vi.fn().mockResolvedValue(undefined),
    appendHistory: vi.fn().mockResolvedValue({}),
    saveCaseResult: vi.fn().mockResolvedValue(undefined),
    submitReport: vi.fn().mockResolvedValue({}),
  },
}))

const QUEUE_KEY = 'nclex:sync_queue:user:u1'

function signedInAs(student: string) {
  setStudyDataUser(student)
  vi.mocked(api.getMe).mockResolvedValue({ authenticated: true, userId: student })
}

describe('syncQueue', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    signedInAs('u1')
  })

  // ── getQueue ────────────────────────────────────────────────

  describe('getQueue', () => {
    it('returns empty array when nothing stored', () => {
      expect(syncQueue.getQueue()).toEqual([])
    })

    it('returns parsed queue from localStorage', () => {
      const items = [{ id: '1', type: 'stats_update', payload: {}, createdAt: '2026-01-01', retries: 0 }]
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items))
      expect(syncQueue.getQueue()).toEqual(items)
    })

    it('returns empty array when localStorage contains invalid JSON', () => {
      localStorage.setItem(QUEUE_KEY, 'not-json{{{')
      expect(syncQueue.getQueue()).toEqual([])
    })
  })

  // ── enqueue ─────────────────────────────────────────────────

  describe('enqueue', () => {
    it('adds item with correct shape', () => {
      syncQueue.enqueue('stats_update', { streak: 5 })
      const queue = syncQueue.getQueue()
      expect(queue).toHaveLength(1)
      expect(queue[0]).toMatchObject({
        type: 'stats_update',
        payload: { streak: 5 },
        retries: 0,
      })
      expect(queue[0].id).toBeDefined()
      expect(queue[0].createdAt).toBeDefined()
    })

    it('appends to existing queue', () => {
      syncQueue.enqueue('stats_update', { a: 1 })
      syncQueue.enqueue('flag_create', { b: 2 })
      expect(syncQueue.getQueue()).toHaveLength(2)
    })

    it("returns the item's id", () => {
      const id = syncQueue.enqueue('stats_update', {})
      expect(syncQueue.getQueue()[0].id).toBe(id)
    })
  })

  // ── remove ──────────────────────────────────────────────────

  describe('remove', () => {
    it("takes out only that item, from that student's queue", () => {
      const id = syncQueue.enqueue('stats_update', { n: 1 }, 'u1')
      syncQueue.enqueue('stats_update', { n: 2 }, 'u1')
      signedInAs('u2')

      syncQueue.remove(id, 'u1')

      expect(syncQueue.getQueue('u1').map((i) => i.payload)).toEqual([{ n: 2 }])
    })

    it('writes nothing when the item is not there', () => {
      syncQueue.remove('gone', 'u1')
      expect(localStorage.getItem(QUEUE_KEY)).toBeNull()
    })
  })

  // ── flush ───────────────────────────────────────────────────

  describe('flush', () => {
    it('returns zero counts for empty queue', async () => {
      const result = await syncQueue.flush()
      expect(result).toEqual({ success: 0, failed: 0 })
    })

    it('processes all items successfully', async () => {
      syncQueue.enqueue('stats_update', { streak: 5 })
      syncQueue.enqueue('history_append', { topic: 'test' })

      const result = await syncQueue.flush()
      expect(result).toEqual({ success: 2, failed: 0 })
      expect(syncQueue.getQueue()).toEqual([])
      expect(api.updateStats).toHaveBeenCalledWith({ streak: 5 })
      expect(api.appendHistory).toHaveBeenCalledWith({ topic: 'test' })
    })

    it('retries failed items with retries < MAX_RETRIES', async () => {
      vi.mocked(api.updateStats).mockRejectedValueOnce(new Error('network error'))
      syncQueue.enqueue('stats_update', { streak: 5 })

      const result = await syncQueue.flush()
      expect(result).toEqual({ success: 0, failed: 1 })

      const remaining = syncQueue.getQueue()
      expect(remaining).toHaveLength(1)
      expect(remaining[0].retries).toBe(1)
    })

    it('drops items that have reached MAX_RETRIES (3)', async () => {
      // Manually set up an item with retries already at 2 (next failure = 3 = drop)
      const items = [{
        id: 'x',
        type: 'stats_update' as const,
        payload: {},
        createdAt: '2026-01-01',
        retries: 2,
      }]
      localStorage.setItem(QUEUE_KEY, JSON.stringify(items))
      vi.mocked(api.updateStats).mockRejectedValueOnce(new Error('fail'))

      const result = await syncQueue.flush()
      expect(result).toEqual({ success: 0, failed: 1 })
      // Item is dropped because retries (3) >= MAX_RETRIES (3)
      expect(syncQueue.getQueue()).toHaveLength(0)
    })
  })

  describe('flush reliability', () => {
    it('shares one run between concurrent calls', async () => {
      syncQueue.enqueue('history_append', { topic: 'test' })

      const [first, second] = await Promise.all([syncQueue.flush(), syncQueue.flush()])

      expect(api.appendHistory).toHaveBeenCalledTimes(1)
      expect(second).toEqual(first)
      syncQueue.enqueue('history_append', { topic: 'next' })
      await syncQueue.flush()
      expect(api.appendHistory).toHaveBeenCalledTimes(2)
    })

    it('can be waited for', async () => {
      syncQueue.enqueue('history_append', { topic: 'test' })
      const flushed = syncQueue.flush()

      await syncQueue.settled(getStudyDataUser())
      expect(api.appendHistory).toHaveBeenCalledTimes(1)
      await flushed
    })

    it('keeps items enqueued while it was sending', async () => {
      syncQueue.enqueue('stats_update', { streak: 1 })
      vi.mocked(api.updateStats).mockImplementationOnce(async () => {
        syncQueue.enqueue('history_append', { topic: 'late' })
        return {} as never
      })

      await syncQueue.flush()

      expect(syncQueue.getQueue()).toMatchObject([{ type: 'history_append', retries: 0 }])
    })

    it.each([
      ['a network error', new TypeError('Failed to fetch')],
      ['a 401', Object.assign(new Error('auth'), { status: 401 })],
      ['a 403', Object.assign(new Error('forbidden'), { status: 403 })],
      ['a 503', Object.assign(new Error('offline'), { status: 503 })],
      ['a 500', Object.assign(new Error('server error'), { status: 500 })],
      ['a 502', Object.assign(new Error('bad gateway'), { status: 502 })],
      ['a 504', Object.assign(new Error('gateway timeout'), { status: 504 })],
      ['a 408', Object.assign(new Error('request timeout'), { status: 408 })],
      ['a 429', Object.assign(new Error('too many requests'), { status: 429 })],
    ])('never counts %s toward the retry limit', async (_name, error) => {
      syncQueue.enqueue('stats_update', {})
      vi.mocked(api.updateStats).mockRejectedValue(error)

      for (let i = 0; i < 4; i++) await syncQueue.flush()
      vi.mocked(api.updateStats).mockResolvedValue({} as never)

      expect(syncQueue.getQueue()).toMatchObject([{ retries: 0 }])
    })

    it('sends the rest of the queue when one item gets a 500', async () => {
      vi.mocked(api.updateStats).mockRejectedValueOnce(Object.assign(new Error('server error'), { status: 500 }))
      syncQueue.enqueue('stats_update', {})
      syncQueue.enqueue('history_append', { topic: 'a' })

      expect(await syncQueue.flush()).toEqual({ success: 1, failed: 1 })

      expect(api.appendHistory).toHaveBeenCalledWith({ topic: 'a' })
      expect(syncQueue.getQueue()).toMatchObject([{ type: 'stats_update', retries: 0 }])
    })

    it('counts other server errors and drops the item on the third', async () => {
      syncQueue.enqueue('stats_update', {})
      vi.mocked(api.updateStats).mockRejectedValue(Object.assign(new Error('bad'), { status: 400 }))

      await syncQueue.flush()
      await syncQueue.flush()
      expect(syncQueue.getQueue()).toMatchObject([{ retries: 2 }])
      await syncQueue.flush()
      vi.mocked(api.updateStats).mockResolvedValue({} as never)

      expect(syncQueue.getQueue()).toEqual([])
    })
  })

  // ── processItem ─────────────────────────────────────────────

  describe('processItem', () => {
    it('routes stats_update to api.updateStats', async () => {
      await syncQueue.processItem({ id: '1', type: 'stats_update', payload: { streak: 1 }, createdAt: '', retries: 0 })
      expect(api.updateStats).toHaveBeenCalledWith({ streak: 1 })
    })

    it('routes report_create to api.submitReport', async () => {
      const payload = { questionTopic: 'test', questionData: { stem: 'S' }, reportReason: 'Wrong rationale' }
      await syncQueue.processItem({ id: '6', type: 'report_create', payload, createdAt: '', retries: 0 })
      expect(api.submitReport).toHaveBeenCalledWith(payload)
    })

    it('routes flag_create to api.createFlag', async () => {
      const payload = { topic: 'test', question: {}, category: 'REVIEW' }
      await syncQueue.processItem({ id: '2', type: 'flag_create', payload, createdAt: '', retries: 0 })
      expect(api.createFlag).toHaveBeenCalledWith(payload)
    })

    it('routes flag_update to api.updateFlag with extracted id', async () => {
      await syncQueue.processItem({ id: '3', type: 'flag_update', payload: { id: 'flag-1', category: 'HARD' }, createdAt: '', retries: 0 })
      expect(api.updateFlag).toHaveBeenCalledWith('flag-1', { category: 'HARD' })
    })

    it('routes flag_delete to api.deleteFlag', async () => {
      await syncQueue.processItem({ id: '4', type: 'flag_delete', payload: { id: 'flag-1' }, createdAt: '', retries: 0 })
      expect(api.deleteFlag).toHaveBeenCalledWith('flag-1')
    })

    it('routes history_append to api.appendHistory', async () => {
      await syncQueue.processItem({ id: '5', type: 'history_append', payload: { topic: 'test' }, createdAt: '', retries: 0 })
      expect(api.appendHistory).toHaveBeenCalledWith({ topic: 'test' })
    })

    it('routes case_result to api.saveCaseResult', async () => {
      await syncQueue.processItem({ id: '7', type: 'case_result', payload: { caseId: 'c1' }, createdAt: '', retries: 0 })
      expect(api.saveCaseResult).toHaveBeenCalledWith({ caseId: 'c1' })
    })

    it('logs warning for unknown type', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await syncQueue.processItem({ id: '6', type: 'unknown_type' as never, payload: {}, createdAt: '', retries: 0 })
      expect(warnSpy).toHaveBeenCalledWith('Unknown sync queue item type:', 'unknown_type')
      warnSpy.mockRestore()
    })
  })

  // ── clearQueue ──────────────────────────────────────────────

  describe('clearQueue', () => {
    it('removes queue from localStorage', () => {
      syncQueue.enqueue('stats_update', {})
      expect(syncQueue.getQueue()).toHaveLength(1)
      syncQueue.clearQueue()
      expect(syncQueue.getQueue()).toEqual([])
      expect(localStorage.getItem(QUEUE_KEY)).toBeNull()
    })
  })

  // ── getQueueLength ──────────────────────────────────────────

  describe('getQueueLength', () => {
    it('returns 0 for empty queue', () => {
      expect(syncQueue.getQueueLength()).toBe(0)
    })

    it('returns correct count', () => {
      syncQueue.enqueue('stats_update', {})
      syncQueue.enqueue('flag_create', {})
      expect(syncQueue.getQueueLength()).toBe(2)
    })
  })

  // ── several students on one browser ─────────────────────────

  describe('several students on one browser', () => {
    it('keeps everything queued when the sign-in check never settles', async () => {
      vi.useFakeTimers()
      try {
        const ended = vi.fn()
        const unsubscribe = onSessionEnded(ended)
        vi.mocked(api.getMe).mockReturnValue(new Promise(() => {}))
        syncQueue.enqueue('history_append', { correct: true })

        const flush = syncQueue.flush()
        await vi.advanceTimersByTimeAsync(90_000)

        expect(await flush).toEqual({ success: 0, failed: 0 })
        expect(syncQueue.getQueue()).toHaveLength(1)
        expect(api.appendHistory).not.toHaveBeenCalled()
        expect(ended).not.toHaveBeenCalled()
        unsubscribe()
      } finally {
        vi.useRealTimers()
      }
    })

    const report = { questionTopic: 'Cardio', questionData: {}, reportReason: 'Wrong rationale' }

    it("holds a student's answer and report until they are back", async () => {
      syncQueue.enqueue('history_append', { topic: 'a' })
      syncQueue.enqueue('report_create', report)

      signedInAs('u2')
      expect(syncQueue.getQueueLength()).toBe(0)
      expect(await syncQueue.flush()).toEqual({ success: 0, failed: 0 })
      expect(api.appendHistory).not.toHaveBeenCalled()
      expect(api.submitReport).not.toHaveBeenCalled()

      signedInAs('u1')
      expect(await syncQueue.flush()).toEqual({ success: 2, failed: 0 })
      expect(api.appendHistory).toHaveBeenCalledWith({ topic: 'a' })
      expect(api.submitReport).toHaveBeenCalledWith(report)
    })

    it('sends nothing with nobody signed in', async () => {
      syncQueue.enqueue('history_append', { topic: 'a' })
      setStudyDataUser(null)

      await syncQueue.flush()

      expect(api.appendHistory).not.toHaveBeenCalled()
      expect(syncQueue.getQueue('u1')).toHaveLength(1)
    })

    it('queues for the student captured earlier', () => {
      signedInAs('u2')

      syncQueue.enqueue('history_append', { topic: 'a' }, 'u1')

      expect(syncQueue.getQueue('u1')).toHaveLength(1)
      expect(syncQueue.getQueue()).toEqual([])
    })

    it.each([
      ['another student', () => Promise.resolve({ authenticated: true, userId: 'u2' })],
      ['nobody', () => Promise.resolve({ authenticated: false })],
      ['unreachable', () => Promise.reject(new TypeError('offline'))],
    ])('sends nothing when the server answers with %s', async (_name, answer) => {
      syncQueue.enqueue('history_append', { topic: 'a' })
      vi.mocked(api.getMe).mockImplementation(answer)

      await syncQueue.flush()

      expect(api.appendHistory).not.toHaveBeenCalled()
      expect(syncQueue.getQueue()).toMatchObject([{ retries: 0 }])
    })

    it.each([
      ['ends the session', 'another student', 1, () => Promise.resolve({ authenticated: true, userId: 'u2' })],
      ['ends the session', 'nobody', 1, () => Promise.resolve({ authenticated: false, renewable: false })],
      ['keeps the session', 'unreachable', 0, () => Promise.reject(new TypeError('offline'))],
      ['keeps the session', 'a login that could not be renewed', 0, () => Promise.resolve({ authenticated: false, renewable: true })],
    ])('%s when the server answers with %s', async (_outcome, _name, calls, answer) => {
      const ended = vi.fn()
      const unsubscribe = onSessionEnded(ended)
      syncQueue.enqueue('history_append', { topic: 'a' })
      vi.mocked(api.getMe).mockImplementation(answer)

      await syncQueue.flush()
      unsubscribe()

      expect(ended).toHaveBeenCalledTimes(calls)
      expect(syncQueue.getQueue()).toHaveLength(1)
    })

    it('does not end the session of a student who has signed in meanwhile', async () => {
      const ended = vi.fn()
      const unsubscribe = onSessionEnded(ended)
      syncQueue.enqueue('history_append', { topic: 'a' })
      vi.mocked(api.getMe).mockImplementation(async () => {
        setStudyDataUser('u2')
        return { authenticated: true, userId: 'u2' }
      })

      await syncQueue.flush()
      unsubscribe()

      expect(ended).not.toHaveBeenCalled()
    })

    it('stops at a logout, and neither repeats nor misroutes what is left', async () => {
      syncQueue.enqueue('history_append', { n: 1 })
      syncQueue.enqueue('history_append', { n: 2 })
      let other: Promise<unknown> | undefined
      vi.mocked(api.appendHistory).mockImplementationOnce(async () => {
        signedInAs('u2')
        syncQueue.enqueue('history_append', { n: 3 })
        // The next student's flush is their own, not this one.
        other = syncQueue.flush()
        await other
        return {} as never
      })

      expect(await syncQueue.flush()).toEqual({ success: 1, failed: 0 })

      expect(await other).toEqual({ success: 1, failed: 0 })
      expect(vi.mocked(api.appendHistory).mock.calls).toEqual([[{ n: 1 }], [{ n: 3 }]])
      expect(syncQueue.getQueue('u1').map((i) => i.payload)).toEqual([{ n: 2 }])
      expect(syncQueue.getQueue('u2')).toEqual([])
    })

    it('does not count a refusal that arrives after the student has changed', async () => {
      syncQueue.enqueue('history_append', { n: 1 })
      vi.mocked(api.appendHistory).mockImplementationOnce(async () => {
        signedInAs('u2')
        throw Object.assign(new Error('not yours'), { status: 404 })
      })

      await syncQueue.flush()

      expect(syncQueue.getQueue('u1')).toMatchObject([{ retries: 0 }])
    })
  })

  describe('attempt_record', () => {
    const attempt = { questionId: 'q1', correct: false, attemptedAt: '2026-12-27T10:00:00.000Z' }
    const refuse = (status: number) =>
      vi.mocked(questionService.recordAttempt).mockRejectedValue(Object.assign(new Error('no'), { status }))

    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      syncQueue.enqueue('attempt_record', attempt)
    })

    it('sends the attempt with the time it was answered', async () => {
      vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined)

      expect(await syncQueue.flush()).toEqual({ success: 1, failed: 0 })
      expect(questionService.recordAttempt).toHaveBeenCalledWith('q1', false, attempt.attemptedAt, undefined)
      expect(syncQueue.getQueue()).toEqual([])
    })

    it('sends the credit saved with it', async () => {
      vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined)
      syncQueue.enqueue('attempt_record', { ...attempt, questionId: 'q2', credit: 0.5 })

      await syncQueue.flush()

      expect(questionService.recordAttempt).toHaveBeenCalledWith('q2', false, attempt.attemptedAt, 0.5)
    })

    it('keeps it, without counting a retry, when a sign-in page answers', async () => {
      vi.mocked(questionService.recordAttempt).mockRejectedValue(new SyntaxError('Unexpected token <'))

      await syncQueue.flush()

      expect(syncQueue.getQueue()).toMatchObject([{ retries: 0 }])
    })

    it.each([400, 404])('drops it at once on a %i', async (status) => {
      refuse(status)

      await syncQueue.flush()

      expect(syncQueue.getQueue()).toEqual([])
    })

    it('keeps it through server errors and sends it once the server recovers', async () => {
      refuse(500)

      for (let i = 0; i < 5; i++) await syncQueue.flush()
      expect(syncQueue.getQueue()).toMatchObject([{ retries: 0 }])

      vi.mocked(questionService.recordAttempt).mockReset().mockResolvedValue(undefined)
      expect(await syncQueue.flush()).toEqual({ success: 1, failed: 0 })
      expect(questionService.recordAttempt).toHaveBeenCalledWith('q1', false, attempt.attemptedAt, undefined)
      expect(syncQueue.getQueue()).toEqual([])
    })

    it('retries another failure as other items are', async () => {
      refuse(409)

      await syncQueue.flush()
      expect(syncQueue.getQueue()[0].retries).toBe(1)
      await syncQueue.flush()
      await syncQueue.flush()
      expect(syncQueue.getQueue()).toEqual([])
    })

    it('keeps it through a transient failure', async () => {
      refuse(503)

      await syncQueue.flush()

      expect(syncQueue.getQueue()[0].retries).toBe(0)
    })

    it('still retries other types refused with a 404', async () => {
      syncQueue.clearQueue()
      vi.mocked(api.updateFlag).mockRejectedValueOnce(Object.assign(new Error('no'), { status: 404 }))
      syncQueue.enqueue('flag_update', { id: 'f1' })

      await syncQueue.flush()

      expect(syncQueue.getQueue()[0].retries).toBe(1)
    })
  })
})

describe('queued question flags', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    signedInAs('u1')
  })

  const item = (category: string | null) =>
    ({ id: '1', type: 'question_flag' as const, payload: { questionId: 'q1', category }, createdAt: '', retries: 0 })

  it('sends a flag with PUT and its removal with DELETE', async () => {
    await syncQueue.processItem(item('GUESSED'))
    expect(api.setQuestionFlag).toHaveBeenCalledWith('q1', 'GUESSED')

    await syncQueue.processItem(item(null))
    expect(api.clearQuestionFlag).toHaveBeenCalledWith('q1')
  })

  it('finds and removes only that question', () => {
    syncQueue.enqueue('question_flag', { questionId: 'q1', category: 'REVIEW' })
    syncQueue.enqueue('question_flag', { questionId: 'q2', category: null })

    expect(syncQueue.queuedQuestionFlag('q1')?.payload.category).toBe('REVIEW')
    syncQueue.removeQuestionFlag('q1')
    syncQueue.removeQuestionFlag('q3')

    expect(syncQueue.getQueue().map((i) => i.payload.questionId)).toEqual(['q2'])
  })

  it('does not send a choice that was replaced during the flush', async () => {
    syncQueue.enqueue('stats_update', {})
    syncQueue.enqueue('question_flag', { questionId: 'q1', category: 'REVIEW' })
    vi.mocked(api.updateStats).mockImplementationOnce(async () => {
      syncQueue.removeQuestionFlag('q1')
      return {} as never
    })

    await syncQueue.flush()

    expect(api.setQuestionFlag).not.toHaveBeenCalled()
    expect(syncQueue.getQueue()).toEqual([])
  })
})
