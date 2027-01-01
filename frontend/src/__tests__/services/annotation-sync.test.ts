import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockSyncBookmarks = vi.fn().mockResolvedValue({ bookmarks: [], serverTime: new Date().toISOString() })
const mockSyncHighlights = vi.fn().mockResolvedValue({ highlights: [], serverTime: new Date().toISOString() })
const mockGetAnnotationChanges = vi.fn().mockResolvedValue({ bookmarks: [], highlights: [], serverTime: new Date().toISOString() })

const mockGetMe = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getMe: (...args: unknown[]) => mockGetMe(...args),
    syncBookmarks: (...args: unknown[]) => mockSyncBookmarks(...args),
    syncHighlights: (...args: unknown[]) => mockSyncHighlights(...args),
    getAnnotationChanges: (...args: unknown[]) => mockGetAnnotationChanges(...args),
  },
}))

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { annotationSync } from '../../services/annotation-sync'
import { setStudyDataUser } from '../../services/user-study-data'

describe('annotationSync', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    mockGetMe.mockResolvedValue({ authenticated: true, userId: 'u1' })
    setStudyDataUser('u1')
  })

  describe('enqueueBookmark', () => {
    it('writes to localStorage queue', () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 5 })
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue).toHaveLength(1)
      expect(queue[0].clientId).toBe('b1')
      expect(queue[0].action).toBe('upsert')
    })

    it('coalesces duplicate clientId', () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 5 })
      annotationSync.enqueueBookmark('delete', { clientId: 'b1', contentKey: 'book1', page: 5 })
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue).toHaveLength(1)
      expect(queue[0].action).toBe('delete')
    })

    it('moves a replaced entry to the end, so changes to a page are sent in order', () => {
      annotationSync.enqueueBookmark('delete', { clientId: 'b1', contentKey: 'book1', page: 5 })
      annotationSync.enqueueBookmark('upsert', { clientId: 'b2', contentKey: 'book1', page: 5 })
      annotationSync.enqueueBookmark('delete', { clientId: 'b1', contentKey: 'book1', page: 5 })
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue.map((e: { clientId: string }) => e.clientId)).toEqual(['b2', 'b1'])
    })
  })

  describe('queuedBookmarkUpserts', () => {
    it("returns the given student's queued upserts, not deletes", () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 5 })
      annotationSync.enqueueBookmark('delete', { clientId: 'b2', contentKey: 'book1', page: 6 })
      setStudyDataUser('u2')
      expect(annotationSync.queuedBookmarkUpserts('u1')).toEqual(new Set(['b1']))
      expect(annotationSync.queuedBookmarkUpserts('u2')).toEqual(new Set())
    })
  })

  describe('enqueueHighlight', () => {
    it('writes to queue', () => {
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: '#ffeb3b' })
      const queue = JSON.parse(localStorage.getItem('nclex:highlight_queue:user:u1') || '[]')
      expect(queue).toHaveLength(1)
      expect(queue[0].clientId).toBe('h1')
    })

    it('coalesces duplicate', () => {
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: '#ffeb3b' })
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: '#4caf50' })
      const queue = JSON.parse(localStorage.getItem('nclex:highlight_queue:user:u1') || '[]')
      expect(queue).toHaveLength(1)
      expect(queue[0].data.color).toBe('#4caf50')
    })
  })

  describe('pushChanges', () => {
    it('calls api.syncBookmarks', async () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 1 })
      await annotationSync.pushChanges()
      expect(mockSyncBookmarks).toHaveBeenCalled()
    })

    it('clears queue on success', async () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 1 })
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue).toHaveLength(0)
    })

    it('calls api.syncHighlights', async () => {
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: '#ffeb3b' })
      await annotationSync.pushChanges()
      expect(mockSyncHighlights).toHaveBeenCalled()
    })

    it('increments retries on failure', async () => {
      mockSyncBookmarks.mockRejectedValueOnce(new Error('network'))
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 1 })
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue[0].retries).toBe(1)
    })

    it('drops entries after 5 retries', async () => {
      // Manually set up a queue entry with 5 retries
      const entry = { clientId: 'b1', action: 'upsert', contentKey: 'book1', data: { page: 1 }, retries: 5, timestamp: new Date().toISOString() }
      localStorage.setItem('nclex:bookmark_queue:user:u1', JSON.stringify([entry]))
      mockSyncBookmarks.mockRejectedValueOnce(new Error('network'))
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1') || '[]')
      expect(queue).toHaveLength(0)
    })

    it('chunks >500 items into batches', async () => {
      const entries = Array.from({ length: 502 }, (_, i) => ({
        clientId: `b${i}`,
        action: 'upsert',
        contentKey: 'book1',
        data: { page: i },
        retries: 0,
        timestamp: new Date().toISOString(),
      }))
      localStorage.setItem('nclex:bookmark_queue:user:u1', JSON.stringify(entries))
      await annotationSync.pushChanges()
      expect(mockSyncBookmarks).toHaveBeenCalledTimes(2)
    })

    it('no-op when queues empty', async () => {
      await annotationSync.pushChanges()
      expect(mockSyncBookmarks).not.toHaveBeenCalled()
      expect(mockSyncHighlights).not.toHaveBeenCalled()
    })
  })

  describe('pullChanges', () => {
    it('calls getAnnotationChanges when lastSync exists', async () => {
      localStorage.setItem('nclex:last_annotation_sync:user:u1', JSON.stringify({ '': '2025-01-01T00:00:00Z' }))
      await annotationSync.pullChanges()
      expect(mockGetAnnotationChanges).toHaveBeenCalledWith('2024-12-31T23:55:00.000Z', expect.any(AbortSignal))
    })

    it('asks for every change, deletions included, on first sync', async () => {
      const deleted = { clientId: 'b1', contentKey: 'book1', deletedAt: '2025-01-01T00:00:00Z' }
      mockGetAnnotationChanges.mockResolvedValueOnce({ bookmarks: [deleted], highlights: [], serverTime: '2025-02-01T00:00:00Z' })

      expect(await annotationSync.pullChanges('book1')).toEqual({ bookmarks: [deleted], highlights: [] })

      expect(mockGetAnnotationChanges).toHaveBeenCalledWith('1970-01-01T00:00:00.000Z', expect.any(AbortSignal))
      expect(localStorage.getItem('nclex:last_annotation_sync:user:u1')).toBe(
        JSON.stringify({ book1: '2025-02-01T00:00:00Z' }),
      )
    })

    it('updates lastSync on success', async () => {
      await annotationSync.pullChanges()
      expect(localStorage.getItem('nclex:last_annotation_sync:user:u1')).toBeTruthy()
    })
  })

  describe('fullSync', () => {
    it('pushes then pulls', async () => {
      annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1', page: 1 })
      const result = await annotationSync.fullSync()
      expect(mockSyncBookmarks).toHaveBeenCalled()
      expect(result).toHaveProperty('bookmarks')
      expect(result).toHaveProperty('highlights')
    })

    it('deduplicates concurrent calls (second call returns same result)', async () => {
      // Make pushChanges slow to ensure both calls overlap
      mockSyncBookmarks.mockImplementation(() => new Promise((r) => setTimeout(() => r({ serverTime: new Date().toISOString() }), 50)))
      annotationSync.enqueueBookmark('upsert', { clientId: 'b2', contentKey: 'book1', page: 2 })
      const p1 = annotationSync.fullSync()
      const p2 = annotationSync.fullSync()
      // Both should resolve to the same result
      const [r1, r2] = await Promise.all([p1, p2])
      expect(r1).toEqual(r2)
    })

    it('returns null when _doFullSync throws', async () => {
      mockSyncBookmarks.mockRejectedValue(new Error('push failed'))
      mockGetAnnotationChanges.mockRejectedValue(new Error('pull failed'))

      const result = await annotationSync.fullSync()
      // The outer catch in _doFullSync returns null
      expect(result).toBeNull()
    })
  })

  describe('pushChanges - highlights', () => {
    it('increments retries on highlight sync failure', async () => {
      mockSyncHighlights.mockRejectedValueOnce(new Error('network'))
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: 'yellow' })
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:highlight_queue:user:u1') || '[]')
      expect(queue[0].retries).toBe(1)
    })

    it('drops highlight entries after 5 retries', async () => {
      const entry = { clientId: 'h1', action: 'upsert', contentKey: 'book1', data: { color: 'yellow' }, retries: 5, timestamp: new Date().toISOString() }
      localStorage.setItem('nclex:highlight_queue:user:u1', JSON.stringify([entry]))
      mockSyncHighlights.mockRejectedValueOnce(new Error('network'))
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:highlight_queue:user:u1') || '[]')
      expect(queue).toHaveLength(0)
    })

    it('chunks >500 highlight items into batches', async () => {
      const entries = Array.from({ length: 502 }, (_, i) => ({
        clientId: `h${i}`,
        action: 'upsert',
        contentKey: 'book1',
        data: { color: 'yellow', text: 'test' },
        retries: 0,
        timestamp: new Date().toISOString(),
      }))
      localStorage.setItem('nclex:highlight_queue:user:u1', JSON.stringify(entries))
      await annotationSync.pushChanges()
      expect(mockSyncHighlights).toHaveBeenCalledTimes(2)
    })

    it('clears highlight queue on success', async () => {
      annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1', color: 'yellow' })
      await annotationSync.pushChanges()
      const queue = JSON.parse(localStorage.getItem('nclex:highlight_queue:user:u1') || '[]')
      expect(queue).toHaveLength(0)
    })
  })

  describe('pullChanges - edge cases', () => {
    it('returns null on pull error', async () => {
      mockGetAnnotationChanges.mockRejectedValueOnce(new Error('fail'))
      const result = await annotationSync.pullChanges()
      expect(result).toBeNull()
    })

    it('updates lastSync from getAnnotationChanges serverTime', async () => {
      localStorage.setItem('nclex:last_annotation_sync:user:u1', JSON.stringify({ '': '2025-01-01T00:00:00Z' }))
      const serverTime = '2025-06-01T00:00:00Z'
      mockGetAnnotationChanges.mockResolvedValueOnce({
        bookmarks: [{ clientId: 'b1' }],
        highlights: [],
        serverTime,
      })
      await annotationSync.pullChanges()
      expect(localStorage.getItem('nclex:last_annotation_sync:user:u1')).toBe(JSON.stringify({ '': serverTime }))
    })

    it('pullChanges with lastSync uses delta endpoint', async () => {
      localStorage.setItem('nclex:last_annotation_sync:user:u1', JSON.stringify({ 'book-key': '2025-03-01T00:00:00Z' }))
      await annotationSync.pullChanges('book-key')
      expect(mockGetAnnotationChanges).toHaveBeenCalledWith('2025-02-28T23:55:00.000Z', expect.any(AbortSignal))
    })
  })

  describe('pushChanges - serverTime', () => {
    it.each([
      ['bookmark', mockSyncBookmarks, () => annotationSync.enqueueBookmark('upsert', { clientId: 'b1', contentKey: 'book1' })],
      ['highlight', mockSyncHighlights, () => annotationSync.enqueueHighlight('upsert', { id: 'h1', contentKey: 'book1' })],
    ])('leaves the last sync alone after a %s push', async (_name, push, enqueue) => {
      push.mockResolvedValueOnce({ serverTime: '2025-07-01T00:00:00Z' })
      enqueue()
      await annotationSync.pushChanges()
      expect(push).toHaveBeenCalled()
      expect(localStorage.getItem('nclex:last_annotation_sync:user:u1')).toBeNull()
    })
  })

  describe('several books', () => {
    const item = (contentKey: string) => ({ clientId: contentKey, contentKey })

    const changes = { bookmarks: [], highlights: [], serverTime: '2025-02-01T00:00:00Z' }

    beforeEach(() => {
      // Earlier tests leave their failures on the mocks.
      mockGetAnnotationChanges.mockReset().mockResolvedValue(changes)
    })

    it('pulls everything of a book the first time it is opened', async () => {
      await annotationSync.pullChanges('book1')
      await annotationSync.pullChanges('book2')
      await annotationSync.pullChanges('book1')

      expect(mockGetAnnotationChanges.mock.calls).toEqual([
        ['1970-01-01T00:00:00.000Z', expect.any(AbortSignal)],
        ['1970-01-01T00:00:00.000Z', expect.any(AbortSignal)],
        ['2025-01-31T23:55:00.000Z', expect.any(AbortSignal)],
      ])
    })

    it('returns only the changes to the open book', async () => {
      localStorage.setItem('nclex:last_annotation_sync:user:u1', JSON.stringify({ book1: '2025-01-01T00:00:00Z' }))
      mockGetAnnotationChanges.mockResolvedValueOnce({
        bookmarks: [item('book1'), item('book2')],
        highlights: [item('book2'), item('book1')],
        serverTime: '2025-02-01T00:00:00Z',
      })

      expect(await annotationSync.pullChanges('book1')).toEqual({
        bookmarks: [item('book1')],
        highlights: [item('book1')],
      })
    })

    it('does not give one book the result of another', async () => {
      mockGetAnnotationChanges.mockResolvedValue({ ...changes, bookmarks: [item('book1'), item('book2')] })

      const [first, second] = await Promise.all([
        annotationSync.fullSync('book1'),
        annotationSync.fullSync('book2'),
      ])

      expect(first?.bookmarks).toEqual([item('book1')])
      expect(second?.bookmarks).toEqual([item('book2')])
    })
  })

  describe('server failures', () => {
    const httpError = (status: number) => Object.assign(new Error(`status ${status}`), { status })
    const queued = (type = 'bookmark') =>
      JSON.parse(localStorage.getItem(`nclex:${type}_queue:user:u1`) || '[]') as { clientId: string; retries: number }[]
    const enqueue = (...ids: string[]) =>
      ids.forEach((clientId) => annotationSync.enqueueBookmark('upsert', { clientId, contentKey: 'book1' }))
    const sentIds = () => mockSyncBookmarks.mock.calls.map(([items]) => items.map((i: { clientId: string }) => i.clientId))
    // A batch is saved in one transaction, so one bad entry fails all of it.
    const failsOn = (status: number, ...bad: string[]) => {
      const accepted: string[] = []
      mockSyncBookmarks.mockImplementation(async (items: { clientId: string }[]) => {
        if (items.some((i) => bad.includes(i.clientId))) throw httpError(status)
        accepted.push(...items.map((i) => i.clientId))
        return {}
      })
      return accepted
    }

    beforeEach(() => {
      // Earlier tests leave their failures on the mocks.
      mockSyncBookmarks.mockReset().mockResolvedValue({})
      mockSyncHighlights.mockReset().mockResolvedValue({})
    })

    it.each([
      ['bookmark', mockSyncBookmarks, () => annotationSync.enqueueBookmark('upsert', { clientId: 'x', contentKey: 'book1' })],
      ['highlight', mockSyncHighlights, () => annotationSync.enqueueHighlight('upsert', { id: 'x', contentKey: 'book1' })],
    ])('keeps a %s through many 500s, then sends it', async (type, push, add) => {
      push.mockRejectedValue(httpError(500))
      add()

      for (let i = 0; i < 7; i++) await annotationSync.pushChanges()
      expect(queued(type)).toMatchObject([{ clientId: 'x', retries: 0 }])

      push.mockReset().mockResolvedValue({})
      await annotationSync.pushChanges()
      expect(push).toHaveBeenCalledWith([expect.objectContaining({ clientId: 'x' })], expect.any(AbortSignal))
      expect(queued(type)).toEqual([])
    })

    it.each([
      [500, 0],
      [400, 1],
    ])('sends the others when one entry gets a %i', async (status, retries) => {
      const accepted = failsOn(status, 'bad')
      enqueue('a', 'b', 'bad', 'c', 'd')

      await annotationSync.pushChanges()

      expect(accepted).toEqual(['a', 'b', 'c', 'd'])
      expect(queued()).toMatchObject([{ clientId: 'bad', retries }])
    })

    it('drops a refused entry after 5 retries, and only that one', async () => {
      const accepted = failsOn(400, 'bad')
      enqueue('bad')
      for (let i = 0; i < 5; i++) await annotationSync.pushChanges()
      expect(queued()).toMatchObject([{ retries: 5 }])
      enqueue('a')

      await annotationSync.pushChanges()

      expect(accepted).toEqual(['a'])
      expect(queued()).toEqual([])
    })

    it.each([408, 429, 502, 504])('ends the push on a %i without splitting or counting', async (status) => {
      mockSyncBookmarks.mockRejectedValue(httpError(status))
      enqueue('a', 'b')

      await annotationSync.pushChanges()

      expect(mockSyncBookmarks).toHaveBeenCalledTimes(1)
      expect(queued()).toMatchObject([{ retries: 0 }, { retries: 0 }])
    })

    it('does not try every entry when everything gets a 500', async () => {
      mockSyncBookmarks.mockRejectedValue(httpError(500))
      enqueue(...Array.from({ length: 40 }, (_, i) => `a${i}`))

      await annotationSync.pushChanges()

      expect(mockSyncBookmarks.mock.calls.length).toBeLessThan(12)
      expect(sentIds().filter((ids) => ids.length === 1)).toHaveLength(3)
      expect(queued()).toHaveLength(40)
      expect(queued().every((e) => e.retries === 0)).toBe(true)
    })

    it('does not let bad entries at the front hold up the rest', async () => {
      const accepted = failsOn(500, 'x', 'y', 'z')
      enqueue('x', 'y', 'z', 'a', 'b', 'c')

      await annotationSync.pushChanges()
      await annotationSync.pushChanges()

      expect(accepted).toEqual(['a', 'b', 'c'])
      expect(queued().map((e) => e.clientId)).toEqual(['x', 'y', 'z'])
    })

    it('stops an outage that starts after a batch was accepted', async () => {
      mockSyncBookmarks.mockRejectedValue(httpError(500)).mockResolvedValueOnce({})
      enqueue(...Array.from({ length: 540 }, (_, i) => `a${i}`))

      await annotationSync.pushChanges()

      expect(mockSyncBookmarks.mock.calls.length).toBeLessThan(13)
      expect(queued()).toHaveLength(40)
      expect(queued().every((e) => e.retries === 0)).toBe(true)
    })

    it('goes on past bad entries that are not in a row', async () => {
      const accepted = failsOn(500, 'x', 'y', 'z')
      enqueue('x', 'a', 'y', 'b', 'z', 'c')

      await annotationSync.pushChanges()

      expect(accepted).toEqual(['a', 'b', 'c'])
    })

    it.each([
      ['bookmark', mockSyncBookmarks, (id: string) => annotationSync.enqueueBookmark('upsert', { clientId: id, contentKey: 'book1' })],
      ['highlight', mockSyncHighlights, (id: string) => annotationSync.enqueueHighlight('upsert', { id, contentKey: 'book1' })],
    ])('tries each part of a split %s batch only once', async (_type, push, add) => {
      push.mockRejectedValueOnce(httpError(500))
      add('a')
      add('b')

      await annotationSync.pushChanges()

      // The whole batch keeps the usual attempts.
      expect(push.mock.calls.map((call) => call[2])).toEqual([undefined, 1, 1])
    })

    it.each([
      ['a later batch', 501, 'a500', () => mockSyncBookmarks.mockResolvedValue({})],
      ['a split', 4, 'a3', () => mockSyncBookmarks.mockResolvedValue({}).mockRejectedValueOnce(httpError(500))],
    ])('does not send an entry replaced before %s', async (_name, size, replaced, answers) => {
      answers()
      const answer = mockSyncBookmarks.getMockImplementation()!
      mockSyncBookmarks.mockImplementationOnce(async (...args: unknown[]) => {
        annotationSync.enqueueBookmark('delete', { clientId: replaced, contentKey: 'book1' })
        if (size === 4) throw httpError(500)
        return answer(...args)
      })
      enqueue(...Array.from({ length: size }, (_, i) => `a${i}`))

      await annotationSync.pushChanges()

      expect(sentIds().slice(1).flat()).not.toContain(replaced)
      expect(sentIds().every((ids) => ids.length > 0)).toBe(true)
      expect(queued()).toMatchObject([{ clientId: replaced, action: 'delete' }])
    })

    it('keeps changes to one page in order when one of them is moved to the end', async () => {
      const bookmark = (action: 'upsert' | 'delete', clientId: string, page: number) =>
        annotationSync.enqueueBookmark(action, { clientId, contentKey: 'book1', page })
      mockSyncBookmarks.mockImplementationOnce(async () => {
        bookmark('upsert', 'a', 6)
        bookmark('upsert', 'bk2', 5)
        throw httpError(500)
      })
      bookmark('delete', 'bk1', 5)

      await annotationSync.pushChanges()

      expect(queued().map((e) => e.clientId)).toEqual(['a', 'bk1', 'bk2'])
    })

    it('stops splitting when the student changes', async () => {
      mockSyncBookmarks.mockRejectedValueOnce(httpError(500)).mockImplementationOnce(async () => {
        setStudyDataUser('u2')
        throw httpError(400)
      })
      enqueue('a', 'b', 'c', 'd')

      await annotationSync.pushChanges()

      expect(mockSyncBookmarks).toHaveBeenCalledTimes(2)
      expect(queued().map((e) => [e.clientId, e.retries])).toEqual([['a', 0], ['b', 0], ['c', 0], ['d', 0]])
    })
  })

  describe('the pull', () => {
    const saved = () => localStorage.getItem('nclex:last_annotation_sync:user:u1')

    beforeEach(() => {
      // Earlier tests leave their failures on the mocks.
      mockGetAnnotationChanges.mockReset().mockResolvedValue({ bookmarks: [], highlights: [] })
    })

    it('gives up on a request that never settles, so a later sync asks again', async () => {
      vi.useFakeTimers()
      try {
        const times = JSON.stringify({ stalled: '2025-01-01T00:00:00Z' })
        localStorage.setItem('nclex:last_annotation_sync:user:u1', times)
        mockGetAnnotationChanges.mockImplementationOnce(
          (_since: string, signal?: AbortSignal) =>
            new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason))),
        )
        let ended: unknown = 'running'
        void annotationSync.fullSync('stalled').then((result) => { ended = result })

        await vi.advanceTimersByTimeAsync(89_999)
        expect(ended).toBe('running')
        await vi.advanceTimersByTimeAsync(1)
        expect(ended).toBeNull()
        expect(saved()).toBe(times)

        await annotationSync.fullSync('stalled')
        expect(mockGetAnnotationChanges).toHaveBeenCalledTimes(2)
      } finally {
        vi.useRealTimers()
      }
    })

    it.each([
      ['5 minutes before the saved time', '2025-01-01T00:02:00.123456Z', '2024-12-31T23:57:00.123Z'],
      ['for everything when the saved time cannot be read', 'garbled', '1970-01-01T00:00:00.000Z'],
    ])('asks %s', async (_name, time, since) => {
      localStorage.setItem('nclex:last_annotation_sync:user:u1', JSON.stringify({ '': time }))

      await annotationSync.pullChanges()

      expect(mockGetAnnotationChanges).toHaveBeenCalledWith(since, expect.any(AbortSignal))
      // What is saved stays the server's time.
      expect(saved()).toBe(JSON.stringify({ '': time }))
    })
  })

  describe('changes that are still queued', () => {
    const row = (clientId: string, deletedAt: string | null = null) => ({ clientId, contentKey: 'book1', deletedAt })
    const changes = (...rows: ReturnType<typeof row>[]) => ({
      bookmarks: rows,
      highlights: rows,
      serverTime: '2025-02-01T00:00:00Z',
    })
    const deleteBoth = (clientId: string) => {
      annotationSync.enqueueBookmark('delete', { clientId, contentKey: 'book1' })
      annotationSync.enqueueHighlight('delete', { id: clientId, contentKey: 'book1' })
    }
    const ids = async () => {
      const result = (await annotationSync.pullChanges('book1'))!
      return [result.bookmarks, result.highlights].map((rows) => rows.map((r) => r.clientId))
    }

    beforeEach(() => {
      // Earlier tests leave their failures on the mocks.
      mockSyncBookmarks.mockReset().mockResolvedValue({})
      mockSyncHighlights.mockReset().mockResolvedValue({})
      mockGetAnnotationChanges.mockReset().mockResolvedValue(changes(row('gone'), row('kept')))
    })

    it('leaves out the rows of deletes the server failed to take', async () => {
      mockSyncBookmarks.mockRejectedValue(Object.assign(new Error('no'), { status: 500 }))
      mockSyncHighlights.mockRejectedValue(Object.assign(new Error('no'), { status: 500 }))
      deleteBoth('gone')
      await annotationSync.pushChanges()

      expect(await ids()).toEqual([['kept'], ['kept']])
    })

    it('leaves out a row deleted while the pull was running', async () => {
      mockGetAnnotationChanges.mockImplementationOnce(async () => {
        deleteBoth('gone')
        return changes(row('gone'), row('kept'))
      })

      expect(await ids()).toEqual([['kept'], ['kept']])
    })

    it('leaves out a row whose delete another tab sent while the pull was running', async () => {
      deleteBoth('gone')
      mockGetAnnotationChanges.mockImplementationOnce(async () => {
        localStorage.removeItem('nclex:bookmark_queue:user:u1')
        localStorage.removeItem('nclex:highlight_queue:user:u1')
        return changes(row('gone'), row('kept'))
      })

      expect(await ids()).toEqual([['kept'], ['kept']])
    })

    it('leaves out the older rows of queued edits until they are sent', async () => {
      mockSyncBookmarks.mockRejectedValue(Object.assign(new Error('no'), { status: 500 }))
      mockSyncHighlights.mockRejectedValue(Object.assign(new Error('no'), { status: 500 }))
      annotationSync.enqueueBookmark('upsert', { clientId: 'gone', contentKey: 'book1', label: 'new' })
      annotationSync.enqueueHighlight('upsert', { id: 'gone', contentKey: 'book1', note: 'new' })
      await annotationSync.pushChanges()

      expect(await ids()).toEqual([['kept'], ['kept']])

      mockSyncBookmarks.mockResolvedValue({})
      mockSyncHighlights.mockResolvedValue({})
      await annotationSync.pushChanges()

      expect(await ids()).toEqual([['gone', 'kept'], ['gone', 'kept']])
    })

    it('passes on a deletion the server knows of', async () => {
      deleteBoth('gone')
      mockGetAnnotationChanges.mockResolvedValueOnce(changes(row('gone', '2025-01-01T00:00:00Z')))

      expect(await ids()).toEqual([['gone'], ['gone']])
    })

    it("ignores another student's queue", async () => {
      deleteBoth('gone')
      setStudyDataUser('u2')
      mockGetMe.mockResolvedValue({ authenticated: true, userId: 'u2' })

      expect(await ids()).toEqual([['gone', 'kept'], ['gone', 'kept']])
    })
  })

  describe('several students on one browser', () => {
    const queued = (student: string) =>
      JSON.parse(localStorage.getItem(`nclex:bookmark_queue:user:${student}`) || '[]')
        .map((e: { clientId: string }) => e.clientId)
    const enqueue = (clientId: string) =>
      annotationSync.enqueueBookmark('upsert', { clientId, contentKey: 'book1' })
    const signedInAs = (student: string) => {
      setStudyDataUser(student)
      mockGetMe.mockResolvedValue({ authenticated: true, userId: student })
    }

    beforeEach(() => {
      // Earlier tests leave their failures on the mocks.
      mockSyncBookmarks.mockReset().mockResolvedValue({})
    })

    it('keeps each queue until its student is back', async () => {
      enqueue('a')
      signedInAs('u2')

      await annotationSync.pushChanges()
      expect(mockSyncBookmarks).not.toHaveBeenCalled()

      signedInAs('u1')
      await annotationSync.pushChanges()
      expect(mockSyncBookmarks).toHaveBeenCalledWith([expect.objectContaining({ clientId: 'a' })], expect.any(AbortSignal))
      expect(queued('u1')).toEqual([])
    })

    it.each([
      ['another student', () => Promise.resolve({ authenticated: true, userId: 'u2' })],
      ['nobody', () => Promise.resolve({ authenticated: false })],
      ['unreachable', () => Promise.reject(new TypeError('offline'))],
    ])('sends and pulls nothing when the server answers with %s', async (_name, answer) => {
      enqueue('a')
      mockGetMe.mockImplementation(answer)

      expect(await annotationSync.fullSync('book1')).toBeNull()

      expect(mockSyncBookmarks).not.toHaveBeenCalled()
      expect(mockGetAnnotationChanges).not.toHaveBeenCalled()
      expect(queued('u1')).toEqual(['a'])
    })

    it('neither repeats nor misroutes when the student signs out mid-push', async () => {
      for (let i = 0; i < 501; i++) enqueue(`a${i}`)
      mockSyncBookmarks.mockImplementationOnce(async () => {
        signedInAs('u2')
        enqueue('b')
        return {}
      })

      await annotationSync.pushChanges()

      expect(mockSyncBookmarks).toHaveBeenCalledTimes(1)
      expect(queued('u1')).toEqual(['a500'])
      expect(queued('u2')).toEqual(['b'])
    })

    it('keeps changes made while they were being sent', async () => {
      enqueue('a')
      mockSyncBookmarks.mockImplementationOnce(async () => {
        enqueue('late')
        return {}
      })

      await annotationSync.pushChanges()

      expect(queued('u1')).toEqual(['late'])
    })

    it('pushes one at a time, so an older change cannot land after a newer one', async () => {
      let fail!: (error: Error) => void
      mockSyncBookmarks.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
      enqueue('a')
      const first = annotationSync.pushChanges()
      await vi.waitFor(() => expect(mockSyncBookmarks).toHaveBeenCalled())

      annotationSync.enqueueBookmark('delete', { clientId: 'a', contentKey: 'book1' })
      const second = annotationSync.pushChanges()
      await new Promise((resolve) => setTimeout(resolve))
      expect(mockSyncBookmarks).toHaveBeenCalledTimes(1)

      fail(new Error('refused'))
      await Promise.all([first, second])

      expect(mockSyncBookmarks.mock.calls.map(([items]) => items[0].action)).toEqual(['upsert', 'delete'])
      expect(queued('u1')).toEqual([])
    })

    it('gives callers that arrive during a push one follow-up, using one retry each', async () => {
      let fail!: (error: Error) => void
      mockSyncBookmarks.mockRejectedValue(new Error('refused'))
      mockSyncBookmarks.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
      enqueue('a')
      const first = annotationSync.pushChanges()
      await vi.waitFor(() => expect(mockSyncBookmarks).toHaveBeenCalled())

      enqueue('late')
      const waiting = Array.from({ length: 5 }, () => annotationSync.pushChanges())
      fail(new Error('refused'))
      await Promise.all([first, ...waiting])

      expect(mockSyncBookmarks).toHaveBeenCalledTimes(2)
      expect(JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1')!)).toEqual([
        expect.objectContaining({ clientId: 'a', retries: 2 }),
        expect.objectContaining({ clientId: 'late', retries: 1 }),
      ])
    })

    it('gives up on a request that never settles, using no retry', async () => {
      vi.useFakeTimers()
      try {
        mockSyncBookmarks.mockImplementationOnce(
          (_items: unknown, signal: AbortSignal) =>
            new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
        )
        enqueue('a')
        const first = annotationSync.pushChanges()
        await vi.advanceTimersByTimeAsync(90_000)
        await first

        expect(JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1')!)).toEqual([
          expect.objectContaining({ clientId: 'a', retries: 0 }),
        ])
        await annotationSync.pushChanges()
        expect(queued('u1')).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })

    it('keeps an entry that changed while it was being sent', async () => {
      enqueue('a')
      mockSyncBookmarks.mockImplementationOnce(async () => {
        annotationSync.enqueueBookmark('delete', { clientId: 'a', contentKey: 'book1' })
        return {}
      })

      await annotationSync.pushChanges()

      expect(JSON.parse(localStorage.getItem('nclex:bookmark_queue:user:u1')!)).toEqual([
        expect.objectContaining({ clientId: 'a', action: 'delete' }),
      ])
    })

    it('discards a pull that arrives after the student has changed', async () => {
      mockGetAnnotationChanges.mockImplementationOnce(async () => {
        signedInAs('u2')
        return { bookmarks: [], highlights: [], serverTime: 'now' }
      })

      expect(await annotationSync.pullChanges()).toBeNull()

      expect(Object.keys(localStorage).filter((k) => k.includes('last_annotation_sync'))).toEqual([])
    })
  })
})
