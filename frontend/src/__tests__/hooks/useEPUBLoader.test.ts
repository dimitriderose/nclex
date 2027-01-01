import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useEPUBLoader, BOOK_ERRORS } from '../../hooks/useEPUBLoader'
import { parseEpub } from '../../reader/epubParser'

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock('../../reader/epubParser', () => ({ parseEpub: vi.fn() }))

const parsed = (html = '<p>Hi</p>') => ({ title: 'T', html, release: vi.fn() })

/** A response whose body the test feeds piece by piece. */
function streamed(headers: Record<string, string> = {}) {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c } })
  return {
    response: { ok: true, status: 200, headers: new Headers(headers), body } as Response,
    send: (...bytes: number[]) => act(async () => { controller.enqueue(new Uint8Array(bytes)) }),
    end: () => act(async () => { controller.close() }),
    drop: () => act(async () => { controller.error(new TypeError('network error')) }),
  }
}

const opened = () => [...new Uint8Array(vi.mocked(parseEpub).mock.calls[0][0])]

async function load(headers: Record<string, string> = {}, expected?: number) {
  const book = streamed(headers)
  vi.mocked(fetch).mockResolvedValue(book.response)
  const hook = renderHook(() => useEPUBLoader('/b.epub', 'k', expected))
  await waitFor(() => expect(hook.result.current.progress.received).toBe(0))
  return { ...book, ...hook }
}

