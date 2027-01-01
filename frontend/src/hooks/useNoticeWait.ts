import { useEffect, useSyncExternalStore } from 'react'

// Screens that the privacy notice must not cover, which the address alone does not tell.
let waiting = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Keeps the notice back while `active` and mounted. */
export function useNoticeWait(active: boolean) {
  useEffect(() => {
    if (!active) return
    waiting++
    listeners.forEach((listener) => listener())
    return () => {
      waiting--
      listeners.forEach((listener) => listener())
    }
  }, [active])
}

export const isNoticeWaiting = () => waiting > 0

export function useIsNoticeWaiting(): boolean {
  return useSyncExternalStore(subscribe, isNoticeWaiting)
}
