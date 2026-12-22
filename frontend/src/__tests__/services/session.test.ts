import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { http, HttpResponse, delay } from 'msw'
import { server } from '../../test/mocks/server'
import {
  apiFetch,
  isLogoutPending,
  onSessionEnded,
  renewSession,
  resendPendingLogout,
  setLogoutPending,
} from '../../services/session'
import { api } from '../../services/api'
import { adminApi } from '../../services/admin-api'
import { contentApi } from '../../services/content-api'
import { examApi } from '../../services/exam-api'
import { questionService } from '../../services/question-service'
import { syncQueue } from '../../services/sync-queue'
import { annotationSync } from '../../services/annotation-sync'

// A login that has expired until it is refreshed.
let expired: boolean
let refreshStatus: number
let signedInElsewhere: boolean
let calls: string[]
const ended = vi.fn()
let unsubscribe: () => void

const unauthorized = () => new HttpResponse(null, { status: 401 })
const count = (call: string) => calls.filter((c) => c === call).length

/** A protected endpoint: 401 while expired, otherwise `body`. */
function guard(method: 'get' | 'post' | 'put' | 'patch', path: string, body: Record<string, unknown> | unknown[] = {}) {
  server.use(http[method](path, () => {
    calls.push(path)
    return expired ? unauthorized() : HttpResponse.json(body)
  }))
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  expired = true
  refreshStatus = 200
  signedInElsewhere = false
  calls = []
  ended.mockClear()
  unsubscribe = onSessionEnded(ended)
  server.use(
    http.post('/api/auth/refresh', async () => {
      calls.push('refresh')
      await delay(10)
      if (refreshStatus === 200) expired = false
      return new HttpResponse(null, { status: refreshStatus })
    }),
    http.get('/api/auth/me', () => {
      calls.push('me')
      return HttpResponse.json(
        signedInElsewhere || !expired ? { authenticated: true } : { authenticated: false, renewable: true }
      )
    })
  )
})
afterEach(() => {
  unsubscribe()
  server.resetHandlers()
  vi.restoreAllMocks()
})