describe('useEPUBLoader', () => {
  let now = 0

  beforeEach(() => {
    vi.spyOn(globalThis, 'fetch')
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    vi.mocked(parseEpub).mockReset().mockResolvedValue(parsed())
  })

  afterEach(() => vi.restoreAllMocks())

  it('counts the download up, no more than once in a while, and opens the whole book', async () => {
    const { result, send, end } = await load({ 'content-length': '4' })
    expect(result.current.progress).toEqual({ phase: 'downloading', received: 0, total: 4 })

    await send(1)
    expect(result.current.progress.received).toBe(0)
    now += 200
    await send(2)
    expect(result.current.progress).toEqual({ phase: 'downloading', received: 2, total: 4 })
    await send(3, 4)
    await end()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.html).toBe('<p>Hi</p>')
    expect(result.current.error).toBeNull()
    expect(opened()).toEqual([1, 2, 3, 4])
  })

  it.each([
    ['no length', {} as Record<string, string>, undefined, [1, 2, 3]],
    ['the size from the list', {}, 3, [1, 2, 3]],
    ['more than expected', {}, 2, [1, 2, 3]],
    ['less than the list says, but whole', {}, 9, [1, 2, 3]],
    ['a compressed length', { 'content-length': '2', 'content-encoding': 'gzip' }, 3, [1, 2, 3]],
  ])('puts the pieces together with %s', async (_, headers, expected, bytes) => {
    const { result, send, end } = await load(headers, expected)
    for (const byte of bytes) await send(byte)
    await end()

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBeNull()
    expect(opened()).toEqual(bytes)
  })

  it('takes the total from the list when the length is compressed, and drops it once passed', async () => {
    const { result, send } = await load({ 'content-length': '1', 'content-encoding': 'br' }, 2)
    expect(result.current.progress.total).toBe(2)
    now += 200
    await send(1, 2, 3)
    expect(result.current.progress).toEqual({ phase: 'downloading', received: 3, total: null })
  })

  it('has no total when nothing tells it', async () => {
    const { result } = await load()
    expect(result.current.progress.total).toBeNull()
  })

  it('says the download stopped if it ends short of its length', async () => {
    const { result, send, end } = await load({ 'content-length': '4' })
    await send(1, 2)
    await end()

    await waitFor(() => expect(result.current.error).toBe(BOOK_ERRORS.stopped))
    expect(parseEpub).not.toHaveBeenCalled()
  })

  it('says the same if a book of no stated length is short and will not open', async () => {
    vi.mocked(parseEpub).mockRejectedValue(new Error('Invalid EPUB'))
    const { result, send, end } = await load({}, 4)
    await send(1, 2)
    await end()

    await waitFor(() => expect(result.current.failure).toBe('stopped'))
  })

  it('says a whole book that will not open could not be loaded', async () => {
    vi.mocked(parseEpub).mockRejectedValue(new Error('Invalid EPUB'))
    const { result, send, end } = await load({ 'content-length': '1' })
    await send(1)
    await end()

    await waitFor(() => expect(result.current.error).toBe(BOOK_ERRORS.other))
  })

  it.each([[true, 'stopped'], [false, 'offline']] as const)(
    'tells a dropped connection from none (online: %s)', async (online, failure) => {
      const { result, send, drop } = await load()
      await send(1)
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
      await drop()

      await waitFor(() => expect(result.current.failure).toBe(failure))
      expect(result.current.loading).toBe(false)
    })

  it('says it is offline when the request cannot be made, and tries again', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { result } = renderHook(() => useEPUBLoader('/b.epub', 'k'))
    await waitFor(() => expect(result.current.error).toBe(BOOK_ERRORS.offline))

    vi.mocked(fetch).mockResolvedValue(new Response(new Uint8Array([1])))
    act(() => result.current.handleRetry())

    await waitFor(() => expect(result.current.html).toBe('<p>Hi</p>'))
    expect(result.current.error).toBeNull()
  })

  it('stops the download when left, and says nothing of it', async () => {
    const book = streamed()
    const cancelled = vi.fn()
    let signal!: AbortSignal
    vi.mocked(fetch).mockImplementation(async (_, init) => {
      signal = init!.signal!
      return book.response
    })
    const { result, unmount } = renderHook(() => useEPUBLoader('/b.epub', 'k'))
    await waitFor(() => expect(result.current.progress.received).toBe(0))
    signal.addEventListener('abort', cancelled)

    unmount()
    await book.send(1)

    expect(cancelled).toHaveBeenCalled()
    expect(parseEpub).not.toHaveBeenCalled()
  })

  describe('releasing the book', () => {
    const answer = () => vi.mocked(fetch).mockImplementation(async () => new Response(new Uint8Array([1])))
    // The html of the latest render: what is on screen by the time an effect cleans up.
    let rendered = ''
    const open = () => renderHook(({ url }) => {
      const loader = useEPUBLoader(url, 'k')
      rendered = loader.html
      return loader
    }, { initialProps: { url: '/a.epub' } })

    it('releases it on leaving, and not before', async () => {
      answer()
      const book = parsed()
      vi.mocked(parseEpub).mockResolvedValue(book)
      const { result, unmount } = open()
      await waitFor(() => expect(result.current.html).toBe('<p>Hi</p>'))
      expect(book.release).not.toHaveBeenCalled()

      unmount()
      expect(book.release).toHaveBeenCalledTimes(1)
    })

    it('releases it once another book is asked for, with its html gone', async () => {
      answer()
      const first = parsed('<p>One</p>')
      const second = parsed('<p>Two</p>')
      vi.mocked(parseEpub).mockResolvedValueOnce(first).mockResolvedValueOnce(second)
      const { result, rerender, unmount } = open()
      await waitFor(() => expect(result.current.html).toBe('<p>One</p>'))
      let shownAtRelease: string | undefined
      first.release.mockImplementation(() => { shownAtRelease = rendered })

      rerender({ url: '/b.epub' })
      await waitFor(() => expect(result.current.html).toBe('<p>Two</p>'))
      expect(first.release).toHaveBeenCalledTimes(1)
      expect(shownAtRelease).toBe('')
      expect(second.release).not.toHaveBeenCalled()
      unmount()
      expect(second.release).toHaveBeenCalledTimes(1)
    })

    it('aborts the parse on leaving, and releases a book that arrives anyway', async () => {
      answer()
      let finish!: (book: ReturnType<typeof parsed>) => void
      vi.mocked(parseEpub).mockImplementation(() => new Promise((resolve) => { finish = resolve }))
      const { unmount } = open()
      await waitFor(() => expect(parseEpub).toHaveBeenCalled())
      const signal = vi.mocked(parseEpub).mock.calls[0][1]!
      expect(signal.aborted).toBe(false)

      unmount()
      expect(signal.aborted).toBe(true)
      const book = parsed()
      await act(async () => finish(book))
      expect(book.release).toHaveBeenCalledTimes(1)
    })
  })

  describe('where the body cannot be read in pieces', () => {
    const plain = (headers: Record<string, string>, arrayBuffer: () => Promise<ArrayBuffer>) =>
      vi.mocked(fetch).mockResolvedValue({ ok: true, headers: new Headers(headers), arrayBuffer } as Response)

    it('opens the book without a count', async () => {
      let finish!: (buffer: ArrayBuffer) => void
      plain({}, () => new Promise((resolve) => { finish = resolve }))
      const { result } = renderHook(() => useEPUBLoader('/b.epub', 'k', 8))
      await waitFor(() => expect(finish).toBeDefined())
      expect(result.current.progress).toEqual({ phase: 'downloading', received: null, total: 8 })

      await act(async () => finish(new ArrayBuffer(8)))
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current.error).toBeNull()
    })

    it.each([
      ['comes up short', { 'content-length': '9' }, () => Promise.resolve(new ArrayBuffer(8))],
      ['breaks off', {}, () => Promise.reject(new TypeError('network error'))],
    ])('says the download stopped if it %s', async (_, headers, arrayBuffer) => {
      plain(headers, arrayBuffer)
      const { result } = renderHook(() => useEPUBLoader('/b.epub', 'k'))
      await waitFor(() => expect(result.current.failure).toBe('stopped'))
    })
  })
})
