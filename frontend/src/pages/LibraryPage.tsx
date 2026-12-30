import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { BackChevron } from '../components/BackChevron'
import { ChapterReader } from '../components/ChapterReader'
import { PlaceHeader } from '../components/PlaceHeader'
import { ContentReader } from '../components/ContentReader'
import { LibrarySearch } from '../components/LibrarySearch'
import { OPENRN_BOOKS, type BookInfo } from '../data/books'
import { CHAPTER_HREF, chapterUrl } from '../services/textbook'
import '../styles/LibraryPage.css'

export function LibraryPage() {
  const [activeBook, setActiveBook] = useState<BookInfo | null>(null)
  // ?book=&chapter= links to one section, and &whole=1 to the whole book opened there.
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const linkedBook = OPENRN_BOOKS.find((book) => book.key === params.get('book'))
  const href = params.get('chapter') ?? ''
  const linked = linkedBook && CHAPTER_HREF.test(href) ? linkedBook : null
  // The search a linked section was opened from, which leaving it returns to.
  const search = params.get('q') ?? ''
  const library = search ? `/library?${new URLSearchParams({ q: search })}` : '/library'

  if (linked && params.get('whole') !== '1') {
    return (
      <div className="library-chapter">
        <ChapterReader
          bookKey={linked.key}
          href={href}
          onOpen={(next) => navigate(chapterUrl({ bookKey: linked.key, href: next, search }))}
          search={search}
          action={<Link className="back-link" to={library}><BackChevron />Textbooks</Link>}
        />
      </div>
    )
  }

  const reading = linked ?? activeBook
  if (reading) {
    return (
      <ContentReader
        // A link to another section starts the reader afresh.
        key={`${reading.key}:${linked ? href : ''}`}
        epubUrl={`/books/epubs/${reading.epubFile}`}
        bookTitle={reading.title}
        contentKey={`openrn:${reading.key}`}
        initialChapter={linked ? href : undefined}
        onClose={() => (linked ? navigate(library) : setActiveBook(null))}
      />
    )
  }

  return (
    <>
      <PlaceHeader place="study" />
      <div className="library-page">
        <div className="library-header">
          <p className="library-subtitle">
            Open-source nursing textbooks from OpenRN. Free to read, download, and share (CC-BY 4.0).
          </p>
        </div>

        <LibrarySearch />

        <div className="library-grid">
          {OPENRN_BOOKS.map((book) => (
            <div key={book.key} className="library-card">
              <div className="library-card-body">
                <h3 className="library-card-title">{book.title}</h3>
                <span className="library-card-source">{book.source}</span>
              </div>
              <div className="library-card-actions">
                <button
                  className="btn btn-primary"
                  onClick={() => setActiveBook(book)}
                >
                  Read
                </button>
                <a
                  className="btn btn-secondary"
                  href={`/books/epubs/${book.epubFile}`}
                  download={book.epubFile}
                >
                  EPUB
                </a>
                <a
                  className="btn btn-secondary"
                  href={`/books/pdfs/${book.pdfFile}`}
                  download={book.pdfFile}
                >
                  PDF
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
