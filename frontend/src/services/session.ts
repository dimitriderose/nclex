/**
 * Keeps the login alive. The login cookie is short-lived: a protected request that is answered
 * 401 was not executed, so it is renewed and the request repeated.
 */

import { noteAnswer, noteNoAnswer } from './connection'

const CHANGES_SESSION =
  /^\/api\/(auth\/(login|second-step(\/recovery)?|passkey\/login|register|logout|reset-password)|account\/(password|email|delete|two-factor\/complete))$/
// A success here replaces whoever was signed in, which also settles an earlier logout.
const SETS_LOGIN = /^\/api\/auth\/(login|second-step(\/recovery)?|passkey\/login|register|logout)$/
const REFRESH_TIMEOUT_MS = 15_000
const QUEUED_TIMEOUT_MS = 20_000
const LOCK_TIMEOUT_MS = 30_000
// For the other session changes, a timeout may only mean that the answer was lost.
const UNCONFIRMED_MESSAGE = 'The server took too long to answer. Reload the page to check whether the change was made.'
// Set until the server confirms a logout. A login lasts for days, so a logout that never
// arrived would leave the student signed in, which matters on a shared computer.
const LOGOUT_PENDING_KEY = 'nclex:logout_pending'

type Renewal = 'renewed' | 'over' | 'unreachable'

type Gate = { mustChangePassword: true } | { twoFactorSetupRequired: true }

// The server's refusals of a session that has something to set up first.
const GATES: Record<string, Gate> = {
  PasswordChangeRequired: { mustChangePassword: true },
  TwoFactorSetupRequired: { twoFactorSetupRequired: true },
}

// Paths that stay the admin's own while viewing a student. Matches what the server refuses.
const OWN_PATHS = /^\/api\/(admin|auth|account)(\/|\?|$)/

const listeners = new Set<() => void>()
const setupListeners = new Set<(gate: Gate) => void>()
// Set while an admin looks at the app as a student. Held in memory only.
let viewing: { token: string; onExpired: () => void } | null = null
let renewing: Promise<Renewal> | null = null
let lastTurn: Promise<unknown> = Promise.resolve()
// Counts successful logins and logouts, so a request is not repeated under a different one.
let loginChanges = 0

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

// In place of AbortSignal.timeout, which Safari before 16 lacks.
export async function withTimeout<T>(
  ms: number,
  run: (signal: AbortSignal, stopClock: () => void) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  const stopClock = () => clearTimeout(timer)
  try {
    return await run(controller.signal, stopClock)
  } finally {
    stopClock()
  }
}

// Refreshes and session-changing requests run one at a time: a late refresh response would
// overwrite the cookies they set. Every task must time out, or it would hold up the rest.
function inTurn<T>(task: () => Promise<T>, ifBusy: () => T): Promise<T> {
  // Tabs share cookies, so they take turns too where the browser allows it.
  if (navigator.locks) {
    // A suspended tab may hold the lock, so only the wait for it is limited.
    return withTimeout(LOCK_TIMEOUT_MS, async (signal, stopClock) => {
      try {
        return await navigator.locks.request('nclex-session', { signal }, () => {
          stopClock()
          return task()
        })
      } catch (err) {
        if (signal.aborted) return ifBusy()
        throw err
      }
    })
  }
  const result = lastTurn.then(task)
  lastTurn = result.catch(() => {})
  return result
}

// The shape the service worker answers with when offline.
function unreachableResponse(message = 'Could not reach the server. Please try again.'): Response {
  return new Response(
    JSON.stringify({ error: 'offline', message }),
    { status: 503, headers: { 'Content-Type': 'application/json' } }
  )
}

/** A request that changes the session. Call it inside a turn. */
function sendChange(url: string, init?: RequestInit): Promise<Response> {
  return withTimeout(QUEUED_TIMEOUT_MS, async (signal) => {
    let response: Response
    try {
      response = await fetch(url, { ...init, signal })
    } catch (err) {
      if (!signal.aborted) throw err
      return unreachableResponse(SETS_LOGIN.test(url) ? undefined : UNCONFIRMED_MESSAGE)
    }
    // Done within the turn, so a queued resend cannot sign out whoever signs in.
    // A 202 is a sign-up that waits for approval, or a second step to take: it signed nobody in.
    if (response.ok && response.status !== 202 && SETS_LOGIN.test(url)) {
      loginChanges++
      setLogoutPending(false)
    }
    return response
  })
}

// The one endpoint whose own 503 is empty: there is no speech to send.
const EMPTY_503_PATHS = /^\/api\/voice\/speak$/

// Whether what came back is not from the server, which the caller may still want to read.
async function isNoAnswer(url: string, response: Response): Promise<boolean> {
  const { status, headers } = response
  if (status === 502 || status === 504) return true
  // A Wi-Fi sign-in page.
  if (status === 200) return !!headers?.get('Content-Type')?.includes('text/html')
  if (status !== 503) return false
  const body = await errorBody(response)
  // 'offline' is a stand-in. A 503 of the server's own has a message.
  return body?.error === 'offline' || (!body?.message && !EMPTY_503_PATHS.test(url))
}

