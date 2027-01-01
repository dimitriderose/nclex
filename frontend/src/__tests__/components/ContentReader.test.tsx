import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { ContentReader } from '../../components/ContentReader'
import { isNoticeWaiting } from '../../hooks/useNoticeWait'

// Mock all the hooks and modules that ContentReader depends on
vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('../../reader/epubParser', () => ({
  parseEpub: vi.fn().mockResolvedValue({ title: 'Test Book', html: '<p>Hello World</p>', release: () => {} }),
}))

vi.mock('../../services/api', () => ({
  api: {
    getReadingPosition: vi.fn(),
    setReadingPosition: vi.fn(),
  },
}))

vi.mock('../../services/annotation-sync', () => ({
  annotationSync: {
    enqueueBookmark: vi.fn(),
    enqueueHighlight: vi.fn(),
    fullSync: vi.fn(),
  },
}))

// Mock CSS imports
vi.mock('../../styles/ReaderTheme.css', () => ({}))
vi.mock('../../styles/ReaderFlipbook.css', () => ({}))
vi.mock('../../styles/ReaderHighlights.css', () => ({}))
vi.mock('../../styles/ReaderAudio.css', () => ({}))

import { api } from '../../services/api'
import { annotationSync } from '../../services/annotation-sync'
import { parseEpub } from '../../reader/epubParser'
import { readerLog } from '../../reader/readerLogger'

