import { useEffect, useRef } from 'react'
import { onReconnect } from '../services/connection'

/** Calls `reload` when the connection is back, but only while `failed`: something is waiting on it. */
export function useReloadOnReconnect(failed: unknown, reload: () => void): void {
  const latest = useRef(reload)
  latest.current = reload
  const waiting = Boolean(failed)
  useEffect(() => (waiting ? onReconnect(() => latest.current()) : undefined), [waiting])
}
