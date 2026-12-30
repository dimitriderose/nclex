import { useCallback, useEffect, useRef, useState } from 'react'

// A second history entry for the page, so that Back has somewhere to go without leaving it.
const GUARD = 'leaveGuard'

/**
 * While `active`, the browser's or phone's Back stays on the page and calls `onBack` with how far
 * it asked to go, as a number for history.go. The router never hears of it: without a data router
 * it cannot block. Returns how to leave on purpose: it steps off the extra entry, then calls `then`.
 */
export function useLeaveGuard(active: boolean, onBack: (steps: number) => void): (then: () => void) => void {
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  const leavingRef = useRef<() => void>()
  const wasActive = useRef(false)
  const activeOnMount = useRef(active)
  // A reload keeps the extra entry but not what it was guarding: one Back would seem to do nothing.
  const droppingRef = useRef(false)
  const [dropped, setDropped] = useState(false)

  useEffect(() => {
    // Once, though StrictMode runs this twice.
    if (activeOnMount.current || droppingRef.current || !window.history.state?.[GUARD]) return
    droppingRef.current = true
    const onDropped = (e: PopStateEvent) => {
      e.stopImmediatePropagation()
      window.removeEventListener('popstate', onDropped, true)
      droppingRef.current = false
      setDropped(true)
    }
    window.addEventListener('popstate', onDropped, true)
    window.history.back()
  }, [])

  useEffect(() => {
    // The old entry is still on its way out. This runs again once it has gone.
    if (droppingRef.current) return
    if (!active) {
      // Finished on the page: the extra entry has nothing left to do.
      if (wasActive.current && window.history.state?.[GUARD]) window.history.back()
      wasActive.current = false
      return
    }
    wasActive.current = true
    const state = window.history.state
    // `idx` is how the router counts its entries.
    if (!state?.[GUARD]) window.history.pushState({ ...state, idx: (state?.idx ?? 0) + 1, [GUARD]: true }, '')
    const guardAt: number = window.history.state.idx

    const onPopState = (e: PopStateEvent) => {
      // Capturing, so this runs before the router's own listener.
      e.stopImmediatePropagation()
      const then = leavingRef.current
      if (then) {
        leavingRef.current = undefined
        window.removeEventListener('popstate', onPopState, true)
        then()
        return
      }
      // Back on the extra entry.
      if (e.state?.[GUARD]) return
      const moved = typeof e.state?.idx === 'number' ? e.state.idx - guardAt : -1
      window.history.go(-moved)
      // One step of it was only the extra entry.
      onBackRef.current(Math.min(-1, moved + 1))
    }
    window.addEventListener('popstate', onPopState, true)
    return () => window.removeEventListener('popstate', onPopState, true)
  }, [active, dropped])

  return useCallback((then: () => void) => {
    if (!window.history.state?.[GUARD]) {
      then()
      return
    }
    leavingRef.current = then
    window.history.back()
  }, [])
}
