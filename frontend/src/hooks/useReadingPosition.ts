import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { readerLog } from '../reader/readerLogger'

const POSITION_SAVE_DEBOUNCE_MS = 1500

export interface UseReadingPositionOptions {
  contentKey: string
  currentPage: number
  totalPages: number
  /** The book is paginated. Until then nothing is restored or saved. */
  ready: boolean
  flipTo: (page: number, animate?: boolean) => void
  /**
   * Set when the book is opened at a section instead of the saved position: null until it is
   * there, then the page. Nothing is saved until the student leaves that page.
   */
  openedAt?: number | null
  /** The saved place has just been turned to. */
  onRestored?: () => void
}

export function useReadingPosition({
  contentKey,
  currentPage,
  totalPages,
  ready,
  flipTo,
  openedAt,
  onRestored,
}: UseReadingPositionOptions) {
  const movedRef = useRef(false)
  // The server's answer, held until the book can be turned to it.
  const [answer, setAnswer] = useState<{ contentKey: string; page?: number; failed?: boolean } | null>(null)
  // The book whose saved position has been dealt with, and whether it could not be read.
  const [restored, setRestored] = useState<{ contentKey: string; failed: boolean } | null>(null)
  const positionRestored = restored?.contentKey === contentKey
  // A place that could not be read may be further on: page 0 must not be saved over it.
  const holdAt = openedAt ?? (restored?.failed ? 0 : undefined)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // --- Fetch the saved position, once for each book ---
  const wanted = openedAt === undefined
  useEffect(() => {
    if (!wanted) return

    let cancelled = false
    api
      .getReadingPosition(contentKey)
      .then((pos) => {
        if (cancelled) return
        const saved = pos?.position as { page?: number } | undefined
        setAnswer({ contentKey, page: saved?.page })
      })
      .catch((err) => {
        readerLog.error('reading_position.restore_failed', err, { contentKey })
        if (!cancelled) setAnswer({ contentKey, failed: true })
      })

    return () => {
      cancelled = true
    }
  }, [contentKey, wanted])

  // --- Restore it, once the book is paginated ---
  useEffect(() => {
    if (!ready || positionRestored || answer?.contentKey !== contentKey) return
    const { page } = answer
    if (typeof page === 'number' && page >= 0) {
      // Not animated, like the jump to a section: a slide over the whole book can freeze the browser.
      flipTo(page, false)
      readerLog.info('reading_position.restored', { contentKey, page })
      onRestored?.()
    }
    setRestored({ contentKey, failed: !!answer.failed })
  }, [ready, positionRestored, answer, contentKey, flipTo, onRestored])

  // --- Auto-save position with debounce ---
  useEffect(() => {
    if (!ready || (openedAt === undefined ? !positionRestored : openedAt === null)) return
    if (totalPages <= 0) return
    if (holdAt !== undefined && !movedRef.current) {
      if (currentPage === holdAt) return
      movedRef.current = true
    }

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current)
    }

    saveTimerRef.current = setTimeout(() => {
      api
        .setReadingPosition(contentKey, { page: currentPage, totalPages })
        .then(() => {
          readerLog.debug('reading_position.saved', {
            contentKey,
            page: currentPage,
            totalPages,
          })
        })
        .catch((err) => {
          readerLog.error('reading_position.save_failed', err, {
            contentKey,
            page: currentPage,
          })
        })
    }, POSITION_SAVE_DEBOUNCE_MS)

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current)
      }
    }
  }, [currentPage, totalPages, contentKey, ready, positionRestored, openedAt, holdAt])
}
