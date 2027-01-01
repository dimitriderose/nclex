import { hasNoAnswer } from './unreachable'

/** 'offline' is the device having no internet; 'server-down' is the server not answering. */
export type Connection = 'online' | 'offline' | 'server-down'

const CHECK_TIMEOUT_MS = 5_000
const SECOND_CHECK_MS = 2_000
// While down, less often the longer it lasts.
const RETRY_MS = [5_000, 10_000, 20_000, 40_000, 60_000]
// Longer than api.ts waits between its tries, so that the page has heard of the failure.
const QUIET_MS = 3_000
// A page that loads again and fails again is not told again at once.
const NOTICE_GAP_MS = 30_000

let serverDown = false
let checking = false
// Goes up when the browser goes offline or online, so that a check from before says nothing.
let generation = 0
let retries = 0
let timer: ReturnType<typeof setTimeout> | undefined
// When a request last got no answer, until the listeners have heard that the server is there.
let failedAt: number | undefined
let noticeTimer: ReturnType<typeof setTimeout> | undefined
let noticedAt = -Infinity

const changeListeners = new Set<() => void>()
const senders = new Set<() => void>()
const reloaders = new Set<() => void>()

export function getConnection(): Connection {
  if (!navigator.onLine) return 'offline'
  return serverDown ? 'server-down' : 'online'
}

function subscribe(set: Set<() => void>, listener: () => void): () => void {
  // Wrapped, so that one function subscribed twice is called twice and removed once each.
  const entry = () => listener()
  set.add(entry)
  return () => {
    set.delete(entry)
  }
}

export function onConnectionChange(listener: () => void): () => void {
  return subscribe(changeListeners, listener)
}

/**
 * Called once on each return to 'online', and after an outage too short to leave it. Those that send what is waiting pass `sends`: they are
 * called first, so that a page reloading can wait for the sync (syncQueue.settled).
 */
export function onReconnect(listener: () => void, { sends = false } = {}): () => void {
  return subscribe(sends ? senders : reloaders, listener)
}

const changed = () => changeListeners.forEach((listener) => listener())
const reconnected = () => [...senders, ...reloaders].forEach((listener) => listener())

// Plain fetch: apiFetch reports its failures back here.
async function healthy(): Promise<boolean> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  try {
    const response = await fetch('/api/health', { cache: 'no-store', signal: controller.signal })
    // A Wi-Fi sign-in page answers 200 too, but not with this.
    return response.ok && (await response.json())?.status === 'UP'
  } catch {
    return false
  } finally {
    clearTimeout(timeout)
  }
}

// Only while the page can be seen.
function scheduleRetry(): void {
  clearTimeout(timer)
  if (!serverDown || document.visibilityState === 'hidden') return
  timer = setTimeout(() => {
    retries++
    check()
  }, RETRY_MS[Math.min(retries, RETRY_MS.length - 1)])
}

function forgetFailure(): void {
  clearTimeout(noticeTimer)
  failedAt = undefined
}

// The server is there after all, but what failed meanwhile has to be told to try again.
function noticeWhenQuiet(): void {
  if (failedAt === undefined) return
  if (failedAt - noticedAt < NOTICE_GAP_MS) return forgetFailure()
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    failedAt = undefined
    noticedAt = Date.now()
    reconnected()
  }, failedAt + QUIET_MS - Date.now())
}

async function check(): Promise<void> {
  if (checking || !navigator.onLine) return
  checking = true
  clearTimeout(timer)
  const started = generation
  let good = await healthy()
  // One failure can be a blip. Once down, the next retry is the second look.
  if (!good && !serverDown && started === generation) {
    await new Promise((resolve) => setTimeout(resolve, SECOND_CHECK_MS))
    if (started === generation) good = await healthy()
  }
  if (started !== generation) return
  checking = false
  if (good) {
    if (!serverDown) return noticeWhenQuiet()
    serverDown = false
    changed()
    reconnected()
  } else if (serverDown) {
    scheduleRetry()
  } else {
    serverDown = true
    // The return from this will be told.
    forgetFailure()
    retries = 0
    changed()
    scheduleRetry()
  }
}

/** A request got no answer from the server. */
export function noteNoAnswer(): void {
  if (serverDown || !navigator.onLine) return
  clearTimeout(noticeTimer)
  failedAt = Date.now()
  check()
}

/** A request was answered, so a server thought to be down may be back. */
export function noteAnswer(): void {
  if (serverDown) check()
}

/** Which of the two a failure was, or null if it was neither: the server had its own say. */
export function connectionLoss(err: unknown): Exclude<Connection, 'online'> | null {
  if (!hasNoAnswer(err)) return null
  return navigator.onLine ? 'server-down' : 'offline'
}

function browserChanged(): void {
  generation++
  checking = false
  serverDown = false
  clearTimeout(timer)
  forgetFailure()
}

window.addEventListener('offline', () => {
  browserChanged()
  changed()
})

window.addEventListener('online', () => {
  browserChanged()
  changed()
  reconnected()
  // The browser only knows of the network, not of the server.
  check()
})

document.addEventListener('visibilitychange', () => {
  if (!serverDown) return
  if (document.visibilityState === 'hidden') clearTimeout(timer)
  else check()
})
