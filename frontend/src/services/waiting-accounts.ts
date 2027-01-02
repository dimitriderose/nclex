/** Keeps the navbar's count of accounts waiting for approval in step with the Admin page. */

import { useEffect, useState } from 'react'
import { adminApi } from './admin-api'
import { logger } from './logger'

const CHANGED = 'nclex:waiting-accounts'
// An answer asked for before the last change is out of date.
let changes = 0

export function announceWaiting(count: number): void {
  changes++
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: count }))
}

/** Asked again whenever `page` changes. Zero for anyone but an admin. */
export function useWaitingCount(isAdmin: boolean, page: string): number {
  const [count, setCount] = useState(0)

  useEffect(() => {
    if (!isAdmin) return
    const onChanged = (e: Event) => setCount((e as CustomEvent<number>).detail)
    window.addEventListener(CHANGED, onChanged)
    return () => window.removeEventListener(CHANGED, onChanged)
  }, [isAdmin])

  useEffect(() => {
    if (!isAdmin) return
    const asked = changes
    adminApi.getSignUps()
      .then(({ waiting }) => { if (asked === changes) setCount(waiting.length) })
      .catch((err) => logger.warn('Could not count waiting accounts', { error: String(err) }))
  }, [isAdmin, page])

  return isAdmin ? count : 0
}