describe('apiFetch', () => {
  it('renews the login and repeats the request with the same method and body', async () => {
    const seen: string[] = []
    server.use(http.put('/api/thing', async ({ request }) => {
      seen.push(`${request.method} ${await request.text()}`)
      return expired ? unauthorized() : HttpResponse.json({ ok: true })
    }))

    const res = await apiFetch('/api/thing', { method: 'PUT', body: '{"a":1}' })

    expect(await res.json()).toEqual({ ok: true })
    expect(seen).toEqual(['PUT {"a":1}', 'PUT {"a":1}'])
    expect(count('refresh')).toBe(1)
  })

  it('shares one refresh between simultaneous 401s', async () => {
    guard('get', '/api/thing')

    const responses = await Promise.all(Array.from({ length: 6 }, () => apiFetch('/api/thing')))

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200])
    expect(count('refresh')).toBe(1)
    expect(count('/api/thing')).toBe(12)
  })

  it('does not loop on a second 401', async () => {
    server.use(http.get('/api/thing', () => {
      calls.push('/api/thing')
      return unauthorized()
    }))

    expect((await apiFetch('/api/thing')).status).toBe(401)
    expect(count('/api/thing')).toBe(2)
    expect(count('refresh')).toBe(1)
  })

  it.each([401, 403])('tells the listeners when the refresh answers %i', async (status) => {
    refreshStatus = status
    guard('get', '/api/thing')

    expect((await apiFetch('/api/thing')).status).toBe(401)
    expect(ended).toHaveBeenCalledTimes(1)
    expect(count('/api/thing')).toBe(1)
  })

  it('stops telling a listener that has unsubscribed', async () => {
    refreshStatus = 401
    guard('get', '/api/thing')
    unsubscribe()

    await apiFetch('/api/thing')

    expect(ended).not.toHaveBeenCalled()
  })

  it.each([
    ['a 500', () => new HttpResponse(null, { status: 500 })],
    ['a 503', () => HttpResponse.json({ error: 'offline' }, { status: 503 })],
    ['a network error', () => HttpResponse.error()],
  ])('keeps the session when the refresh gets %s', async (_name, response) => {
    server.use(http.post('/api/auth/refresh', response))
    guard('get', '/api/thing')

    const res = await apiFetch('/api/thing')

    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'offline', message: 'Could not reach the server. Please try again.' })
    expect(ended).not.toHaveBeenCalled()
  })

  it('gives the refresh a timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    guard('get', '/api/thing')

    await apiFetch('/api/thing')

    expect(timeout).toHaveBeenCalledWith(15_000)
  })

  it('treats the login as renewed if /me says it is still valid', async () => {
    refreshStatus = 401
    signedInElsewhere = true
    server.use(http.get('/api/thing', () => {
      calls.push('/api/thing')
      return count('/api/thing') === 1 ? unauthorized() : HttpResponse.json({ ok: true })
    }))

    expect((await apiFetch('/api/thing')).status).toBe(200)
    expect(ended).not.toHaveBeenCalled()
  })

  it('makes no refresh when a login is answered 401', async () => {
    server.use(http.post('/api/auth/login', unauthorized))

    await expect(api.login('a@b.com', 'wrong-password')).rejects.toMatchObject({ status: 401 })
    expect(count('refresh')).toBe(0)
  })

  it('does not deadlock when changing the password needs a renewal', async () => {
    guard('put', '/api/account/password', { message: 'ok' })

    await expect(api.changePassword('old', 'new-password')).resolves.toEqual({ message: 'ok' })
    expect(calls).toEqual(['/api/account/password', 'refresh', '/api/account/password'])
  })

  it.each(['/api/auth/login', '/api/auth/logout'])('holds a refresh until %s is done', async (path) => {
    server.use(http.post(path, async () => {
      await delay(30)
      calls.push('done')
      return HttpResponse.json({})
    }))
    guard('get', '/api/thing')

    await Promise.all([apiFetch(path, { method: 'POST' }), apiFetch('/api/thing')])

    expect(calls.indexOf('done')).toBeLessThan(calls.indexOf('refresh'))
  })

  it('holds a login until a refresh is done', async () => {
    let started!: () => void
    const refreshing = new Promise<void>((resolve) => { started = resolve })
    server.use(
      http.post('/api/auth/refresh', async () => {
        started()
        await delay(30)
        expired = false
        calls.push('refreshed')
        return new HttpResponse(null)
      }),
      http.post('/api/auth/login', () => {
        calls.push('login')
        return HttpResponse.json({})
      })
    )
    guard('get', '/api/thing')

    const request = apiFetch('/api/thing')
    await refreshing
    await Promise.all([api.login('a@b.com', 'password123'), request])

    expect(calls.indexOf('refreshed')).toBeLessThan(calls.indexOf('login'))
  })

  it.each([
    ['a 503', () => HttpResponse.json({ authenticated: false }, { status: 503 })],
    ['a network error', () => HttpResponse.error()],
    ['an unreadable answer', () => new HttpResponse('<html>')],
    ['an answer that does not say', () => HttpResponse.json({})],
  ])('keeps the session when the refresh is refused and /me gives %s', async (_name, response) => {
    refreshStatus = 401
    server.use(http.get('/api/auth/me', response))
    guard('get', '/api/thing')

    expect((await apiFetch('/api/thing')).status).toBe(503)
    expect(ended).not.toHaveBeenCalled()
  })

  it.each(['/api/auth/login', '/api/auth/logout', '/api/account/password'])(
    'gives up on a stalled %s and frees the turn',
    async (path) => {
      const realTimeout = AbortSignal.timeout.bind(AbortSignal)
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => realTimeout(ms === 20_000 ? 30 : ms))
      server.use(http.all(path, () => delay('infinite')))
      guard('get', '/api/thing')

      const [stalled, other] = await Promise.all([apiFetch(path, { method: 'POST' }), apiFetch('/api/thing')])

      expect(timeout).toHaveBeenCalledWith(20_000)
      expect(stalled.status).toBe(503)
      expect(await stalled.json()).toEqual({ error: 'offline', message: 'Could not reach the server. Please try again.' })
      expect(other.status).toBe(200)
    }
  )

  it('is not blocked by a request that failed', async () => {
    server.use(http.post('/api/auth/logout', () => HttpResponse.error()))
    guard('get', '/api/thing')

    await expect(apiFetch('/api/auth/logout', { method: 'POST' })).rejects.toThrow()
    expect((await apiFetch('/api/thing')).status).toBe(200)
  })
})

