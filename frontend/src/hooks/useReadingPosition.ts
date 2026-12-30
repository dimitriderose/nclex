import { useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { readerLog } from '../reader/readerLogger'

const POSITION_SAVE_DEBOUNCE_MS = 1500

export interface UseReadingPositionOptions {
  contentKey: string
  currentPage: number
  totalPages: number
  flipTo: (page: number) => void
  /**
   * Set when the book is opened at a section instead of the saved position: null until it is
   * there, then the page. Nothing is saved until the student leaves that page.
   */
  openedAt?: number | null
}

export function useReadingPosition({
  contentKey,
  currentPage,
  totalPages,
  flipTo,
  openedAt,
}: UseReadingPositionOptions) {
  const movedRef = useRef(false)
  const [positionRestored, setPositionRestored] = useState(false)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // --- Restore reading position from API ---
  useEffect(() => {
    if (totalPages <= 0 || positionRestored || openedAt !== undefined) return

    let cancelled = false
    api
      .getReadingPosition(contentKey)
      .then((pos) => {
        if (cancelled || !pos) return
        const saved = pos.position as { page?: number }
        if (typeof saved?.page === 'number' && saved.page >= 0) {
          flipTo(saved.page)
          readerLog.info('reading_position.restored', {
            contentKey,
            page: saved.page,
          })
        }
      })
      .catch((err) => {
        readerLog.error('reading_position.restore_failed', err, { contentKey })
      })
      .finally(() => {
        if (!cancelled) setPositionRestored(true)
      })

    return () => {
      cancelled = true
    }
  }, [contentKey, totalPages, positionRestored, flipTo, openedAt])

  // --- Auto-save position with debounce ---
  useEffect(() => {
    if (openedAt === undefined ? !positionRestored : openedAt === null) return
    if (totalPages <= 0) return
    if (openedAt !== undefined && !movedRef.current) {
      if (currentPage === openedAt) return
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
  }, [currentPage, totalPages, contentKey, positionRestored, openedAt])
}
