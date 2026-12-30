import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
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

type ReadChapterButtonProps = Pick<ChapterQuery, 'topic' | 'subtopic' | 'text' | 'source'>

export function ReadChapterButton({ topic, subtopic, text, source }: ReadChapterButtonProps) {
  const online = useSyncExternalStore(watchConnection, () => navigator.onLine)
  const [chapter, setChapter] = useState<TextbookChapter | null>(null)
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])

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
        <button type="button" className="read-chapter" aria-expanded={open} onClick={() => setOpen(true)}>
          <span>📖 Read: {chapter.title}</span>
          <small>{chapter.bookTitle}</small>
        </button>
      )}
      {open && <ChapterDrawer chapter={chapter} onClose={close} />}
    </>
  )
}