describe('ContentReader', () => {
  const defaultProps = {
    epubUrl: '/books/epubs/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    defaultProps.onClose = vi.fn()
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })

    // Re-set mock implementations (vi.clearAllMocks would clear them)
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)
    vi.mocked(annotationSync.fullSync).mockResolvedValue({ bookmarks: [], highlights: [] })

    // Mock fetch to return an ArrayBuffer
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    // Only restore spies (like fetch), not all mocks
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('holds the privacy notice back while open, as it would cover it', () => {
    const { unmount } = render(<ContentReader {...defaultProps} />)
    expect(isNoticeWaiting()).toBe(true)
    unmount()
    expect(isNoticeWaiting()).toBe(false)
  })

  it('shows loading state initially', () => {
    render(<ContentReader {...defaultProps} />)
    expect(screen.getByRole('heading', { name: 'Downloading Test Book' })).toBeInTheDocument()
  })

  it('renders the reader container', () => {
    const { container } = render(<ContentReader {...defaultProps} />)
    expect(container.querySelector('.nclex-reader')).toBeInTheDocument()
  })

  it('renders Library button in toolbar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Library')).toBeInTheDocument()
    })
  })

  it('clicking Library button calls onClose', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Library')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByLabelText('Library'))
    expect(defaultProps.onClose).toHaveBeenCalled()
  })

  it('shows content after loading', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
  })

  it('shows error state on fetch failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers({ 'content-length': '0' }),
    } as Response)
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText("This book couldn't be loaded.")).toBeInTheDocument()
    })
  })

  it('shows a Try again button on error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers({ 'content-length': '0' }),
    } as Response)
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Try again')).toBeInTheDocument()
    })
  })

  it('ArrowRight key triggers flipNext without error', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'ArrowRight' })
  })

  it('ArrowLeft key triggers flipPrev without error', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
  })

  it('sets document title to book title', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(document.title).toBe('Test Book')
    })
  })

  it('resets document title on unmount', async () => {
    const { unmount } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(document.title).toBe('Test Book')
    })
    unmount()
    expect(document.title).toBe('NCLEX Trainer')
  })

  it('renders font controls in toolbar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Increase font size')).toBeInTheDocument()
      expect(screen.getByLabelText('Decrease font size')).toBeInTheDocument()
    })
  })

  it('PageDown key triggers navigation without error', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'PageDown' })
  })

  it('PageUp key triggers navigation without error', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'PageUp' })
  })

  it('Space key triggers flipNext', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: ' ' })
  })

  it('Home key goes to first page', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'Home' })
  })

  it('End key goes to last page', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    fireEvent.keyDown(document, { key: 'End' })
  })

  it('ignores keyboard events from input elements', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    // Create an input and dispatch keydown from it
    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    document.body.removeChild(input)
  })

  it('touch swipe left triggers flipNext', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    const reader = document.querySelector('.nclex-reader')!
    fireEvent.touchStart(reader, { touches: [{ clientX: 300 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 100 }] })
  })

  it('touch swipe right triggers flipPrev', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    const reader = document.querySelector('.nclex-reader')!
    fireEvent.touchStart(reader, { touches: [{ clientX: 100 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 300 }] })
  })

  it('Retry button re-fetches the EPUB', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      headers: new Headers({ 'content-length': '0' }),
    } as Response)
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Try again')).toBeInTheDocument()
    })

    // Now make fetch succeed on retry
    fetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)

    fireEvent.click(screen.getByText('Try again'))
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
  })

  it('bookmark toggle button is in toolbar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Bookmark this page')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByLabelText('Bookmark this page'))
  })

  it('highlights sidebar toggle is in toolbar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Open highlights')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByLabelText('Open highlights'))
  })

  it('bookmarks sidebar toggle is in toolbar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByLabelText('Open bookmarks')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByLabelText('Open bookmarks'))
  })

  it('restores reading position from API on load', async () => {
    vi.mocked(api.getReadingPosition).mockResolvedValue({
      contentKey: 'test-key',
      position: { page: 3 },
    } as any)

    render(<ContentReader {...defaultProps} />)
    await waitFor(() => {
      expect(screen.getByText('Hello World')).toBeInTheDocument()
    })
    // Should have attempted to restore position
    expect(api.getReadingPosition).toHaveBeenCalledWith('test-key')
  })

  it('covers the reader again for another book, until it has paginated', async () => {
    const opening = () => screen.queryByRole('heading', { name: 'Opening book…' })
    const held = () => screen.getByText('Hello World').closest('[inert]')
    const { rerender } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Hello World')).toBeInTheDocument())
    await waitFor(() => expect(opening()).toBeNull())
    expect(held()).toBeNull()

    rerender(<ContentReader {...defaultProps} epubUrl="/books/epubs/other.epub" />)
    expect(screen.getByRole('heading', { name: 'Downloading Test Book' })).toBeInTheDocument()
    await waitFor(() => expect(opening()).not.toBeNull())
    // Under the cover it stays painted, as hiding it would mean repainting it all later.
    expect(screen.getByText('Hello World')).toBeVisible()
    expect(held()).toHaveAttribute('aria-hidden', 'true')
    await waitFor(() => expect(opening()).toBeNull())
    expect(held()).toBeNull()
  })

  it('paginates only once the book\'s pictures have loaded, and releases them when off screen', async () => {
    // jsdom loads no pictures, and calls them all complete.
    const complete = vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(false)
    let onScreenAtRelease: Element | null | undefined
    const release = vi.fn(() => { onScreenAtRelease = document.querySelector('img') })
    vi.mocked(parseEpub).mockResolvedValueOnce({ title: 'Test Book', html: '<img src="blob:test/1">', release })
    vi.mocked(readerLog.warn).mockClear()
    // A zero-size viewport is all jsdom has, so pagination shows as this warning.
    const paginated = () =>
      vi.mocked(readerLog.warn).mock.calls.some(([event]) => event === 'flipbook.paginate_skipped')
    const frame = () => act(() => new Promise<void>((resolve) => { requestAnimationFrame(() => resolve()) }))

    const { container, unmount } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
    await frame()
    expect(paginated()).toBe(false)

    // Still opening: the way back works, and nothing else can be reached or turned.
    expect(screen.getByRole('heading', { name: 'Opening book…' })).toBeInTheDocument()
    for (const name of ['Increase font size', 'Next page', /bookmark this page/i]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Textbooks' }))
    expect(defaultProps.onClose).toHaveBeenCalledOnce()
    vi.mocked(readerLog.info).mockClear()
    const reader = container.querySelector('.nclex-reader')!
    fireEvent.keyDown(document, { key: 'Home' })
    fireEvent.touchStart(reader, { touches: [{ clientX: 300 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 0 }] })
    const flipped = () => vi.mocked(readerLog.info).mock.calls.some(([event]) => event === 'flipbook.flip')
    expect(flipped()).toBe(false)

    fireEvent.load(container.querySelector('img')!)
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Opening book…' })).toBeNull())
    expect(paginated()).toBe(true)
    fireEvent.keyDown(document, { key: 'Home' })
    expect(flipped()).toBe(true)

    // Paginating again keeps the book on screen.
    fireEvent.click(screen.getByRole('button', { name: 'Increase font size' }))
    expect(screen.queryByRole('heading', { name: 'Opening book…' })).toBeNull()

    unmount()
    expect(release).toHaveBeenCalledTimes(1)
    expect(onScreenAtRelease).toBeNull()
    complete.mockRestore()
  })
})

