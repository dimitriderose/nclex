import './TextbookList.css'
import { useState, type FocusEvent, type KeyboardEvent } from 'react'
import { CC_BY, megabytes, OPENRN_BOOKS, type BookInfo } from '../data/books'
import { StudyIcon } from './StudyIcons'

/** EPUB and PDF behind one button. Escape, or moving on, folds them away. */
function Download({ book }: { book: BookInfo }) {
  const [open, setOpen] = useState(false)
  const id = `download-${book.key}`

  function leave(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }

  function escape(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Escape' || !open) return
    setOpen(false)
    event.currentTarget.querySelector('button')!.focus()
  }

  return (
    <div className="textbook-download" onBlur={leave} onKeyDown={escape}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`Download ${book.title}`}
        // Safari doesn't focus a clicked button, and only a focused one can lose focus.
        onClick={(e) => { e.currentTarget.focus(); setOpen(!open) }}
      >
        Download
        <StudyIcon name="down" size={18} />
      </button>
      <ul id={id} hidden={!open}>
        {([['EPUB', 'epubs', book.epubFile], ['PDF', 'pdfs', book.pdfFile]] as const).map(([label, folder, file]) => (
          <li key={label}>
            {/* Pressing keeps the focus where it is, or Safari would fold the list before the click. */}
            <a href={`/books/${folder}/${file}`} download={file} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(false)}>
              <StudyIcon name="download" size={18} />
              {label}
            </a>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function TextbookList({ onRead }: { onRead: (book: BookInfo) => void }) {
  return (
    <>
      <div className="library-grid">
        {OPENRN_BOOKS.map((book) => (
          <div key={book.key} className="library-card">
            <div>
              <h2>{book.title}</h2>
              {book.licence.noncommercial && (
                <p className="textbook-licence">
                  Not for commercial use:{' '}
                  <a href={book.licence.url} target="_blank" rel="noopener noreferrer">{book.licence.name}</a>
                </p>
              )}
              <Download book={book} />
            </div>
            <div className="textbook-open">
              <button
                type="button"
                className="textbook-read"
                aria-label={`Read ${book.title}`}
                aria-describedby={`size-${book.key}`}
                onClick={() => onRead(book)}
              >
                Read
              </button>
              <small id={`size-${book.key}`}>{megabytes(book.epubBytes)} MB</small>
            </div>
          </div>
        ))}
      </div>
      <p className="textbook-credit">
        Free textbooks from OpenRN by WisTech Open. Licensed{' '}
        <a href={CC_BY.url} target="_blank" rel="noopener noreferrer">{CC_BY.name}</a> unless a book says otherwise.
      </p>
    </>
  )
}
