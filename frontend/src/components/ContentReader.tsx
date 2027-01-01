import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useFlipbook } from '../hooks/useFlipbook'
import { useNoticeWait } from '../hooks/useNoticeWait'
import { useReaderPreferences } from '../hooks/useReaderPreferences'
import { useAudioReader } from '../hooks/useAudioReader'
import { useHighlights, resolveXPath, type Highlight } from '../hooks/useHighlights'
import { useBookmarks } from '../hooks/useBookmarks'
import { useEPUBLoader } from '../hooks/useEPUBLoader'
import { useReaderNavigation } from '../hooks/useReaderNavigation'
import { useReadingPosition } from '../hooks/useReadingPosition'
import { readerLog } from '../reader/readerLogger'
import { OPENRN_BOOKS } from '../data/books'
import { BookStatus } from './reader/BookStatus'
import { ReaderToolbar } from './reader/ReaderToolbar'
import { FlipbookContainer } from './reader/FlipbookContainer'
import { BottomBar } from './reader/BottomBar'
import { AudioBar } from './reader/AudioBar'
import { HighlightPopup } from './reader/HighlightPopup'
import { HighlightsSidebar } from './reader/HighlightsSidebar'
import { BookmarksSidebar } from './reader/BookmarksSidebar'
import '../styles/ReaderTheme.css'
import '../styles/ReaderFlipbook.css'
import '../styles/ReaderHighlights.css'

interface ContentReaderProps {
  epubUrl: string
  bookTitle: string
  contentKey: string
  onClose: () => void
  /** A section's href, to open there instead of at the saved position. */
  initialChapter?: string
}

/**
 * Runs `run` on the next frame once the book's blob: images have loaded. Unlike data: ones they
 * load after the markup is in, and until then have no size to paginate with. Returns the cancel.
 */
function whenImagesSized(root: HTMLElement | null, run: () => void): () => void {
  let cancelled = false
  let frameId = 0
  const schedule = () => {
    if (!cancelled) frameId = requestAnimationFrame(run)
  }
  const pending = Array.from(root?.querySelectorAll('img') ?? []).filter(
    (img) => img.src.startsWith('blob:') && !img.complete,
  )
  if (pending.length === 0) schedule()
  else {
    Promise.all(pending.map((img) => new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true })
      img.addEventListener('error', resolve, { once: true })
    }))).then(schedule)
  }
  return () => {
    cancelled = true
    cancelAnimationFrame(frameId)
  }
}

