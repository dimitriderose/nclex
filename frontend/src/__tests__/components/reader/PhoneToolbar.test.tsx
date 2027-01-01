import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, renderHook } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReaderToolbar, type ReaderToolbarProps } from '../../../components/reader/ReaderToolbar'
import { BookmarksSidebar } from '../../../components/reader/BookmarksSidebar'
import { HighlightsSidebar } from '../../../components/reader/HighlightsSidebar'
import { useReaderPreferences } from '../../../hooks/useReaderPreferences'

const width = window.innerWidth
const resize = (to: number) => {
  Object.defineProperty(window, 'innerWidth', { value: to, configurable: true, writable: true })
}
const fullscreen = (name: 'fullscreenEnabled' | 'fullscreenElement', value: unknown) =>
  Object.defineProperty(document, name, { value, configurable: true })

function Bar(props: Partial<ReaderToolbarProps>) {
  const prefs = useReaderPreferences()
  return (
    <ReaderToolbar prefs={prefs} onClose={vi.fn()} onToggleBookmark={vi.fn()} onToggleBookmarks={vi.fn()}
      onToggleHighlights={vi.fn()} onListen={vi.fn()} isTTSAvailable readingTimeText="~5 min read" {...props} />
  )
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const pressed = (group: string) =>
  screen.getByRole('group', { name: group }).querySelector('[aria-pressed="true"]')!.textContent

describe('the reader toolbar on a phone', () => {
  beforeEach(() => {
    localStorage.clear()
    resize(360)
    fullscreen('fullscreenEnabled', false)
    fullscreen('fullscreenElement', null)
  })

  afterEach(() => resize(width))

  it('is one short row with the way out first, and no reading time', async () => {
    const onClose = vi.fn()
    const onListen = vi.fn()
    const onToggleBookmark = vi.fn()
    render(<Bar onClose={onClose} onListen={onListen} onToggleBookmark={onToggleBookmark} />)

    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['‹ Textbooks', 'Listen', '', 'Aa', 'Saved'])
    expect(screen.queryByText('~5 min read')).toBeNull()
    await userEvent.click(button('Textbooks'))
    await userEvent.click(button('Listen'))
    await userEvent.click(button('Bookmark this page'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(onListen).toHaveBeenCalledOnce()
    expect(onToggleBookmark).toHaveBeenCalledOnce()
  })

  it('says Stop while listening and offers to remove a bookmark', () => {
    render(<Bar isListening isBookmarked />)

    expect(button('Stop listening')).toHaveTextContent('Stop')
    expect(button('Remove bookmark')).toBeInTheDocument()
  })

  it('leaves out what the reader does not offer', () => {
    render(<Bar isTTSAvailable={false} onToggleBookmark={undefined} />)

    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['‹ Textbooks', 'Aa', 'Saved'])
  })

  it('changes the text from the Aa sheet, and gives the focus back', async () => {
    render(<Bar />)
    await userEvent.click(button('Aa, text and page'))
    expect(screen.getByRole('dialog', { name: 'Text and page' })).toBeInTheDocument()
    expect(button('Close text and page')).toHaveFocus()

    await userEvent.click(button('Increase font size'))
    expect(localStorage.getItem('reader-fs')).toBe('22')
    await userEvent.click(button('Decrease font size'))
    await userEvent.click(button('Decrease font size'))
    expect(localStorage.getItem('reader-fs')).toBe('18')

    await userEvent.click(button('Serif'))
    expect(pressed('Font')).toBe('✓ Serif')
    await userEvent.click(button('Sans'))
    await userEvent.click(button('Loose'))
    await userEvent.click(button('Narrow'))
    await userEvent.click(button('Night'))
    expect(['Font', 'Spacing', 'Margins', 'Theme'].map(pressed)).toEqual(['✓ Sans', '✓ Loose', '✓ Narrow', '✓ Night'])
    expect(localStorage.getItem('reader-lh')).toBe('relaxed')
    expect(localStorage.getItem('reader-margin')).toBe('narrow')
    expect(screen.queryByRole('button', { name: /full screen/i })).toBeNull()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button('Aa, text and page')).toHaveFocus()
  })

  it.each([
    [null, 'Full screen', 'requestFullscreen'],
    [document.body, 'Exit full screen', 'exitFullscreen'],
  ] as const)('offers full screen where the phone allows it (%#)', async (element, name, method) => {
    fullscreen('fullscreenEnabled', true)
    fullscreen('fullscreenElement', element)
    const call = vi.fn()
    Object.defineProperty(method === 'exitFullscreen' ? document : document.documentElement, method,
      { value: call, configurable: true })
    render(<Bar />)

    await userEvent.click(button('Aa, text and page'))
    await userEvent.click(button(name))

    expect(call).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens both lists from Saved, with their counts', async () => {
    const onToggleBookmarks = vi.fn()
    const onToggleHighlights = vi.fn()
    render(<Bar bookmarkCount={2} highlightCount={5} onToggleBookmarks={onToggleBookmarks}
      onToggleHighlights={onToggleHighlights} />)

    await userEvent.click(button('Saved'))
    await userEvent.click(button('Bookmarks (2)'))
    await userEvent.click(button('Saved'))
    await userEvent.click(button('Highlights (5)'))

    expect(onToggleBookmarks).toHaveBeenCalledOnce()
    expect(onToggleHighlights).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button('Saved')).toHaveFocus()
  })

  it('closes on a tap outside, without passing swipes on to the page', () => {
    const swipe = vi.fn()
    const { container } = render(<div onTouchStart={swipe} onTouchEnd={swipe}><Bar /></div>)
    fireEvent.click(button('Saved'))

    fireEvent.touchStart(screen.getByRole('dialog'))
    fireEvent.touchEnd(screen.getByRole('dialog'))
    fireEvent.click(container.querySelector('.reader-backdrop')!)

    expect(swipe).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('gives way to the full toolbar on a wider screen', () => {
    render(<Bar />)

    act(() => {
      resize(1024)
      window.dispatchEvent(new Event('resize'))
    })

    expect(screen.queryByRole('button', { name: 'Saved' })).toBeNull()
    expect(button('Library')).toBeInTheDocument()
  })
})

describe('the saved lists', () => {
  const highlight = { id: '1', text: 'a', note: '', color: 'yellow', startXpath: '', startOffset: 0, endXpath: '', endOffset: 0 }

  it.each([
    ['Close bookmarks', (isOpen: boolean, onClose: () => void) =>
      <BookmarksSidebar bookmarks={[]} isOpen={isOpen} onClose={onClose} onNavigate={vi.fn()} onDelete={vi.fn()} />],
    ['Close highlights', (isOpen: boolean, onClose: () => void) =>
      <HighlightsSidebar highlights={[highlight as never]} isOpen={isOpen} onClose={onClose} onNavigate={vi.fn()}
        onDelete={vi.fn()} onUpdateNote={vi.fn()} />],
  ])('takes the focus, closes on Escape and gives it back (%s)', async (close, sidebar) => {
    const onClose = vi.fn()
    const view = (isOpen: boolean) => <><button>Saved</button>{sidebar(isOpen, onClose)}</>
    const { rerender } = render(view(false))
    button('Saved').focus()

    rerender(view(true))
    expect(button(close)).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()

    rerender(view(false))
    expect(button('Saved')).toHaveFocus()
  })

  it('leaves Escape to a note being written', async () => {
    const onClose = vi.fn()
    render(<HighlightsSidebar highlights={[highlight as never]} isOpen onClose={onClose} onNavigate={vi.fn()}
      onDelete={vi.fn()} onUpdateNote={vi.fn()} />)

    await userEvent.click(button('Add note'))
    await userEvent.keyboard('{Escape}')

    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('the preference setters', () => {
  it('saves a chosen spacing and margin', () => {
    localStorage.clear()
    const { result } = renderHook(() => useReaderPreferences())

    act(() => {
      result.current.setLineHeightPreset('compact')
      result.current.setMarginPreset('wide')
    })

    expect([result.current.lineHeightPreset, result.current.marginPreset]).toEqual(['compact', 'wide'])
    expect(localStorage.getItem('reader-margin')).toBe('wide')
  })
})
