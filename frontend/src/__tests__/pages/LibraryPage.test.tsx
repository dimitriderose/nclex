import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import { LibraryPage } from '../../pages/LibraryPage'
import { api } from '../../services/api'

vi.mock('../../services/api', () => ({ api: { searchTextbooks: vi.fn() } }))

// Mock ContentReader to avoid its deep dependency tree
vi.mock('../../components/ContentReader', () => ({
  ContentReader: ({ bookTitle, onClose, initialChapter }: { bookTitle: string; onClose: () => void; initialChapter?: string }) => (
    <div data-testid="content-reader" data-chapter={initialChapter}>
      <span>{bookTitle}</span>
      <button onClick={onClose}>Close Reader</button>
    </div>
  ),
}))

vi.mock('../../components/ChapterReader', () => ({
  ChapterReader: ({ bookKey, href, onOpen, action, search }: { bookKey: string; href: string; onOpen: (href: string) => void; action: ReactNode; search: string }) => (
    <div data-testid="chapter-reader" data-search={search}>
      <p>section {bookKey} {href}</p>
      <button onClick={() => onOpen('next.xhtml')}>Follow link</button>
      {action}
    </div>
  ),
}))

// Mock the CSS import
vi.mock('../../styles/LibraryPage.css', () => ({}))

function Back() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>Browser back</button>
}

function Url() {
  return <span data-testid="url">{useLocation().search}</span>
}

function renderAt(url = '/library') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LibraryPage />
      <Back />
      <Url />
    </MemoryRouter>
  )
}

