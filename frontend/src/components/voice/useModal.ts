import { useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'

const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]'

/**
 * For a dialog that covers the page: focus moves in and back, Tab stays inside, Escape closes,
 * and the page behind does not scroll.
 */
export function useModal(ref: RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  const close = useRef(onClose)
  useLayoutEffect(() => {
    close.current = onClose
  })

  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const opener = document.activeElement as HTMLElement | null
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'
    dialog.focus({ preventScroll: true })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // So that a textbook open behind stays open.
        e.preventDefault()
        e.stopPropagation()
        close.current()
        return
      }
      if (e.key !== 'Tab') return
      // As the browser tabs: nothing hidden, and one stop for a group of radios with a choice made.
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
        if (el.closest('[hidden]')) return false
        const radio = el as HTMLInputElement
        return radio.type !== 'radio' || radio.checked || !dialog.querySelector(`input[name="${radio.name}"]:checked`)
      })
      const at = items.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length
      e.preventDefault()
      items[next]?.focus()
    }
    // A control that disappears takes the focus with it.
    const keepInside = (e: FocusEvent) => {
      if (!dialog.contains(e.target as Node)) dialog.focus({ preventScroll: true })
    }
    // Capturing, so that this runs before the textbook's and the menu's handlers.
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('focusin', keepInside)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('focusin', keepInside)
      document.body.style.overflow = overflow
      opener?.focus({ preventScroll: true })
    }
  }, [ref, open])
}
