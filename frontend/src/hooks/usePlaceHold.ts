import { useEffect, useSyncExternalStore } from 'react'

// Whether the student is in the middle of something that leaving the page would lose their
// place in. Each holder also puts its own class on <html>, for the stylesheets.

let holds = 0
const listeners = new Set<() => void>()

function change(by: number) {
  holds += by
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Holds the student's place while `active` and mounted. */
export function usePlaceHold(className: string, active: boolean) {
  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.classList.add(className)
    change(1)
    return () => {
      root.classList.remove(className)
      change(-1)
    }
  }, [className, active])
}

export function useIsPlaceHeld(): boolean {
  return useSyncExternalStore(subscribe, () => holds > 0)
}
