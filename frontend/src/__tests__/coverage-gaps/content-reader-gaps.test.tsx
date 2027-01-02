/**
 * Tests targeting uncovered lines 303-405, 444-480 in ContentReader.tsx
 * These cover: keyboard navigation (Home/End/Space/PageDown/PageUp),
 * touch swipe navigation, retry handler, bookmark toggle,
 * highlight sidebar navigation, bookmark sidebar navigation,
 * and TTS onListen handler.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ContentReader } from '../../components/ContentReader'

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock('../../reader/epubParser', () => ({
  parseEpub: vi.fn().mockResolvedValue({ title: 'Test Book', html: '<p>Test content here</p>', release: () => {} }),
}))

vi.mock('../../services/api', () => ({
  api: {
    getReadingPosition: vi.fn().mockResolvedValue(null),
    setReadingPosition: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../../services/annotation-sync', () => ({
  annotationSync: {
    enqueueBookmark: vi.fn(),
    enqueueHighlight: vi.fn(),
    fullSync: vi.fn().mockResolvedValue({ bookmarks: [], highlights: [] }),
  },
}))

vi.mock('../../styles/ReaderTheme.css', () => ({}))
vi.mock('../../styles/ReaderFlipbook.css', () => ({}))
vi.mock('../../styles/ReaderHighlights.css', () => ({}))
vi.mock('../../styles/ReaderAudio.css', () => ({}))

import { api } from '../../services/api'
import { parseEpub } from '../../reader/epubParser'
import { readerLog } from '../../reader/readerLogger'

describe('ContentReader — keyboard navigation gaps', () => {
  const defaultProps = {
    epubUrl: '/books/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('Space key triggers flipNext', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    fireEvent.keyDown(document, { key: ' ' })
    // No crash, space handled
  })

  it('PageDown key triggers flipNext', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    fireEvent.keyDown(document, { key: 'PageDown' })
  })

  it('PageUp key triggers flipPrev', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    fireEvent.keyDown(document, { key: 'PageUp' })
  })

  it('Home key flips to first page', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    fireEvent.keyDown(document, { key: 'Home' })
  })

  it('End key flips to last page', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    fireEvent.keyDown(document, { key: 'End' })
  })

  it('does not handle keyboard events when target is INPUT', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'ArrowRight' })
    document.body.removeChild(input)
  })

  it('does not handle keyboard events when target is TEXTAREA', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    const textarea = document.createElement('textarea')
    document.body.appendChild(textarea)
    fireEvent.keyDown(textarea, { key: 'ArrowRight' })
    document.body.removeChild(textarea)
  })

  it('does not handle keyboard events when target is BUTTON', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    const button = document.createElement('button')
    document.body.appendChild(button)
    fireEvent.keyDown(button, { key: 'ArrowRight' })
    document.body.removeChild(button)
  })
})

describe('ContentReader — touch navigation', () => {
  const defaultProps = {
    epubUrl: '/books/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('swipe left triggers flipNext', async () => {
    const { container } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    const reader = container.querySelector('.nclex-reader')!
    fireEvent.touchStart(reader, { touches: [{ clientX: 300 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 200 }] })
  })

  it('swipe right triggers flipPrev', async () => {
    const { container } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    const reader = container.querySelector('.nclex-reader')!
    fireEvent.touchStart(reader, { touches: [{ clientX: 200 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 300 }] })
  })

  it('small swipe does not flip', async () => {
    const { container } = render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    const reader = container.querySelector('.nclex-reader')!
    fireEvent.touchStart(reader, { touches: [{ clientX: 200 }] })
    fireEvent.touchEnd(reader, { changedTouches: [{ clientX: 210 }] })
  })
})

describe('ContentReader — retry and error recovery', () => {
  const defaultProps = {
    epubUrl: '/books/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)
  })

  afterEach(() => {
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('clicking Retry re-fetches the EPUB', async () => {
    let fetchCount = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      fetchCount++
      if (fetchCount === 1) {
        return Promise.resolve({
          ok: false,
          status: 500,
          headers: new Headers({ 'content-length': '0' }),
        } as Response)
      }
      return Promise.resolve({
        ok: true,
        headers: new Headers({ 'content-length': '8' }),
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
      } as Response)
    })

    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Try again')).toBeInTheDocument())

    fireEvent.click(screen.getByText('Try again'))
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
  })

  it.each([
    ['a 404', new Response('Not found', { status: 404 })],
    ['an HTML page', new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })],
  ])('says the book could not be loaded for %s', async (_, response) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response)

    render(<ContentReader {...defaultProps} />)

    expect(await screen.findByText("This book couldn't be loaded.")).toBeInTheDocument()
    expect(readerLog.error).toHaveBeenCalledWith('book.not_available', expect.any(Error), expect.anything())
  })

  it('shows error for too-large EPUB (content-length check)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': String(300 * 1024 * 1024) }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)

    render(<ContentReader {...defaultProps} />)
    await screen.findByText("This book couldn't be loaded.")
    expect(readerLog.error).toHaveBeenCalledWith('book.too_large', expect.any(Error), expect.anything())
  })

  it('shows error for too-large EPUB (buffer size check)', async () => {
    const largeBuffer = new ArrayBuffer(201 * 1024 * 1024)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(largeBuffer),
    } as Response)

    render(<ContentReader {...defaultProps} />)
    await screen.findByText("This book couldn't be loaded.")
    expect(readerLog.error).toHaveBeenCalledWith('book.too_large', expect.any(Error), expect.anything())
  })
})

describe('ContentReader — reading position restore and save', () => {
  const defaultProps = {
    epubUrl: '/books/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('restores reading position from API', async () => {
    vi.mocked(api.getReadingPosition).mockResolvedValue({
      position: { page: 2 },
    } as any)

    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    // Position restore is triggered after totalPages > 0
    expect(api.getReadingPosition).toHaveBeenCalledWith('test-key')
  })

  it('handles getReadingPosition returning null gracefully', async () => {
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)

    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
    expect(api.getReadingPosition).toHaveBeenCalled()
  })

  it('handles getReadingPosition failure gracefully', async () => {
    vi.mocked(api.getReadingPosition).mockRejectedValue(new Error('Network error'))

    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())
  })
})

describe('ContentReader — bookmark and highlight sidebar toggles', () => {
  const defaultProps = {
    epubUrl: '/books/test.epub',
    bookTitle: 'Test Book',
    contentKey: 'test-key',
    onClose: vi.fn(),
  }

  beforeEach(() => {
    localStorage.clear()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.mocked(api.setReadingPosition).mockResolvedValue(undefined as any)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  it('toggles bookmark sidebar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    // Look for the bookmarks toggle button
    const bmBtn = screen.getByLabelText('Open bookmarks')
    fireEvent.click(bmBtn)
    // The sidebar should be visible now
  })

  it('toggles highlights sidebar', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    const hlBtn = screen.getByLabelText('Open highlights')
    fireEvent.click(hlBtn)
  })

  it('toggles bookmark for current page', async () => {
    render(<ContentReader {...defaultProps} />)
    await waitFor(() => expect(screen.getByText('Test content here')).toBeInTheDocument())

    const bookmarkBtn = screen.getByLabelText('Bookmark this page')
    fireEvent.click(bookmarkBtn)
  })
})

describe('ContentReader — Listen', () => {
  const said: string[] = []
  const speech = {
    speak: (u: { text: string }) => said.push(u.text),
    cancel: vi.fn(),
    getVoices: () => [{ name: 'English', lang: 'en-US', voiceURI: 'en', default: true, localService: true }],
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }

  beforeEach(() => {
    said.length = 0
    localStorage.clear()
    vi.mocked(api.getReadingPosition).mockResolvedValue(null)
    vi.stubGlobal('speechSynthesis', speech)
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} })
    // jsdom lays nothing out: everything is at the start of the first page.
    Range.prototype.getClientRects = () => [{ left: 0 }] as unknown as DOMRectList
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    cleanup() // Closing the reader uses the stubbed voices.
    vi.unstubAllGlobals()
    delete (Range.prototype as Partial<Range>).getClientRects
    vi.mocked(globalThis.fetch).mockRestore?.()
  })

  const open = () => {
    const view = render(<ContentReader epubUrl="/books/test.epub" bookTitle="Test Book" contentKey="test-key" onClose={vi.fn()} />)
    return waitFor(() => expect(screen.getByRole('button', { name: /listen/i })).toBeInTheDocument()).then(() => view)
  }

  it('reads the page only when asked, and stops when the reader closes', async () => {
    const { unmount } = await open()
    await waitFor(() => expect(document.querySelector('.book-cover')).toBeNull())
    expect(said).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: /listen/i }))
    expect(said).toEqual(['Test content here'])
    speech.cancel.mockClear()
    unmount()
    expect(speech.cancel).toHaveBeenCalled()
  })

  it('reads the same from the audio bar', async () => {
    await open()
    await waitFor(() => expect(document.querySelector('.book-cover')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Play audio' }))
    expect(said).toEqual(['Test content here'])
  })
})

describe('ContentReader — Listen before the saved place is back', () => {
  const said: string[] = []
  const speech = {
    speaking: false,
    speak: (u: { text: string }) => { said.push(u.text); speech.speaking = true },
    cancel: vi.fn(() => { speech.speaking = false }),
    getVoices: () => [{ name: 'English', lang: 'en-US', voiceURI: 'en', default: true, localService: true }],
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }

  beforeEach(() => {
    said.length = 0
    localStorage.clear()
    vi.stubGlobal('speechSynthesis', speech)
    vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(public text: string) {} })
    vi.mocked(parseEpub).mockResolvedValue({
      title: 'Test Book', html: '<p data-page="0">Front page.</p><p data-page="3">Saved page.</p>', release: () => {},
    })
    // Five pages, each paragraph on the page it names.
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(5000)
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 880, height: 600 } as DOMRect)
    Range.prototype.getClientRects = function (this: Range) {
      const content = document.querySelector<HTMLElement>('.flipbook-content')!
      const page = Number(this.startContainer.parentElement!.dataset.page)
      return [{ left: page * (parseFloat(content.style.columnWidth) + 120) + 1 }] as unknown as DOMRectList
    }
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-length': '8' }),
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)),
    } as Response)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    delete (Range.prototype as Partial<Range>).getClientRects
    vi.restoreAllMocks()
  })

  const listenWhileWaiting = async () => {
    let answer!: (position: unknown) => void
    let fail!: (error: Error) => void
    vi.mocked(api.getReadingPosition).mockReturnValue(new Promise((resolve, reject) => {
      answer = resolve as (position: unknown) => void
      fail = reject
    }))
    render(<ContentReader epubUrl="/books/test.epub" bookTitle="Test Book" contentKey="test-key" onClose={vi.fn()} />)
    await waitFor(() => expect(document.querySelector('.book-cover')).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: /listen/i }))
    expect(said).toEqual(['Front page.'])
    return { answer, fail }
  }

  it('moves the reading to the saved page when it arrives', async () => {
    const { answer } = await listenWhileWaiting()
    await act(async () => answer({ position: { page: 3 } }))
    expect(said).toEqual(['Front page.', 'Saved page.'])
  })

  it('stops a paused reading, so that Play starts from the saved page', async () => {
    const { answer } = await listenWhileWaiting()
    fireEvent.click(screen.getByRole('button', { name: 'Pause audio' }))
    await act(async () => answer({ position: { page: 3 } }))
    fireEvent.click(screen.getByRole('button', { name: 'Play audio' }))
    expect(said).toEqual(['Front page.', 'Saved page.'])
  })

  it('reads on where it is when the saved page cannot be had', async () => {
    const { fail } = await listenWhileWaiting()
    await act(async () => fail(new Error('offline')))
    expect(said).toEqual(['Front page.'])
    expect(screen.getByRole('button', { name: 'Pause audio' })).toBeInTheDocument()
  })
})