describe('each client renews an expired login', () => {
  it.each([
    ['api', 'get', '/api/stats', () => api.getStats()],
    ['content-api', 'get', '/api/content/search', () => contentApi.searchContent('x')],
    ['exam-api', 'get', '/api/exam/history', () => examApi.getExamHistory()],
    ['admin-api', 'get', '/api/admin/kpis', () => adminApi.getKpis()],
    ['question-service', 'post', '/api/questions/generate', () => questionService.generate({ topic: 'x' })],
  ] as const)('%s', async (_name, method, path, call) => {
    guard(method, path, { ok: true })

    await expect(call()).resolves.toEqual({ ok: true })
    expect(count('refresh')).toBe(1)
  })

  it('exam answer and finish', async () => {
    guard('post', '/api/exam/:id/answer', { correct: true })
    guard('post', '/api/exam/:id/finish', { status: 'COMPLETED' })

    await expect(examApi.submitAnswer('e1', 'q1', 'A', 5)).resolves.toEqual({ correct: true })
    expired = true
    await expect(examApi.finishExam('e1')).resolves.toEqual({ status: 'COMPLETED' })
    expect(count('refresh')).toBe(2)
    expect(ended).not.toHaveBeenCalled()
  })
})

describe('turns across tabs', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('takes the shared lock, passing results and rejections through', async () => {
    const names: string[] = []
    let last: Promise<unknown> = Promise.resolve()
    vi.stubGlobal('navigator', {
      locks: {
        request: (name: string, task: () => Promise<unknown>) => {
          names.push(name)
          const result = last.then(task)
          last = result.catch(() => {})
          return result
        },
      },
    })
    server.use(http.post('/api/auth/logout', () => HttpResponse.error()))
    guard('get', '/api/thing')

    await expect(apiFetch('/api/auth/logout', { method: 'POST' })).rejects.toThrow(TypeError)
    expect((await apiFetch('/api/thing')).status).toBe(200)
    expect(names).toEqual(['nclex-session', 'nclex-session'])
  })
})

describe('getMe', () => {
  // Records the backoff waits and skips them.
  const skipWaits = () => {
    const waits: number[] = []
    const real = globalThis.setTimeout
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
      if (ms !== 1000 && ms !== 2000) return real(run, ms)
      waits.push(ms)
      queueMicrotask(run)
      return 0
    }) as never)
    return waits
  }

  it('tries an unreachable renewal three times before reporting signed out', async () => {
    const waits = skipWaits()
    server.use(http.post('/api/auth/refresh', () => {
      calls.push('refresh')
      return new HttpResponse(null, { status: 500 })
    }))

    await expect(api.getMe()).resolves.toMatchObject({ authenticated: false })
    expect(count('refresh')).toBe(3)
    expect(waits).toEqual([1000, 2000])
    expect(ended).not.toHaveBeenCalled()
  })

  it('signs in when a later attempt gets through', async () => {
    skipWaits()
    server.use(http.post('/api/auth/refresh', () => {
      calls.push('refresh')
      if (count('refresh') < 2) return HttpResponse.error()
      expired = false
      return new HttpResponse(null)
    }))

    await expect(api.getMe()).resolves.toEqual({ authenticated: true })
    expect(count('refresh')).toBe(2)
  })

  it('does not retry a finished login', async () => {
    refreshStatus = 401

    await api.getMe()

    expect(count('refresh')).toBe(1)
  })

  it('renews a renewable login at app start', async () => {
    await expect(api.getMe()).resolves.toEqual({ authenticated: true })
    expect(calls).toEqual(['me', 'refresh', 'me'])
  })

  it('reports signed out, without the session-ended notice, when the login is over', async () => {
    refreshStatus = 401

    await expect(api.getMe()).resolves.toMatchObject({ authenticated: false })
    expect(ended).not.toHaveBeenCalled()
  })

  it('does not refresh when there is nothing to renew', async () => {
    server.use(http.get('/api/auth/me', () => HttpResponse.json({ authenticated: false, renewable: false })))

    await expect(api.getMe()).resolves.toMatchObject({ authenticated: false })
    expect(count('refresh')).toBe(0)
  })
})

