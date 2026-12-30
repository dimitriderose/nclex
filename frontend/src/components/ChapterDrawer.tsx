import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { TextbookChapter } from '../services/textbook'
import { ChapterReader } from './ChapterReader'
import './ChapterDrawer.css'

interface ChapterDrawerProps {
  chapter: TextbookChapter
  onClose: () => void
}

// Several buttons can open one, but only one is on screen: a new one closes the last.
let closeOpen: (() => void) | null = null

/** For a screen that hides the button without removing it, as a tab does. */
export function closeChapterDrawer() {
  closeOpen?.()
}

// Not modal: the student reads with the question still on screen and usable.
export function ChapterDrawer({ chapter, onClose }: ChapterDrawerProps) {
  const [href, setHref] = useState(chapter.href)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    panelRef.current?.focus({ preventScroll: true })
    return () => {
      // Focus inside the panel is lost with it. Elsewhere, such as in a newer panel, it stays.
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    closeOpen?.()
    closeOpen = onClose
    return () => {
      if (closeOpen === onClose) closeOpen = null
    }
  }, [onClose])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  // The nav sits lower than usual while the offline banner is above it.
  useEffect(() => {
    const place = () => {
      const bottom = document.querySelector('.main-nav')?.getBoundingClientRect().bottom ?? 0
      panelRef.current?.style.setProperty('--nav-bottom', `${Math.max(0, bottom)}px`)
    }
    place()
    window.addEventListener('scroll', place, { passive: true })
    window.addEventListener('resize', place)
    const observer = window.ResizeObserver ? new ResizeObserver(place) : null
    observer?.observe(document.body)
    return () => {
      window.removeEventListener('scroll', place)
      window.removeEventListener('resize', place)
      observer?.disconnect()
    }
  }, [])

  return createPortal(
    <div
      ref={panelRef}
      className="chapter-drawer"
      role="dialog"
      aria-modal="false"
      aria-label={`Textbook: ${chapter.title}`}
      tabIndex={-1}
    >
      <ChapterReader
        bookKey={chapter.bookKey}
        href={href}
        title={href === chapter.href ? chapter.title : undefined}
        onOpen={setHref}
        action={
          <button type="button" className="chapter-drawer-close" aria-label="Close textbook" onClick={onClose}>
            ✕
          </button>
        }
      />
    </div>,
    document.body,
  )
}
