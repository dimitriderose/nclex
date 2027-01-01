import { useEffect, useRef } from 'react'

/** Focus goes into a sidebar as it opens and back when it closes, and Escape closes it. */
export function useSidebarFocus(isOpen: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose

  useEffect(() => {
    const sidebar = ref.current
    if (!isOpen || !sidebar) return
    const opener = document.activeElement as HTMLElement | null
    sidebar.querySelector<HTMLElement>('.sidebar-close-btn')?.focus({ preventScroll: true })
    const onKeyDown = (e: KeyboardEvent) => {
      // A note being written has its own Escape.
      if (e.key === 'Escape' && (e.target as HTMLElement).tagName !== 'TEXTAREA') close.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const active = document.activeElement
      if (active === document.body || sidebar.contains(active)) opener?.focus({ preventScroll: true })
    }
  }, [isOpen])

  return ref
}
