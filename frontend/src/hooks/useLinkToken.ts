import { useLayoutEffect, useState } from 'react'

function hashToken(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('token') ?? ''
}

// Reads #token=... from an emailed link, then removes it from the address bar so it can't
// end up in an error report. Reading and removing are separate because StrictMode runs
// initialisers twice, and the second read must still find the token.
export function useLinkToken(): string {
  const [token, setToken] = useState(hashToken)

  useLayoutEffect(() => {
    // Also runs on hashchange: opening a newer link in the same tab only changes the hash.
    const takeToken = () => {
      if (!window.location.hash) return
      const next = hashToken()
      if (next) setToken(next)
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    takeToken()
    window.addEventListener('hashchange', takeToken)
    return () => window.removeEventListener('hashchange', takeToken)
  }, [])

  return token
}
