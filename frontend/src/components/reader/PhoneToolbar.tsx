import { useRef, useState } from 'react'
import type { ReaderToolbarProps } from './ReaderToolbar'
import { ReaderSheet } from './ReaderSheet'
import { TextSheet } from './TextSheet'

/** One row that fits a phone: the way out, listening, this page's bookmark, "Aa" and what is saved. */
export function PhoneToolbar({
  prefs,
  onClose,
  isBookmarked = false,
  bookmarkCount = 0,
  highlightCount = 0,
  onToggleBookmark,
  onToggleBookmarks,
  onToggleHighlights,
  onListen,
  isListening = false,
  isTTSAvailable = false,
}: ReaderToolbarProps) {
  const [open, setOpen] = useState<'text' | 'saved' | null>(null)
  const textRef = useRef<HTMLButtonElement>(null)
  const savedRef = useRef<HTMLButtonElement>(null)

  // Focus goes back first, so that a sidebar opened from here returns it to the same button.
  function close() {
    const button = open === 'text' ? textRef : savedRef
    button.current?.focus()
    setOpen(null)
  }

  return (
    <div className="reader-toolbar reader-phonebar">
      <button type="button" className="rb back" onClick={onClose}>
        <span aria-hidden="true">‹ </span>Textbooks
      </button>
      <span className="rb-space" />
      {isTTSAvailable && onListen && (
        <button
          type="button"
          className={`rb boxed${isListening ? ' on' : ''}`}
          onClick={onListen}
          aria-label={isListening ? 'Stop listening' : 'Listen'}
        >
          {isListening ? 'Stop' : 'Listen'}
        </button>
      )}
      {onToggleBookmark && (
        <button
          type="button"
          className={`rb icon${isBookmarked ? ' on' : ''}`}
          onClick={onToggleBookmark}
          aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'}
        >
          <svg width="21" height="21" viewBox="0 0 24 24" fill={isBookmarked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 3h12v18l-6-4-6 4z" />
          </svg>
        </button>
      )}
      <button
        ref={textRef}
        type="button"
        className={`rb icon aa${open === 'text' ? ' on' : ''}`}
        aria-label="Aa, text and page"
        aria-haspopup="dialog"
        aria-expanded={open === 'text'}
        onClick={() => setOpen('text')}
      >
        Aa
      </button>
      <button
        ref={savedRef}
        type="button"
        className={`rb boxed${open === 'saved' ? ' on' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open === 'saved'}
        onClick={() => setOpen('saved')}
      >
        Saved
      </button>

      {open === 'text' && <TextSheet prefs={prefs} onClose={close} />}
      {open === 'saved' && (
        <ReaderSheet className="saved-menu" label="Saved" onClose={close}>
          <button type="button" onClick={() => { close(); onToggleBookmarks?.() }}>
            Bookmarks <span>({bookmarkCount})</span>
          </button>
          <button type="button" onClick={() => { close(); onToggleHighlights?.() }}>
            Highlights <span>({highlightCount})</span>
          </button>
        </ReaderSheet>
      )}
    </div>
  )
}