export function ContentReader({
  epubUrl,
  bookTitle,
  contentKey,
  onClose,
  initialChapter,
}: ContentReaderProps) {
  // The privacy notice would be under the reader, holding the focus.
  useNoticeWait(true)

  // Sidebar toggles
  const [highlightsSidebarOpen, setHighlightsSidebarOpen] = useState(false)
  const [bookmarksSidebarOpen, setBookmarksSidebarOpen] = useState(false)

  // Highlight popup state
  const [popupPosition, setPopupPosition] = useState<{ top: number; left: number } | null>(null)
  const pendingRangeRef = useRef<Range | null>(null)

  // undefined: restore the saved position. null: still to jump to initialChapter.
  const [openedAt, setOpenedAt] = useState<number | null | undefined>(initialChapter ? null : undefined)
  const jumpedRef = useRef(false)

  // The book's first pagination has run, and the jump to initialChapter with it.
  const [paginated, setPaginated] = useState(false)

  const viewportRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)

  // --- Extracted hooks ---
  const bookBytes = OPENRN_BOOKS.find((book) => epubUrl.endsWith(`/${book.epubFile}`))?.epubBytes
  const { html, loading, progress, error, failure, readingTime, handleRetry } =
    useEPUBLoader(epubUrl, contentKey, bookBytes)

  const opened = !loading && !error
  // Until then the book is laid out, to be measured, under the opening screen.
  const ready = opened && paginated

  const prefs = useReaderPreferences()
  const audio = useAudioReader()
  const flipbook = useFlipbook({ contentRef, viewportRef })
  const {
    currentPage,
    totalPages,
    chapterInfo,
    flipNext,
    flipPrev,
    flipTo,
    pageOf,
    paginate,
    progressPercent,
  } = flipbook

  const { handleTouchStart, handleTouchEnd } = useReaderNavigation({
    flipNext,
    flipPrev,
    flipTo,
    totalPages,
    enabled: ready,
  })

  // Hooks for highlights and bookmarks
  const {
    highlights,
    addHighlight,
    removeHighlight,
    updateNote,
    renderHighlights,
  } = useHighlights(contentKey)

  const {
    bookmarks,
    toggleBookmark,
    isBookmarked,
    removeBookmark,
  } = useBookmarks(contentKey)

  // Another book, or a retry, starts over.
  useLayoutEffect(() => {
    if (loading) setPaginated(false)
  }, [loading])

  // --- Paginate after content is rendered ---
  useLayoutEffect(() => {
    if (html && !loading && !error) {
      return whenImagesSized(contentRef.current, () => {
        paginate()
        if (initialChapter && !jumpedRef.current && contentRef.current) {
          jumpedRef.current = true
          const chapter = Array.from(contentRef.current.querySelectorAll<HTMLElement>('.epub-chapter')).find((el) => {
            const src = el.dataset.epubSrc
            return src === initialChapter || src?.endsWith(`/${initialChapter}`)
          })
          if (chapter) {
            const page = pageOf(chapter)
            // Not animated: sliding across hundreds of pages can freeze the browser for a minute.
            flipTo(page, false)
            setOpenedAt(page)
          } else {
            readerLog.warn('book.chapter_missing', { contentKey, chapter: initialChapter })
            setOpenedAt(undefined)
          }
        }
        // Re-apply highlights after repagination
        if (contentRef.current) {
          renderHighlights(contentRef.current)
        }
        setPaginated(true)
      })
    }
  }, [html, loading, error, paginate, prefs.fontSize, prefs.lineHeight, prefs.margins, renderHighlights,
      initialChapter, contentKey, pageOf, flipTo])

  // --- Reading position restore + auto-save ---
  useReadingPosition({ contentKey, currentPage, totalPages, ready, flipTo, openedAt })

  // --- Text selection handling for highlight popup ---
  useEffect(() => {
    const handleSelectionEnd = () => {
      const sel = window.getSelection()
      if (!sel || sel.isCollapsed || !sel.rangeCount) {
        return
      }

      const range = sel.getRangeAt(0)
      if (
        !contentRef.current ||
        !contentRef.current.contains(range.commonAncestorContainer)
      ) {
        return
      }

      const text = range.toString().trim()
      if (!text) return

      pendingRangeRef.current = range.cloneRange()

      const rect = range.getBoundingClientRect()
      const readerEl = contentRef.current.closest('.nclex-reader')
      const readerRect = readerEl
        ? readerEl.getBoundingClientRect()
        : { left: 0, top: 0 }

      setPopupPosition({
        left: Math.max(8, rect.left + rect.width / 2 - 65 - readerRect.left),
        top: Math.max(8, rect.top - 48 - readerRect.top),
      })
    }

    const handleMouseUp = () => {
      setTimeout(handleSelectionEnd, 10)
    }

    const handleTouchEndSelection = () => {
      setTimeout(handleSelectionEnd, 300)
    }

    const el = contentRef.current
    if (!el) return

    el.addEventListener('mouseup', handleMouseUp)
    el.addEventListener('touchend', handleTouchEndSelection)

    return () => {
      el.removeEventListener('mouseup', handleMouseUp)
      el.removeEventListener('touchend', handleTouchEndSelection)
    }
  }, [html, loading, error])

  const handleHighlightColor = useCallback(
    (color: 'yellow' | 'green' | 'blue' | 'pink') => {
      if (!pendingRangeRef.current || !contentRef.current) return
      addHighlight(pendingRangeRef.current, color, contentRef.current)
      window.getSelection()?.removeAllRanges()
      pendingRangeRef.current = null
    },
    [addHighlight],
  )

  const handlePopupClose = useCallback(() => {
    setPopupPosition(null)
    pendingRangeRef.current = null
  }, [])

  // --- Bookmark toggle for current page ---
  const handleToggleBookmark = useCallback(() => {
    const page1 = currentPage + 1 // 1-indexed
    toggleBookmark(page1)
  }, [currentPage, toggleBookmark])

  // --- Highlight sidebar navigation ---
  const handleHighlightNavigate = useCallback((hl: Highlight) => {
    if (contentRef.current) {
      const node = resolveXPath(hl.startXpath, contentRef.current)
      if (node) {
        const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node as HTMLElement
        if (el) {
          const gap = parseInt(getComputedStyle(contentRef.current).columnGap) || 120
          const computed = getComputedStyle(contentRef.current)
          const padLeft = parseFloat(computed.paddingLeft) || 56
          const padRight = parseFloat(computed.paddingRight) || 56
          const viewportEl = viewportRef.current
          if (viewportEl) {
            const pageWidth = viewportEl.offsetWidth
            const colWidth = pageWidth - padLeft - padRight
            const page = Math.floor(el.offsetLeft / (colWidth + gap))
            flipTo(page)
          }
        }
      }
    }
    setHighlightsSidebarOpen(false)
  }, [flipTo])

  const handleHighlightDelete = useCallback(
    (id: string) => {
      removeHighlight(id, contentRef.current ?? undefined)
    },
    [removeHighlight],
  )

  // --- Bookmark sidebar navigation ---
  const handleBookmarkNavigate = useCallback(
    (page: number) => {
      flipTo(page - 1) // bookmarks are 1-indexed, flipTo is 0-indexed
      setBookmarksSidebarOpen(false)
    },
    [flipTo],
  )

  // Cleanup effect for book close
  useEffect(() => {
    return () => { readerLog.info('book.closed', { contentKey }) }
  }, [contentKey])

  // Set document title
  useEffect(() => {
    if (bookTitle) {
      document.title = bookTitle
    }
    return () => {
      document.title = 'NCLEX Trainer'
    }
  }, [bookTitle])

  return (
    <div
      className="nclex-reader"
      data-reader-theme={prefs.theme}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {!ready && (
        <div className="book-cover">
          <BookStatus
            title={bookTitle}
            progress={progress}
            failure={failure}
            error={error}
            onClose={onClose}
            onCancel={() => {
              readerLog.info('book.cancelled', { contentKey })
              onClose()
            }}
            onRetry={handleRetry}
          />
        </div>
      )}
      {opened && (
        // Painted under the cover, not hidden: showing it later would repaint the whole book, which
        // froze Chrome for half a minute on one. Inert keeps focus and screen readers out.
        // React 18 passes inert through only as a string.
        <div style={{ display: 'contents' }} {...(!ready && { inert: '', 'aria-hidden': true })}>
        <ReaderToolbar
          prefs={prefs}
          onClose={onClose}
          readingTimeText={readingTime}
          isBookmarked={isBookmarked(currentPage + 1)}
          bookmarkCount={bookmarks.length}
          highlightCount={highlights.length}
          onToggleBookmark={handleToggleBookmark}
          onToggleBookmarks={() => setBookmarksSidebarOpen((o) => !o)}
          onToggleHighlights={() => setHighlightsSidebarOpen((o) => !o)}
          isTTSAvailable={audio.isAvailable}
          isListening={audio.isPlaying || audio.isPaused}
          onListen={() => {
            if (audio.isPlaying || audio.isPaused) {
              audio.stop()
            } else {
              // Extract only the visible page's content for TTS
              const content = contentRef.current
              const viewport = viewportRef.current
              if (!content || !viewport) return

              const computed = getComputedStyle(content)
              const padLeft = parseFloat(computed.paddingLeft) || 56
              const padRight = parseFloat(computed.paddingRight) || 56
              const colWidth = viewport.offsetWidth - padLeft - padRight

              // Walk only direct children of the column container.
              // offsetLeft on direct children is relative to the multi-column
              // container itself, which is reliable for column detection.
              const gap = parseInt(computed.columnGap) || 120
              const stepSize = colWidth + gap
              const pageStart = currentPage * stepSize
              const pageEnd = pageStart + colWidth

              const tempEl = document.createElement('div')
              for (const child of Array.from(content.children)) {
                const el = child as HTMLElement
                if (typeof el.offsetLeft !== 'number') continue
                if (el.offsetLeft >= pageStart && el.offsetLeft < pageEnd) {
                  tempEl.appendChild(el.cloneNode(true))
                }
              }

              if (tempEl.textContent?.trim()) {
                audio.play(tempEl)
              } else {
                readerLog.warn('audio.no_page_content', { page: currentPage })
              }
            }
          }}
        />

          <FlipbookContainer
            html={html}
            prefs={prefs}
            flipbook={flipbook}
            viewportRef={viewportRef}
            contentRef={contentRef}
          />
          <HighlightPopup
            position={popupPosition}
            onHighlight={handleHighlightColor}
            onClose={handlePopupClose}
          />
          <BottomBar
            currentPage={currentPage}
            totalPages={totalPages}
            progressPercent={progressPercent}
            chapterInfo={chapterInfo}
          />
          <AudioBar audio={audio} contentRef={contentRef} />
        </div>
      )}

      <HighlightsSidebar
        highlights={highlights}
        isOpen={highlightsSidebarOpen}
        onClose={() => setHighlightsSidebarOpen(false)}
        onNavigate={handleHighlightNavigate}
        onDelete={handleHighlightDelete}
        onUpdateNote={updateNote}
      />

      <BookmarksSidebar
        bookmarks={bookmarks}
        isOpen={bookmarksSidebarOpen}
        onClose={() => setBookmarksSidebarOpen(false)}
        onNavigate={handleBookmarkNavigate}
        onDelete={removeBookmark}
      />
    </div>
  )
}