/** Passes the answer on, telling the connection check whether the server was there. */
async function observe(url: string, request: Promise<Response>): Promise<Response> {
  let response: Response
  try {
    response = await request
  } catch (err) {
    if (err instanceof TypeError) noteNoAnswer()
    throw err
  }
  if (await isNoAnswer(url, response)) noteNoAnswer()
  else if (response.ok) noteAnswer()
  return response
}

/** Sends a logout that has not reached the server. Never rejects: a failure keeps it pending. */
export function resendPendingLogout(): Promise<void> {
  return inTurn(async () => {
    if (!isLogoutPending()) return
    await observe('/api/auth/logout', sendChange('/api/auth/logout', { method: 'POST', credentials: 'include' }))
  }, () => {}).catch(() => {})
}

async function refresh(): Promise<Renewal> {
  // The student has logged out, even if the server has not heard yet.
  if (isLogoutPending()) return 'over'
  try {
    const res = await withTimeout(REFRESH_TIMEOUT_MS, (signal) =>
      fetch('/api/auth/refresh', { method: 'POST', credentials: 'include', signal })
    )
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
    // The timeout covers reading the body too.
    return await withTimeout(REFRESH_TIMEOUT_MS, async (signal) => {
      const res = await fetch('/api/auth/me', { credentials: 'include', signal })
      if (res.ok) {
        const { authenticated } = await res.json()
        if (authenticated === true) return 'renewed'
        if (authenticated === false) return 'over'
      }
      return 'unreachable'
    })
  } catch {
    // No answer, so the login may well be fine.
    return 'unreachable'
  }
}

/** Callers that arrive while a renewal is running share its result. */
export function renewSession(): Promise<Renewal> {
  renewing ??= inTurn<Renewal>(refresh, () => 'unreachable')
    .then((renewal) => {
      if (renewal === 'unreachable') noteNoAnswer()
      return renewal
    })
    .finally(() => {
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

/** Ends this tab's session without a server logout: the login is over, or is someone else's. */
export function endSession(): void {
  loginChanges++
  listeners.forEach((listener) => listener())
}

/** The returned function says whether the login has changed since this was called. */
export function watchForLoginChange(): () => boolean {
  const startedAt = loginChanges
  return () => loginChanges !== startedAt
}

/**
 * Called when the server says something has to be set up first, with what that changes about
 * the login. Returns an unsubscribe function.
 */
export function onSetupRequired(listener: (gate: Gate) => void): () => void {
  setupListeners.add(listener)
  return () => {
    setupListeners.delete(listener)
  }
}

/**
 * From here until stopViewing(), this tab reads as the student and writes nothing. Call it
 * before any component that shows the student's data is rendered.
 */
export function startViewing(token: string, onExpired: () => void): void {
  viewing = { token, onExpired }
}

export const isViewingStudent = () => viewing !== null

export function stopViewing(): void {
  viewing = null
}

// Never rejects: an answer that is not the server's JSON has no body.
async function errorBody(response: Response): Promise<{ error?: unknown; message?: unknown } | undefined> {
  try {
    return (await response.clone().json()) ?? undefined
  } catch {
    return undefined
  }
}

/** fetch for protected endpoints. */
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  // Decided once, so that a repeat after a renewal is sent the same way as the first try.
  const view = OWN_PATHS.test(url) ? null : viewing
  if (view) {
    // 403 is one of the refusals that the sync queue keeps its items through.
    if ((init?.method ?? 'GET').toUpperCase() !== 'GET') {
      return new Response(
        JSON.stringify({ error: 'ViewAsReadOnly', message: 'Read-only while viewing as a student.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    }
    init = { ...init, headers: { ...(init?.headers as Record<string, string>), 'X-View-As': view.token } }
  }
  const response = await sendRequest(url, init)
  if (response.status === 403) {
    const code = (await errorBody(response))?.error
    if (view && code === 'ViewAsExpired') view.onExpired()
    else {
      const gate = GATES[String(code)]
      if (gate) setupListeners.forEach((listener) => listener(gate))
    }
  }
  return response
}

async function sendRequest(url: string, init?: RequestInit): Promise<Response> {
  const changesSession = CHANGES_SESSION.test(url)
  const transmit = () => observe(url, changesSession ? sendChange(url, init) : fetch(url, init))
  // Only the request itself takes a turn: holding it while renewing would deadlock.
  const send = (request: () => Promise<Response>) =>
    changesSession ? inTurn(request, () => unreachableResponse()) : request()

  let sentUnder = loginChanges
  const response = await send(() => {
    sentUnder = loginChanges
    return transmit()
  })
  // On /api/auth/*, a 401 is about what was sent, such as a wrong password.
  if (response.status !== 401 || url.startsWith('/api/auth/')) return response

  const renewal = await renewSession()
  // After another login or logout, the request is no longer this student's to repeat.
  if (loginChanges !== sentUnder) return response
  if (renewal === 'unreachable') return unreachableResponse()
  if (renewal === 'over') {
    endSession()
    return response
  }
  // Checked again, as a login may have been waiting for its turn ahead of the repeat.
  return send(async () => (loginChanges === sentUnder ? transmit() : response))
}
