import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { setStudyDataUser } from '../../services/user-study-data'
import { api } from '../../services/api'
import { useBookmarks } from '../../hooks/useBookmarks'

const mockEnqueueBookmark = vi.fn()
const mockFullSync = vi.fn().mockResolvedValue({ bookmarks: [], highlights: [] })
const mockQueuedUpserts = vi.fn(() => new Set<string>())

vi.mock('../../services/annotation-sync', () => ({
  annotationSync: {
    enqueueBookmark: (...args: unknown[]) => mockEnqueueBookmark(...args),
    fullSync: (...args: unknown[]) => mockFullSync(...args),
    queuedBookmarkUpserts: () => mockQueuedUpserts(),
  },
}))

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

describe('useBookmarks', () => {
  beforeEach(() => {
    localStorage.clear()
    mockEnqueueBookmark.mockReset()
    mockFullSync.mockReset().mockResolvedValue({ bookmarks: [], highlights: [] })
    mockQueuedUpserts.mockReset().mockReturnValue(new Set())
  })

  it('initializes empty when no localStorage', () => {
    const { result } = renderHook(() => useBookmarks('test-book'))
    expect(result.current.bookmarks).toEqual([])
  })

  it('loads from localStorage on mount', () => {
    const existing = [{ clientId: 'b1', page: 3, label: 'Page 3', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }]
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify(existing))
    const { result } = renderHook(() => useBookmarks('test-book'))
    expect(result.current.bookmarks).toHaveLength(1)
    expect(result.current.bookmarks[0].page).toBe(3)
  })

  it('toggleBookmark adds bookmark and persists', () => {
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.toggleBookmark(5, 'Ch5'))
    expect(result.current.bookmarks).toHaveLength(1)
    expect(result.current.bookmarks[0].page).toBe(5)
    const stored = JSON.parse(localStorage.getItem('reader-bookmarks-test-book') || '[]')
    expect(stored).toHaveLength(1)
  })

  it('toggleBookmark removes existing bookmark', () => {
    const existing = [{ clientId: 'b1', page: 5, label: 'Page 5', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }]
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify(existing))
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.toggleBookmark(5))
    expect(result.current.bookmarks).toHaveLength(0)
  })

  it('isBookmarked returns true/false correctly', () => {
    const { result } = renderHook(() => useBookmarks('test-book'))
    expect(result.current.isBookmarked(5)).toBe(false)
    act(() => result.current.toggleBookmark(5))
    expect(result.current.isBookmarked(5)).toBe(true)
  })

  it('removeBookmark removes by page', () => {
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.toggleBookmark(5))
    act(() => result.current.toggleBookmark(10))
    expect(result.current.bookmarks).toHaveLength(2)
    act(() => result.current.removeBookmark(5))
    expect(result.current.bookmarks).toHaveLength(1)
    expect(result.current.bookmarks[0].page).toBe(10)
  })

  it('enqueues upsert to annotationSync on add', () => {
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.toggleBookmark(7, 'My Bookmark'))
    expect(mockEnqueueBookmark).toHaveBeenCalledWith(
      'upsert',
      expect.objectContaining({ contentKey: 'test-book', page: 7 })
    )
  })

  it('enqueues delete to annotationSync on remove', () => {
    const existing = [{ clientId: 'b1', page: 5, label: 'Page 5', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }]
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify(existing))
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.toggleBookmark(5))
    expect(mockEnqueueBookmark).toHaveBeenCalledWith(
      'delete',
      expect.objectContaining({ clientId: 'b1', page: 5 })
    )
  })

  it('triggers fullSync on mount when online', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    renderHook(() => useBookmarks('test-book'))
    // Wait for effect to fire
    await vi.waitFor(() => expect(mockFullSync).toHaveBeenCalled())
  })

  it('does not trigger fullSync when offline', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    renderHook(() => useBookmarks('test-book'))
    expect(mockFullSync).not.toHaveBeenCalled()
  })

  it('merge: server-newer overwrites local', async () => {
    const localBookmark = { clientId: 'b1', page: 5, label: 'old', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify([localBookmark]))
    mockFullSync.mockResolvedValue({
      bookmarks: [{ clientId: 'b1', contentKey: 'test-book', page: 5, label: 'new', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
      highlights: [],
    })
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    const { result } = renderHook(() => useBookmarks('test-book'))
    await vi.waitFor(() => expect(result.current.bookmarks.find(b => b.clientId === 'b1')?.label).toBe('new'))
  })

  it('merge: server deletedAt removes local item', async () => {
    const localBookmark = { clientId: 'b1', page: 5, label: 'Page 5', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify([localBookmark]))
    mockFullSync.mockResolvedValue({
      bookmarks: [{ clientId: 'b1', deletedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }],
      highlights: [],
    })
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    const { result } = renderHook(() => useBookmarks('test-book'))
    await vi.waitFor(() => expect(result.current.bookmarks).toHaveLength(0))
  })

  const local = (clientId: string, page: number, updatedAt: string) =>
    ({ clientId, page, label: '', createdAt: updatedAt, updatedAt })

  async function syncedIds(localBookmarks: unknown[], server: object) {
    localStorage.setItem('reader-bookmarks-test-book', JSON.stringify(localBookmarks))
    mockFullSync.mockResolvedValue({
      bookmarks: [{ contentKey: 'test-book', label: '', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...server }],
      highlights: [],
    })
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    const { result } = renderHook(() => useBookmarks('test-book'))
    await act(async () => {})
    return result.current.bookmarks.map((b) => b.clientId)
  }

  it('merge: a live server item replaces the old copy of its page', async () => {
    const ids = await syncedIds(
      [local('old', 5, '2025-01-01T00:00:00Z'), local('other', 6, '2025-01-01T00:00:00Z')],
      { clientId: 'server', page: 5, deletedAt: null },
    )
    expect(ids).toEqual(['other', 'server'])
  })

  it('merge: a server deletion removes a leftover copy of its page', async () => {
    const ids = await syncedIds(
      [local('leftover', 5, '2025-01-01T00:00:00Z'), local('other', 6, '2025-01-01T00:00:00Z')],
      { clientId: 'server', page: 5, deletedAt: '2026-01-01T00:00:00Z' },
    )
    expect(ids).toEqual(['other'])
  })

  it('merge: a server deletion removes a sent copy even if the device clock is ahead', async () => {
    const ids = await syncedIds(
      [local('sent', 5, '2026-02-01T00:00:00Z')],
      { clientId: 'server', page: 5, deletedAt: '2026-01-01T00:00:00Z' },
    )
    expect(ids).toEqual([])
  })

  // The device clock is slow: the unsent bookmark looks older than what the server did before it
  it.each([
    ['live item', null],
    ['deletion', '2026-01-01T00:00:00Z'],
  ])('merge: a queued bookmark stays over a server %s of its page', async (_, deletedAt) => {
    mockQueuedUpserts.mockReturnValue(new Set(['unsent']))
    const ids = await syncedIds(
      [local('unsent', 5, '2020-01-01T00:00:00Z')],
      { clientId: 'server', page: 5, deletedAt },
    )
    expect(ids).toEqual(['unsent'])
  })
})

