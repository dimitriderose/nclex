import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import type { ReactNode } from 'react'
import { LibraryPage } from '../../pages/LibraryPage'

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
  ChapterReader: ({ bookKey, href, onOpen, action }: { bookKey: string; href: string; onOpen: (href: string) => void; action: ReactNode }) => (
    <div>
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

function renderAt(url = '/library') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <LibraryPage />
      <Back />
    </MemoryRouter>
  )
}

describe('LibraryPage', () => {
  it('renders all 6 book cards', () => {
    renderAt()
    const cards = document.querySelectorAll('.library-card')
    expect(cards.length).toBe(6)
  })

  it('each card has Read, EPUB, and PDF buttons', () => {
    renderAt()
    const readButtons = screen.getAllByText('Read')
    expect(readButtons).toHaveLength(6)
    const epubLinks = screen.getAllByText('EPUB')
    expect(epubLinks).toHaveLength(6)
    const pdfLinks = screen.getAllByText('PDF')
    expect(pdfLinks).toHaveLength(6)
  })

  it('clicking Read opens ContentReader', () => {
    renderAt()
    const readButtons = screen.getAllByText('Read')
    fireEvent.click(readButtons[0])
    expect(screen.getByTestId('content-reader')).toBeInTheDocument()
    expect(screen.getByText('Nursing Pharmacology')).toBeInTheDocument()
  })

  it('EPUB download link has correct href', () => {
    renderAt()
    const epubLinks = screen.getAllByText('EPUB')
    expect(epubLinks[0].getAttribute('href')).toBe('/books/epubs/Nursing-Pharmacology-1714529271.epub')
  })

  it('PDF download link has correct href', () => {
    renderAt()
    const pdfLinks = screen.getAllByText('PDF')
    expect(pdfLinks[0].getAttribute('href')).toBe('/books/pdfs/Nursing-Pharmacology-1714529312.pdf')
  })

  it('closing ContentReader returns to library grid', () => {
    renderAt()
    fireEvent.click(screen.getAllByText('Read')[0])
    expect(screen.getByTestId('content-reader')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Close Reader'))
    expect(screen.queryByTestId('content-reader')).toBeNull()
    expect(screen.getByText('Textbook Library')).toBeInTheDocument()
  })

  it('shows a linked section, follows its links and goes back', () => {
    renderAt('/library?book=skills&chapter=one.xhtml')
    expect(screen.getByText('section skills one.xhtml')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Follow link'))
    expect(screen.getByText('section skills next.xhtml')).toBeInTheDocument()
    fireEvent.click(screen.getByText('Browser back'))
    expect(screen.getByText('section skills one.xhtml')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Back to Library' }))
    expect(screen.getByText('Textbook Library')).toBeInTheDocument()
  })

  it('opens the whole book at the linked section', () => {
    renderAt('/library?book=skills&chapter=one.xhtml&whole=1')
    expect(screen.getByTestId('content-reader')).toHaveAttribute('data-chapter', 'one.xhtml')

    fireEvent.click(screen.getByText('Close Reader'))
    expect(screen.getByText('Textbook Library')).toBeInTheDocument()
  })

  it.each([
    'book=unknown&chapter=one.xhtml',
    'book=skills&chapter=../one.xhtml',
    'book=skills',
  ])('shows the plain library for %s', (query) => {
    renderAt(`/library?${query}`)
    expect(screen.getByText('Textbook Library')).toBeInTheDocument()
  })
})