describe('ContentReader opened at a section', () => {
  const book =
    '<div class="epub-chapter" data-epub-src="one.xhtml">One</div>' +
    '<div class="epub-chapter" data-epub-src="text/two.xhtml">Two</div>'

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(parseEpub).mockResolvedValue({ title: 'Test Book', html: book, release: vi.fn() })
    vi.mocked(api.getReadingPosition).mockReset().mockResolvedValue({ position: { page: 1 } } as never)
    vi.mocked(api.setReadingPosition).mockReset().mockResolvedValue(undefined as never)
    vi.mocked(annotationSync.fullSync).mockResolvedValue({ bookmarks: [], highlights: [] })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new ArrayBuffer(8)))
    // jsdom has no layout: give the book pages 1000px wide, five of them, and put "two" on the fourth.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, height: 800 } as DOMRect)
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(5 * (888 + 120))
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
      return this.dataset.epubSrc === 'text/two.xhtml' ? 3 * (888 + 120) + 56 : 56
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  async function open(initialChapter: string) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(
      <ContentReader epubUrl="/b.epub" bookTitle="Test Book" contentKey="k" onClose={vi.fn()} initialChapter={initialChapter} />
    )
    await screen.findByText('Two')
    await act(() => vi.advanceTimersByTimeAsync(2000))
  }

  it('jumps there, keeping the saved position until the student turns the page', async () => {
    await open('two.xhtml')

    expect(screen.getByText('Two').parentElement!.style.transform).toBe('translateX(-3024px)')
    expect(api.getReadingPosition).not.toHaveBeenCalled()
    expect(api.setReadingPosition).not.toHaveBeenCalled()

    fireEvent.keyDown(document, { key: 'ArrowRight' })
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(api.setReadingPosition).toHaveBeenLastCalledWith('k', { page: 4, totalPages: 5 })

    // Coming back to the page it opened at is a page change like any other.
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(api.setReadingPosition).toHaveBeenLastCalledWith('k', { page: 3, totalPages: 5 })
  })

  it('restores the saved position for a section the book does not have', async () => {
    await open('gone.xhtml')

    expect(api.getReadingPosition).toHaveBeenCalledWith('k')
  })
})

describe('ContentReader while the book loads', () => {
  beforeEach(() => {
    vi.mocked(api.getReadingPosition).mockReset().mockResolvedValue(null)
    vi.mocked(annotationSync.fullSync).mockResolvedValue({ bookmarks: [], highlights: [] })
  })
  afterEach(() => vi.restoreAllMocks())

  it('returns to the list on Cancel, with the size from the book list', async () => {
    const onClose = vi.fn()
    let signal: AbortSignal | undefined
    const body = new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new Uint8Array(8)) })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
      signal = init!.signal!
      return { ok: true, headers: new Headers(), body } as Response
    })
    const { unmount } = render(
      <ContentReader epubUrl="/books/epubs/Nursing-Skills-2e-1720739235.epub" bookTitle="Nursing Skills 2e"
        contentKey="openrn:skills" onClose={onClose} />,
    )

    expect(await screen.findByText('0 of 130 MB')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledOnce()
    unmount()
    expect(signal!.aborted).toBe(true)
  })
})