describe('a logout that did not reach the server', () => {
  const offline = () => server.use(http.post('/api/auth/logout', () => HttpResponse.error()))
  const online = () => server.use(http.post('/api/auth/logout', () => {
    calls.push('logout')
    return HttpResponse.json({})
  }))

  beforeEach(async () => {
    expired = false
    offline()
    await expect(api.logout()).rejects.toThrow()
  })

  it('is sent before asking who is signed in', async () => {
    online()

    await api.getMe()
    await api.getMe()

    expect(calls).toEqual(['logout', 'me', 'me'])
  })

  it('keeps the student signed out while it cannot be sent', async () => {
    await expect(api.getMe()).resolves.toEqual({ authenticated: false })
    expect(count('me')).toBe(0)
  })

  it.each([
    ['login', () => api.login('a@b.com', 'password123')],
    ['register', () => api.register('a@b.com', 'password123')],
  ])('is forgotten after a %s', async (_name, signIn) => {
    online()

    await signIn()
    await api.getMe()

    expect(count('logout')).toBe(0)
  })

  it('makes another request end the session rather than renew it', async () => {
    expired = true
    guard('get', '/api/thing')

    expect((await apiFetch('/api/thing')).status).toBe(401)
    await expect(renewSession()).resolves.toBe('over')
    expect(count('refresh')).toBe(0)
    expect(count('me')).toBe(0)
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('is resent, then forgotten', async () => {
    online()

    await resendPendingLogout()
    await resendPendingLogout()

    expect(count('logout')).toBe(1)
    expect(isLogoutPending()).toBe(false)
  })

  it.each([
    ['a network error', () => HttpResponse.error()],
    ['a 500', () => new HttpResponse(null, { status: 500 })],
  ])('stays pending when the resend gets %s', async (_name, response) => {
    server.use(http.post('/api/auth/logout', response))

    await expect(resendPendingLogout()).resolves.toBeUndefined()
    expect(isLogoutPending()).toBe(true)
  })

  it('is not resent after a sign-in that was ahead of it in the queue', async () => {
    online()
    server.use(http.post('/api/auth/login', async () => {
      await delay(20)
      return HttpResponse.json({})
    }))

    await Promise.all([api.login('a@b.com', 'password123'), resendPendingLogout()])

    expect(count('logout')).toBe(0)
  })

  it('is settled before a sign-in that was queued behind the resend', async () => {
    server.use(
      http.post('/api/auth/logout', async () => {
        await delay(20)
        calls.push('logout')
        return HttpResponse.json({})
      }),
      http.post('/api/auth/login', () => {
        calls.push('login')
        return HttpResponse.json({})
      })
    )

    await Promise.all([resendPendingLogout(), api.login('a@b.com', 'password123')])

    expect(calls).toEqual(['logout', 'login'])
  })

  it('stays pending after a sign-in that failed', async () => {
    server.use(http.post('/api/auth/login', () => new HttpResponse(null, { status: 401 })))

    await expect(api.login('a@b.com', 'wrong-password')).rejects.toThrow()
    expect(isLogoutPending()).toBe(true)
    setLogoutPending(false)
  })

  it('does not break logout or login when storage fails', async () => {
    online()
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new Error('denied') })
    }

    await expect(api.logout()).resolves.toEqual({})
    await expect(api.login('a@b.com', 'password123')).resolves.toBeDefined()
    await expect(api.getMe()).resolves.toEqual({ authenticated: true })
  })
})

describe('queued changes across an expired login', () => {
  const bookmark = { clientId: 'b1', contentKey: 'book', page: 1 }
  const highlight = { id: 'h1', contentKey: 'book' }
  const retries = (key: string) => JSON.parse(localStorage.getItem(key) ?? '[]').map((e: { retries: number }) => e.retries)

  beforeEach(() => {
    syncQueue.enqueue('stats_update', { streak: 1 })
    annotationSync.enqueueBookmark('upsert', bookmark)
    annotationSync.enqueueHighlight('upsert', highlight)
    guard('put', '/api/stats')
    guard('post', '/api/annotations/bookmarks/sync', { bookmarks: [] })
    guard('post', '/api/annotations/highlights/sync', { highlights: [] })
  })

  it('are sent after renewing', async () => {
    await expect(syncQueue.flush()).resolves.toEqual({ success: 1, failed: 0 })
    expired = true
    await annotationSync.pushChanges()

    expect(syncQueue.getQueue()).toEqual([])
    expect(retries('nclex:bookmark_queue')).toEqual([])
    expect(retries('nclex:highlight_queue')).toEqual([])
  })

  it.each([
    ['the renewal cannot be reached', 500],
    ['the login is over', 401],
  ])('stay queued without using up retries when %s', async (_name, status) => {
    refreshStatus = status
    // api.ts waits and retries a 503.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => {
      queueMicrotask(run)
      return 0
    }) as never)

    await syncQueue.flush()
    await annotationSync.pushChanges()

    expect(syncQueue.getQueue()).toMatchObject([{ retries: 0 }])
    expect(retries('nclex:bookmark_queue')).toEqual([0])
    expect(retries('nclex:highlight_queue')).toEqual([0])
  })

  it('keep their retries while offline', async () => {
    server.use(
      http.post('/api/annotations/bookmarks/sync', () => HttpResponse.error()),
      http.post('/api/annotations/highlights/sync', () => HttpResponse.json({ error: 'offline' }, { status: 503 }))
    )
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => {
      queueMicrotask(run)
      return 0
    }) as never)

    await annotationSync.pushChanges()

    expect(retries('nclex:bookmark_queue')).toEqual([0])
    expect(retries('nclex:highlight_queue')).toEqual([0])
  })
})