describe('LibraryPage', () => {
  it('renders all 8 book cards', () => {
    renderAt()
    const cards = document.querySelectorAll('.library-card')
    expect(cards.length).toBe(8)
  })

  it('each card has Read, EPUB, and PDF buttons', () => {
    renderAt()
    const readButtons = screen.getAllByText('Read')
    expect(readButtons).toHaveLength(8)
    const epubLinks = screen.getAllByText('EPUB')
    expect(epubLinks).toHaveLength(8)
    const pdfLinks = screen.getAllByText('PDF')
    expect(pdfLinks).toHaveLength(8)
  })

  it('clicking Read opens ContentReader', () => {
    renderAt()
    const readButtons = screen.getAllByText('Read')
    fireEvent.click(readButtons[0])
    expect(screen.getByTestId('content-reader')).toBeInTheDocument()
    expect(screen.getByText('Nursing Pharmacology 3e')).toBeInTheDocument()
  })

  it('EPUB download link has correct href', () => {
    renderAt()
    const epubLinks = screen.getAllByText('EPUB')
    expect(epubLinks[0].getAttribute('href')).toBe('/books/epubs/Nursing-Pharmacology-Third-Edition-1797958727.epub')
  })

  it('PDF download link has correct href', () => {
    renderAt()
    const pdfLinks = screen.getAllByText('PDF')
    expect(pdfLinks[0].getAttribute('href')).toBe('/books/pdfs/Nursing-Pharmacology-Third-Edition-1797958705.pdf')
  })

  it('closing ContentReader returns to library grid', () => {
    renderAt()
    fireEvent.click(screen.getAllByText('Read')[0])
    expect(screen.getByTestId('content-reader')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Close Reader'))
    expect(screen.queryByTestId('content-reader')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument()
  })

  it('shows a linked section, follows its links and goes back', () => {
    renderAt('/library?book=skills&chapter=one.xhtml')
    expect(screen.getByText('section skills one.xhtml')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Follow link'))
    expect(screen.getByText('section skills next.xhtml')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Browser back'))
    expect(screen.getByText('section skills one.xhtml')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Textbooks' }))
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument()
  })

  it('opens the whole book at the linked section', () => {
    renderAt('/library?book=skills&chapter=one.xhtml&whole=1')
    expect(screen.getByTestId('content-reader')).toHaveAttribute('data-chapter', 'one.xhtml')

    fireEvent.click(screen.getByText('Close Reader'))
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument()
  })

  it.each([
    'book=unknown&chapter=one.xhtml',
    'book=skills&chapter=../one.xhtml',
    'book=skills',
  ])('shows the plain library for %s', (query) => {
    renderAt(`/library?${query}`)
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument()
  })
})

const found = (n: number, correctedTo: string | null = null, notFound: string[] = []) => ({
  results: Array.from({ length: n }, (_, i) => ({
    bookKey: 'pharmacology',
    bookTitle: 'Nursing Pharmacology',
    title: `6.${i} Cardiac Glycosides`,
    href: `section-${i}.xhtml`,
    snippet: '…risk of Digoxin toxicity with beta-1 <b>drugs</b>…',
    matches: ['Digoxin', 'beta-1'],
  })),
  correctedTo,
  notFound,
})

describe('LibraryPage search', () => {
  const search = vi.mocked(api.searchTextbooks)
  const box = () => screen.getByRole('searchbox', { name: 'Search all eight books' })
  const type = (text: string) => fireEvent.change(box(), { target: { value: text } })
  const wait = (ms = 300) => act(() => vi.advanceTimersByTimeAsync(ms))
  const url = () => screen.getByTestId('url').textContent
  const status = () => screen.getByRole('status').textContent

  beforeEach(() => {
    vi.useFakeTimers()
    search.mockReset()
    search.mockResolvedValue(found(1))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('searches once typing stops, from two characters', async () => {
    renderAt()
    type('d')
    await wait()
    expect(search).not.toHaveBeenCalled()
    type('di')
    await wait(299)
    type('dig ')
    await wait(299)
    expect(search).not.toHaveBeenCalled()
    await wait(1)

    expect(search.mock.calls).toEqual([['dig']])
    expect(box()).toHaveValue('dig ')
    expect(status()).toBe('1 section found')
    expect(screen.getByRole('search')).toBeInTheDocument()
    // The results take the books' place.
    expect(document.querySelectorAll('.library-card')).toHaveLength(0)
  })

  it('shows each result with its matches marked, as a link to the section', async () => {
    renderAt()
    type('digoxin')
    fireEvent.submit(screen.getByRole('search'))
    await wait(0)

    const link = within(screen.getByRole('list', { name: 'Search results' })).getByRole('link')
    expect(link).toHaveAttribute('href', '/library?book=pharmacology&chapter=section-0.xhtml&q=digoxin')
    expect(link).toHaveTextContent('6.0 Cardiac Glycosides')
    expect(link).toHaveTextContent('Nursing Pharmacology')
    expect(link).toHaveTextContent('<b>drugs</b>')
    expect([...link.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Digoxin', 'beta-1'])
    // Enter again changes nothing.
    fireEvent.submit(screen.getByRole('search'))
    await wait()
    expect(search).toHaveBeenCalledTimes(1)
  })

  it.each([
    [2, '2 sections found'],
    [20, '20 best matches'],
    [0, 'Nothing found for "digoxin". Try fewer words.'],
  ])('announces %i results', async (count, message) => {
    search.mockResolvedValue(found(count))
    renderAt('/library?q=digoxin')
    expect(status()).toBe('Searching…')
    await wait(0)
    expect(status()).toBe(message)
  })

  it('ignores a late answer to an older query', async () => {
    let answerFirst: (value: ReturnType<typeof found>) => void = () => {}
    search.mockReturnValueOnce(new Promise((resolve) => { answerFirst = resolve }))
    search.mockResolvedValue(found(2))
    renderAt()
    type('dig')
    await wait()
    type('digox')
    await wait()
    await act(async () => answerFirst(found(5)))

    expect(status()).toBe('2 sections found')
  })

  it('returns to the results from a section, by Back or by its link', async () => {
    renderAt()
    type('digoxin')
    await wait()
    fireEvent.click(screen.getByRole('link', { name: /Cardiac Glycosides/ }))
    expect(screen.getByTestId('chapter-reader')).toHaveAttribute('data-search', 'digoxin')

    fireEvent.click(screen.getByText('Browser back'))
    await wait(0)
    expect(box()).toHaveValue('digoxin')
    expect(url()).toBe('?q=digoxin')

    fireEvent.click(screen.getByRole('link', { name: /Cardiac Glycosides/ }))
    fireEvent.click(screen.getByText('Follow link'))
    fireEvent.click(screen.getByRole('link', { name: 'Textbooks' }))
    await wait(0)
    expect(url()).toBe('?q=digoxin')
    expect(box()).toHaveValue('digoxin')
    expect(status()).toBe('1 section found')
  })

  it('returns to the results from the whole book', async () => {
    renderAt('/library?book=skills&chapter=one.xhtml&whole=1&q=iv')
    fireEvent.click(screen.getByText('Close Reader'))
    await wait(0)
    expect(url()).toBe('?q=iv')
  })

  it('does not overwrite the address of a section opened while typing', async () => {
    renderAt('/library?q=digoxin')
    await wait(0)
    type('digoxin tox')
    fireEvent.click(screen.getByRole('link', { name: /Cardiac Glycosides/ }))
    await wait()

    expect(url()).toContain('chapter=section-0.xhtml')
  })

  it('brings the books back when the box is cleared', async () => {
    renderAt('/library?q=digoxin')
    await wait(0)
    type('')
    await wait(0)

    expect(url()).toBe('')
    expect(status()).toBe('')
    expect(screen.queryByRole('list', { name: 'Search results' })).toBeNull()
    expect(document.querySelectorAll('.library-card')).toHaveLength(8)
  })

  it('empties the box with its clear button and returns to the books', async () => {
    renderAt()
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull()
    expect(box()).toHaveAttribute('placeholder', 'Search all eight books')
    type('digoxin')
    await wait()

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    await wait()

    expect(box()).toHaveValue('')
    expect(box()).toHaveFocus()
    expect(url()).toBe('')
    expect(document.querySelectorAll('.library-card')).toHaveLength(8)
  })

  it.each([
    [true, "The search didn't work."],
    [false, 'Search needs a connection.'],
  ])('says what went wrong (online: %s) and retries', async (online, message) => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    search.mockRejectedValueOnce(new Error('failed'))
    renderAt('/library?q=digoxin')
    await wait(0)
    expect(screen.getByRole('alert')).toHaveTextContent(message)

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await wait(0)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(status()).toBe('1 section found')
  })

  it.each([
    ['digoxen', 'digoxin', ['digoxen'], `The books don't have "digoxen".`],
    ['Digoxen toxcity', 'digoxin toxicity', ['Digoxen', 'toxcity'], `The books don't have "Digoxen" or "toxcity".`],
  ])('says that %s was searched as %s, and keeps what was typed', async (typed, to, notFound, missing) => {
    search.mockResolvedValue(found(1, to, notFound))
    renderAt()
    type(typed)
    await wait()

    expect(status()).toBe(`Showing results for "${to}". ${missing} 1 section found`)
    expect(within(screen.getByRole('status')).getByText(to).tagName).toBe('STRONG')
    expect(box()).toHaveValue(typed)
    const link = screen.getByRole('link', { name: /Cardiac Glycosides/ })
    expect(new URLSearchParams(link.getAttribute('href')!.split('?')[1]).get('q')).toBe(typed)
  })

  it('keeps the correction with its results until the next ones arrive', async () => {
    search.mockResolvedValueOnce(found(1, 'digoxin', ['digoxen']))
    search.mockReturnValueOnce(new Promise(() => {}))
    search.mockRejectedValueOnce(new Error('failed'))
    renderAt('/library?q=digoxen')
    await wait(0)

    type('heparin')
    await wait()
    expect(status()).toBe(`Showing results for "digoxin". The books don't have "digoxen". Searching…`)
    expect(screen.getByRole('list', { name: 'Search results' })).toBeInTheDocument()

    // A failure takes the results down, and the line with them.
    type('insulin')
    await wait()
    expect(screen.queryByRole('list', { name: 'Search results' })).toBeNull()
    expect(status()).toBe('')
  })

  it('drops the correction once other results arrive', async () => {
    search.mockResolvedValueOnce(found(1, 'digoxin', ['digoxen']))
    renderAt('/library?q=digoxen')
    await wait(0)
    type('digoxin')
    await wait()

    expect(status()).toBe('1 section found')
  })

  it('tries again on Enter after a failure', async () => {
    search.mockRejectedValueOnce(new Error('failed'))
    renderAt('/library?q=digoxin')
    await wait(0)
    fireEvent.submit(screen.getByRole('search'))
    await wait(0)

    expect(search).toHaveBeenCalledTimes(2)
    expect(status()).toBe('1 section found')
  })
})
