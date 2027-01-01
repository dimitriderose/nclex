import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react'
import { useDialogKeys } from '../../hooks/useDialogKeys'

interface ReaderSheetProps {
  className: string
  label: string
  onClose: () => void
  children: ReactNode
}

// The reader behind would take a swipe here as a page turn.
const keep = (e: TouchEvent) => e.stopPropagation()

/** A sheet or menu over the page, which stays undimmed. Tapping outside it or Escape closes it. */
export function ReaderSheet({ className, label, onClose, children }: ReaderSheetProps) {
  const ref = useRef<HTMLDivElement>(null)
  useDialogKeys(ref, false, onClose)

  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
  }, [])

  return (
    <div onTouchStart={keep} onTouchEnd={keep}>
      <div className="reader-backdrop" onClick={onClose} />
      <div ref={ref} className={className} role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>
  )
}
