import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Icon } from './Icon'

/**
 * A "Filters" button and the small card it opens. The card is placed against the nearest
 * positioned ancestor, the toolbar, so that it stays on a narrow screen.
 */
export function FiltersMenu({ set, children }: {
  /** How many filters are in use, so that a closed card can't hide one. */
  set: number
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      className="filters"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        className={open ? 'adm-btn filters-button open' : 'adm-btn filters-button'}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {set > 0 ? `Filters (${set})` : 'Filters'}
        <Icon d="M6 9l6 6 6-6" />
      </button>
      {open && <div id={id} className="filters-card" role="group" aria-label="Filters">{children}</div>}
    </div>
  )
}