describe('useBookmarks with several students', () => {
  beforeEach(() => {
    localStorage.clear()
    mockFullSync.mockReset().mockResolvedValue({ bookmarks: [], highlights: [] })
  })

  afterEach(() => setStudyDataUser(null))

  it("does not show one student's bookmarks to another", () => {
    setStudyDataUser('u1')
    localStorage.setItem('reader-bookmarks-book:user:u1', JSON.stringify([{ clientId: 'a1', page: 1, label: '', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z', deletedAt: null }]))
    expect(renderHook(() => useBookmarks('book')).result.current.bookmarks).toHaveLength(1)

    setStudyDataUser('u2')
    expect(renderHook(() => useBookmarks('book')).result.current.bookmarks).toEqual([])
  })

  it('saves what a sync returns for the student who started it', async () => {
    let answer!: (result: unknown) => void
    mockFullSync.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    setStudyDataUser('u1')
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    renderHook(() => useBookmarks('book'))

    setStudyDataUser('u2')
    await act(async () => { answer({ highlights: [], bookmarks: [{ clientId: 'a1', page: 1, label: '', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z', deletedAt: null }] }) })

    expect(localStorage.getItem('reader-bookmarks-book:user:u1')).toContain('a1')
    expect(localStorage.getItem('reader-bookmarks-book:user:u2')).toBeNull()
  })
})

describe('useBookmarks and a deleted row the server has blanked', () => {
  it('shows nothing of it, on a device that never had it', async () => {
    localStorage.clear()
    mockFullSync.mockReset().mockResolvedValue({
      highlights: [],
      bookmarks: [{
        clientId: 'gone', contentKey: 'test-book', page: 2, label: null,
        createdAt: '2025-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', deletedAt: '2026-01-01T00:00:00Z',
      }],
    })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const { result } = renderHook(() => useBookmarks('test-book'))
    await act(async () => {})
    expect(mockFullSync).toHaveBeenCalled()
    expect(result.current.bookmarks).toEqual([])
  })
})

describe('useBookmarks with the real sync service', () => {
  it('keeps a deleted bookmark gone when a sync cannot send the delete', async () => {
    const { annotationSync: real } = await vi.importActual<typeof import('../../services/annotation-sync')>(
      '../../services/annotation-sync',
    )
    const item = { page: 5, label: 'Page 5', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' }
    setStudyDataUser('u1')
    localStorage.setItem('reader-bookmarks-test-book:user:u1', JSON.stringify([{ ...item, clientId: 'x1' }]))
    vi.spyOn(api, 'getMe').mockResolvedValue({ authenticated: true, userId: 'u1' })
    vi.spyOn(api, 'syncBookmarks').mockRejectedValue(Object.assign(new Error('no'), { status: 500 }))
    const serverRow = { ...item, clientId: 'x1', contentKey: 'test-book', deletedAt: null }
    vi.spyOn(api, 'getAnnotationChanges').mockResolvedValue({
      bookmarks: [serverRow], highlights: [], serverTime: '2025-02-01T00:00:00Z',
    } as never)
    mockEnqueueBookmark.mockImplementation((action, value) => real.enqueueBookmark(action, value))
    let synced: Promise<unknown> | undefined
    mockFullSync.mockImplementation((key: string) => (synced = real.fullSync(key)))
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    const { result } = renderHook(() => useBookmarks('test-book'))
    act(() => result.current.removeBookmark(5))

    await act(async () => {
      window.dispatchEvent(new Event('online'))
      await synced
    })

    expect(api.syncBookmarks).toHaveBeenCalled()
    expect(result.current.bookmarks).toEqual([])
    vi.restoreAllMocks()
  })
})
