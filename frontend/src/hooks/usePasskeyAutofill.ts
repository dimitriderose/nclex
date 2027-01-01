/**
 * Passkey autofill: the browser suggests the student's passkey under the email box
 * (WebAuthn "conditional mediation"). It works quietly until one is picked.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { onReconnect } from '../services/connection'
import { answerWithin, finishPasskeySignIn, getCredential, isPasskeySupported } from '../services/passkeys'

// Ahead of the server's thirty minutes, so the challenge on offer is still good.
const REFRESH_MS = 25 * 60_000
// An extension that stands in for the browser may ignore an abort, so the wait for one is limited.
const CLOSE_WAIT_MS = 500

// Settles when the last request has ended. The browser refuses a second one while one is open,
// and an aborted one takes a moment to close.
let lastRequest: Promise<unknown> = Promise.resolve()

const lastRequestClosed = () => answerWithin(CLOSE_WAIT_MS, lastRequest, undefined)

async function isAutofillAvailable(): Promise<boolean> {
  try {
    return isPasskeySupported() && (await window.PublicKeyCredential.isConditionalMediationAvailable?.()) === true
  } catch {
    return false
  }
}

/** Offers passkeys until disposed of, or until one is picked. */
function offerPasskeys(onPicked: (signIn: () => Promise<void>) => void): () => void {
  let disposed = false
  let request: AbortController | undefined
  let startedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let unwatch: (() => void) | undefined

  const abort = () => {
    clearTimeout(timer)
    request?.abort()
  }
  const dispose = () => {
    disposed = true
    abort()
    document.removeEventListener('visibilitychange', restartIfStale)
    unwatch?.()
  }

  const start = async () => {
    abort()
    // A hidden page waits to be looked at, rather than using up challenges.
    if (disposed || !navigator.onLine || document.visibilityState === 'hidden') return
    const current = (request = new AbortController())
    startedAt = Date.now()
    timer = setTimeout(start, REFRESH_MS)
    try {
      const ceremony = await api.passkeyLoginOptions()
      await lastRequestClosed()
      if (current.signal.aborted) return
      const get = getCredential(ceremony.publicKey, { mediation: 'conditional', signal: current.signal })
      lastRequest = get.catch(() => {})
      const answer = await get
      if (current.signal.aborted) return
      dispose()
      onPicked(() => finishPasskeySignIn(ceremony, answer))
    } catch {
      // The student has asked for nothing yet, so there is nothing to tell them.
    }
  }

  function restartIfStale() {
    if (document.visibilityState !== 'hidden' && Date.now() - startedAt >= REFRESH_MS) start()
  }

  isAutofillAvailable().then((available) => {
    if (!available || disposed) return
    document.addEventListener('visibilitychange', restartIfStale)
    unwatch = onReconnect(restartIfStale)
    start()
  })
  return dispose
}

export function usePasskeyAutofill(enabled: boolean, onPicked: (signIn: () => Promise<void>) => void) {
  const picked = useRef(onPicked)
  picked.current = onPicked
  // Set while another way of signing in is under way.
  const held = useRef(false)
  const dispose = useRef<() => void>()
  const [round, setRound] = useState(0)

  useEffect(() => {
    if (!enabled || held.current) return
    const stopOffering = offerPasskeys((signIn) => picked.current(signIn))
    dispose.current = stopOffering
    return stopOffering
  }, [enabled, round])

  /** Resolves once the browser is free for another passkey request. */
  const stop = useCallback(() => {
    held.current = true
    dispose.current?.()
    return lastRequestClosed()
  }, [])

  const resume = useCallback(() => {
    held.current = false
    setRound((n) => n + 1)
  }, [])

  return { stop, resume }
}
