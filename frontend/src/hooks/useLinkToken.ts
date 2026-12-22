import { useLayoutEffect, useState } from 'react'

// Reads #token=... from an emailed link, then removes it from the address bar so it can't
// end up in an error report. Reading and removing are separate because StrictMode runs
// initialisers twice, and the second read must still find the token.
export function useLinkToken(): string {
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '')

  useLayoutEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
  }, [])

  return token
}
