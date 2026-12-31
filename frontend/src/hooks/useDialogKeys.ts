import { useEffect, type RefObject } from 'react'

/** Escape closes a modal dialog, unless it is busy, and Tab stays inside it. */
export function useDialogKeys(dialogRef: RefObject<HTMLElement>, busy: boolean, onClose: () => void): void {
  // On the document, so it still works if focus has slipped out of the dialog.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!busy) onClose()
        return
      }
      if (e.key !== 'Tab' || !dialogRef.current) return
      const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('a[href], input, button:not([disabled])'))
      const index = focusable.indexOf(document.activeElement as HTMLElement)
      const leaving = index === -1 || index === (e.shiftKey ? 0 : focusable.length - 1)
      if (leaving) {
        e.preventDefault()
        focusable[e.shiftKey ? focusable.length - 1 : 0]?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [dialogRef, busy, onClose])
}
