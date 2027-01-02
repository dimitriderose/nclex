import { useCallback, useLayoutEffect, useState } from 'react'

const STORAGE_KEY = 'nclex:signup_code'

const hashCode = () => new URLSearchParams(window.location.hash.slice(1)).get('signup') ?? ''

function savedCode(): string {
  try {
    return sessionStorage.getItem(STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

/**
 * The code of a private sign-up link, /login#signup=..., and a way to forget it. It is moved out
 * of the address bar into this tab's storage, which keeps it across a reload. Where storage is
 * blocked, it stays in the address instead.
 */
export function useSignUpCode(): [string, () => void] {
  const [code, setCode] = useState(() => hashCode() || savedCode())

  useLayoutEffect(() => {
    // Also runs on hashchange: opening a link in the same tab only changes the hash.
    const takeCode = () => {
      const next = hashCode()
      if (!next) return
      setCode(next)
      try {
        sessionStorage.setItem(STORAGE_KEY, next)
      } catch {
        return
      }
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
    }
    takeCode()
    window.addEventListener('hashchange', takeCode)
    return () => window.removeEventListener('hashchange', takeCode)
  }, [])

  const forget = useCallback(() => {
    setCode('')
    try {
      sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      // Nothing was saved.
    }
    if (hashCode()) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }, [])

  return [code, forget]
}
