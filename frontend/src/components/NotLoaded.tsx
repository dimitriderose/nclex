import { useConnection } from '../hooks/useConnection'
import type { Connection } from '../services/connection'
import './NotLoaded.css'

/** In place of a screen that couldn't load for want of a connection. */
export function NotLoaded({ what, lost, onRetry }: {
  what: 'progress' | 'plan'
  lost: Exclude<Connection, 'online'>
  onRetry: () => void
}) {
  const connection = useConnection()
  // The failure says which it was until the check has made up its mind.
  const offline = (connection === 'online' ? lost : connection) === 'offline'
  return (
    <div className="not-loaded">
      <p role="alert">
        {offline
          ? `You're offline. Your ${what} will show when you reconnect.`
          : `Can't reach the server. Your ${what} will show when it's back.`}
      </p>
      <button type="button" onClick={onRetry}>Try again</button>
    </div>
  )
}
