import { useCallback, useEffect, useRef } from 'react'

export interface UseReaderNavigationOptions {
  flipNext: () => void
  flipPrev: () => void
  flipTo: (page: number) => void
  totalPages: number
  /** False while the book cannot be turned yet: keys and swipes are ignored. */
  enabled?: boolean
}

export function useReaderNavigation({
  flipNext,
  flipPrev,
  flipTo,
  totalPages,
  enabled = true,
}: UseReaderNavigationOptions) {
  const touchStartX = useRef(0)

  // --- Keyboard navigation ---
  useEffect(() => {
    if (!enabled) return
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON'
      ) {
        return
      }

      switch (e.key) {
        case 'ArrowRight':
        case 'PageDown':
        case ' ':
          e.preventDefault()
          flipNext()
          break
        case 'ArrowLeft':
        case 'PageUp':
          e.preventDefault()
          flipPrev()
          break
        case 'Home':
          e.preventDefault()
          flipTo(0)
          break
        case 'End':
          e.preventDefault()
          flipTo(totalPages - 1)
          break
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [flipNext, flipPrev, flipTo, totalPages, enabled])

  // --- Touch navigation ---
  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX
  }, [])

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled) return
      const sel = window.getSelection()
      if (sel && sel.toString().trim()) return // user is selecting text, don't flip
      const deltaX = e.changedTouches[0].clientX - touchStartX.current
      if (deltaX > 40) {
        flipPrev()
      } else if (deltaX < -40) {
        flipNext()
      }
    },
    [flipNext, flipPrev, enabled],
  )

  return { handleTouchStart, handleTouchEnd }
}
