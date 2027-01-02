import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { findChapters, type ChapterQuery, type TextbookChapter } from '../services/textbook'
import { ChapterDrawer } from './ChapterDrawer'
import './ReadChapterButton.css'

function watchConnection(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

type ReadChapterButtonProps = Pick<ChapterQuery, 'topic' | 'subtopic' | 'text' | 'source'> & {
  /** Just the section's title, without "Read:". */
  bare?: boolean
  /** Told as the section opens and closes. */
  onOpenChange?: (open: boolean) => void
}

export function ReadChapterButton({ topic, subtopic, text, source, bare, onOpenChange }: ReadChapterButtonProps) {
  const online = useSyncExternalStore(watchConnection, () => navigator.onLine)
  const [chapter, setChapter] = useState<TextbookChapter | null>(null)
  const [open, setOpen] = useState(false)
  const changed = useRef(onOpenChange)
  useLayoutEffect(() => {
    changed.current = onOpenChange
  })
  const show = useCallback((next: boolean) => {
    setOpen(next)
    changed.current?.(next)
  }, [])
  const close = useCallback(() => show(false), [show])

  useEffect(() => {
    if (!online) return
    let wanted = true
    findChapters({ topic, subtopic, text, source, limit: 1 })
      .then(([found]) => {
        if (wanted) setChapter(found ?? null)
      })
      // An extra: the question works without it.
      .catch((e) => console.warn('Could not look up the textbook section:', e))
    return () => {
      wanted = false
    }
  }, [online, topic, subtopic, text, source])

  if (!chapter) return null

  return (
    <>
      {online && (
        <button type="button" className="read-chapter" aria-expanded={open} onClick={() => show(true)}>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14" />
          </svg>
          <span className="read-chapter-text">
            <span>{bare ? '' : 'Read: '}{chapter.title}</span>
            <small>{chapter.bookTitle}</small>
          </span>
        </button>
      )}
      {open && <ChapterDrawer chapter={chapter} onClose={close} />}
    </>
  )
}
