import { useEffect, useSyncExternalStore } from 'react'

// Whether the student is in the middle of something that leaving the page would lose their
// place in. Each holder also puts its own class on <html>, for the stylesheets.

export type PlaceHold = 'exam-in-progress' | 'case-in-progress'

const holds: PlaceHold[] = []
const listeners = new Set<() => void>()

function changed() {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Holds the student's place while `active` and mounted. */
export function usePlaceHold(hold: PlaceHold, active: boolean) {
  useEffect(() => {
    if (!active) return
    const root = document.documentElement
    root.classList.add(hold)
    holds.push(hold)
    changed()
    return () => {
      root.classList.remove(hold)
      holds.splice(holds.indexOf(hold), 1)
      changed()
    }
  }, [hold, active])
}

/** What is holding the student's place, if anything. */
export function useHeldPlace(): PlaceHold | null {
  return useSyncExternalStore(subscribe, () => holds[holds.length - 1] ?? null)
}
