import { useEffect, useState } from 'react'

/**
 * Keeps the screen on while `active`. The browser lets go of the lock when the page is hidden, so
 * it is asked for again on return. True where it can't be had, so the screen may turn off.
 */
export function useWakeLock(active: boolean): boolean {
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    if (!active) return
    setRefused(false)
    const wakeLock = (navigator as Partial<Navigator>).wakeLock
    if (!wakeLock) {
      setRefused(true)
      return
    }
    let sentinel: WakeLockSentinel | null = null
    let asking = false
    let stopped = false
    const take = () => {
      if (document.visibilityState !== 'visible' || asking || (sentinel && !sentinel.released)) return
      asking = true
      wakeLock.request('screen').then(
        (got) => {
          asking = false
          if (stopped) {
            void got.release().catch(() => {})
            return
          }
          sentinel = got
          setRefused(false)
          // The system may take it back with the page still in view, as when the battery runs low.
          got.addEventListener('release', () => {
            if (!stopped) take()
          })
        },
        () => {
          asking = false
          if (!stopped) setRefused(true)
        },
      )
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      stopped = true
      document.removeEventListener('visibilitychange', take)
      void sentinel?.release().catch(() => {})
    }
  }, [active])

  return active && refused
}
