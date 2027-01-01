import { megabytes } from '../../data/books'
import type { BookFailure, BookProgress } from '../../hooks/useEPUBLoader'

interface BookStatusProps {
  title: string
  progress: BookProgress
  /** Set once loading has failed, with its message. */
  failure: BookFailure | null
  error: string | null
  onClose: () => void
  onCancel: () => void
  onRetry: () => void
}

const BOOK_ICON = 'M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14'
const OFFLINE_ICON =
  'M1 1l22 22M16.7 11.1a11 11 0 0 1 2.3 1.5M5 12.6a11 11 0 0 1 5.2-2.4M10.7 5a16 16 0 0 1 11.9 4M1.4 9a16 16 0 0 1 4.7-2.9M8.5 16.1a6 6 0 0 1 7 0M12 20h.01'

function amount({ total }: BookProgress, received: number | null) {
  if (received === null) return ''
  return total ? `${megabytes(received)} of ${megabytes(total)} MB` : `${megabytes(received)} MB downloaded`
}

// Read out every 10 MB, not at every step of the count.
function spoken(title: string, progress: BookProgress) {
  if (progress.phase === 'opening') return 'Opening book…'
  const step = progress.received && Math.floor(progress.received / 10_000_000) * 10_000_000
  return `Downloading ${title}${step ? `, ${amount(progress, step)}` : ''}`
}

/** What is on screen until the book is: the download, opening it, or why it failed. */
export function BookStatus({ title, progress, failure, error, onClose, onCancel, onRetry }: BookStatusProps) {
  const downloading = progress.phase === 'downloading'
  const known = downloading && progress.total !== null && progress.received !== null

  return (
    <>
      <div className="book-status-bar">
        <button type="button" className="book-back" onClick={onClose}>
          <span aria-hidden="true">‹ </span>Textbooks
        </button>
      </div>
      <div className="book-status">
        <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={failure === 'offline' ? OFFLINE_ICON : BOOK_ICON} />
        </svg>
        {failure ? (
          <>
            <h2 role="alert">{error}</h2>
            <button type="button" className="book-button primary" onClick={onRetry}>
              Try again
            </button>
          </>
        ) : (
          <>
            <h2>{downloading ? `Downloading ${title}` : 'Opening book…'}</h2>
            {downloading && progress.received !== null && <p>{amount(progress, progress.received)}</p>}
            <div
              className={`book-bar${known ? '' : ' moving'}`}
              role="progressbar"
              aria-label={downloading ? 'Download' : 'Opening'}
              {...(known && {
                'aria-valuemin': 0,
                'aria-valuemax': progress.total!,
                'aria-valuenow': progress.received!,
                'aria-valuetext': amount(progress, progress.received),
              })}
            >
              <i style={known ? { width: `${(progress.received! / progress.total!) * 100}%` } : undefined} />
            </div>
            {downloading && (
              <button type="button" className="book-button" onClick={onCancel}>
                Cancel
              </button>
            )}
          </>
        )}
        <div className="sr-only" aria-live="polite">{failure ? '' : spoken(title, progress)}</div>
      </div>
    </>
  )
}
