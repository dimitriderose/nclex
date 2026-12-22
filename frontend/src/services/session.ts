/**
 * Keeps the login alive. The login cookie is short-lived: a protected request that is answered
 * 401 was not executed, so it is renewed and the request repeated.
 */

const CHANGES_SESSION = /^\/api\/(auth\/(login|register|logout|reset-password)|account\/(password|delete))$/
// Responses to these leave the student signed in or out, which settles an earlier logout.
const ENDS_PENDING_LOGOUT = /^\/api\/auth\/(login|register|logout)$/
const REFRESH_TIMEOUT_MS = 15_000
const QUEUED_TIMEOUT_MS = 20_000
// Set until the server confirms a logout. A login lasts for days, so a logout that never
// arrived would leave the student signed in, which matters on a shared computer.
const LOGOUT_PENDING_KEY = 'nclex:logout_pending'

type Renewal = 'renewed' | 'over' | 'unreachable'

const listeners = new Set<() => void>()
let renewing: Promise<Renewal> | null = null
let lastTurn: Promise<unknown> = Promise.resolve()

export function isLogoutPending(): boolean {
  try {
    return localStorage.getItem(LOGOUT_PENDING_KEY) !== null
  } catch {
    return false
  }
}

export function setLogoutPending(pending: boolean): void {
  try {
    if (pending) localStorage.setItem(LOGOUT_PENDING_KEY, '1')
    else localStorage.removeItem(LOGOUT_PENDING_KEY)
  } catch (e) {
    console.warn('Could not save the logout state:', e)
  }
}

// Refreshes and session-changing requests run one at a time: a late refresh response would
// overwrite the cookies they set. Every task must time out, or it would hold up the rest.
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  // Tabs share cookies, so they take turns too where the browser allows it.
  if (navigator.locks) return navigator.locks.request('nclex-session', () => task())
  const result = lastTurn.then(task)
  lastTurn = result.catch(() => {})
  return result
}

// The shape the service worker answers with when offline.
function unreachableResponse(): Response {
  return new Response(
    JSON.stringify({ error: 'offline', message: 'Could not reach the server. Please try again.' }),
    { status: 503, headers: { 'Content-Type': 'application/json' } }
  )
}

/** A request that changes the session. Call it inside a turn. */
async function sendChange(url: string, init?: RequestInit): Promise<Response> {
  const signal = AbortSignal.timeout(QUEUED_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(url, { ...init, signal })
  } catch (err) {
    if (signal.aborted) return unreachableResponse()
    throw err
  }
  // Cleared within the turn, so a queued resend cannot sign out whoever signs in.
  if (response.ok && ENDS_PENDING_LOGOUT.test(url)) setLogoutPending(false)
  return response
}

/** Sends a logout that has not reached the server. Never rejects: a failure keeps it pending. */
export function resendPendingLogout(): Promise<void> {
  return inTurn(async () => {
    if (!isLogoutPending()) return
    await sendChange('/api/auth/logout', { method: 'POST', credentials: 'include' })
  }).catch(() => {})
}

async function refresh(): Promise<Renewal> {
  // The student has logged out, even if the server has not heard yet.
  if (isLogoutPending()) return 'over'
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    })
    if (res.ok) return 'renewed'
    if (res.status !== 401 && res.status !== 403) return 'unreachable'
  } catch {
    return 'unreachable'
  }
  // Another tab, or a password change, may have replaced the cookies already.
  return checkSession()
}

async function checkSession(): Promise<Renewal> {
  try {
    const res = await fetch('/api/auth/me', {
      credentials: 'include',
      signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
    })
    if (res.ok) {
      const { authenticated } = await res.json()
      if (authenticated === true) return 'renewed'
      if (authenticated === false) return 'over'
    }
  } catch {
    // No answer, so the login may well be fine.
  }
  return 'unreachable'
}

/** Callers that arrive while a renewal is running share its result. */
export function renewSession(): Promise<Renewal> {
  renewing ??= inTurn(refresh).finally(() => {
    renewing = null
  })
  return renewing
}

/** Called when a request finds that the login is over. Returns an unsubscribe function. */
export function onSessionEnded(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** fetch for protected endpoints. */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  // Only the request itself takes a turn: holding it while renewing would deadlock.
  const send = () => (CHANGES_SESSION.test(url) ? inTurn(() => sendChange(url, init)) : fetch(url, init))
  const response = await send()
  // On /api/auth/*, a 401 is about what was sent, such as a wrong password.
  if (response.status !== 401 || url.startsWith('/api/auth/')) return response

  const renewal = await renewSession()
  if (renewal === 'renewed') return send()
  if (renewal === 'unreachable') return unreachableResponse()
  listeners.forEach((listener) => listener())
  return response
}
