import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { endSession } from '../../services/session'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { api, ApiError } from '../../services/api'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('api service', () => {
  // ── Auth ──────────────────────────────────────────────────────

  describe('register', () => {
    it('calls POST /api/auth/register and returns response', async () => {
      const result = await api.register('test@example.com', 'password123')
      expect(result).toEqual({ message: 'Registration successful', email: 'test@example.com' })
    })

    it('says that the student is 18 or older', async () => {
      let sent: unknown
      server.use(http.post('/api/auth/register', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ message: 'ok' })
      }))
      await api.register('test@example.com', 'password123')
      expect(sent).toEqual({ email: 'test@example.com', password: 'password123', ageConfirmed: true })
    })
  })

  describe('login', () => {
    it('calls POST /api/auth/login and returns response', async () => {
      const result = await api.login('test@example.com', 'password123')
      expect(result).toEqual({ message: 'Login successful', email: 'test@example.com' })
    })
  })

  describe('logout', () => {
    it('calls POST /api/auth/logout and returns response', async () => {
      const result = await api.logout()
      expect(result).toEqual({ message: 'Logged out successfully' })
    })
  })

  describe('getMe', () => {
    it('calls GET /api/auth/me and returns user data', async () => {
      const result = await api.getMe()
      expect(result).toEqual({ authenticated: true, userId: '123', email: 'test@example.com', role: 'USER' })
    })
  })

  // ── 401 ───────────────────────────────────────────────────────

  describe('401 handling', () => {
    it('throws ApiError 401 without leaving the page when the login is over', async () => {
      server.use(
        http.get('/api/stats', () => new HttpResponse(null, { status: 401 })),
        http.post('/api/auth/refresh', () => new HttpResponse(null, { status: 401 })),
        http.get('/api/auth/me', () => HttpResponse.json({ authenticated: false, renewable: false }))
      )
      const href = window.location.href

      await expect(api.getStats()).rejects.toMatchObject({ status: 401, message: 'Authentication required' })
      expect(window.location.href).toBe(href)
    })
  })

  // ── Retries ───────────────────────────────────────────────────

  describe('retries after the login has changed', () => {
    const changes: [string, () => unknown][] = [
      ['a sign-in', () => api.login('other@example.com', 'password123')],
      ['the end of the session', async () => endSession()],
    ]

    it.each(changes)('stops after a 5xx that follows %s', async (_name, change) => {
      let calls = 0
      server.use(
        http.get('/api/stats', async () => {
          calls++
          await change()
          return HttpResponse.json({ message: 'Busy' }, { status: 502 })
        })
      )

      await expect(api.getStats()).rejects.toMatchObject({ status: 502, message: 'Busy' })
      expect(calls).toBe(1)
    })

    it.each(changes)('stops after a network error that follows %s', async (_name, change) => {
      let calls = 0
      server.use(
        http.get('/api/stats', async () => {
          calls++
          await change()
          return HttpResponse.error()
        })
      )

      await expect(api.getStats()).rejects.toBeInstanceOf(TypeError)
      expect(calls).toBe(1)
    })
  })

  // ── Non-OK response throws ApiError ───────────────────────────

  describe('error handling', () => {
    it('throws ApiError with message and requestId from response body', async () => {
      server.use(
        http.get('/api/stats', () =>
          HttpResponse.json(
            { message: 'Forbidden access', requestId: 'req-abc-123' },
            { status: 403 }
          )
        )
      )

      try {
        await api.getStats()
        expect.unreachable('should have thrown')
      } catch (err: unknown) {
        const error = err as Error & { status: number; requestId?: string }
        expect(error.message).toBe('Forbidden access')
        expect(error.status).toBe(403)
        expect(error.requestId).toBe('req-abc-123')
      }
    })

    it('uses fallback message when JSON parsing fails', async () => {
      server.use(
        http.get('/api/stats', () =>
          new HttpResponse('not json', { status: 500, headers: { 'Content-Type': 'text/plain' } })
        )
      )

      try {
        await api.getStats()
        expect.unreachable('should have thrown')
      } catch (err: unknown) {
        const error = err as Error & { status: number }
        expect(error.message).toBe('Request failed')
        expect(error.status).toBe(500)
      }
    })

    it('uses fallback when body has no message field', async () => {
      server.use(
        http.get('/api/stats', () =>
          HttpResponse.json({ other: 'field' }, { status: 400 })
        )
      )

      try {
        await api.getStats()
        expect.unreachable('should have thrown')
      } catch (err: unknown) {
        const error = err as Error
        expect(error.message).toBe('Request failed')
      }
    })
  })

  // ── Stats ─────────────────────────────────────────────────────

  describe('getStats', () => {
    it('calls GET /api/stats and returns stats', async () => {
      const result = await api.getStats()
      expect(result).toHaveProperty('streak', 5)
      expect(result).toHaveProperty('readinessScore', 75.0)
    })
  })

  describe('study plan', () => {
    it('asks for the plan in the browser time zone', async () => {
      let timeZone: string | null = null
      server.use(http.get('/api/study-plan', ({ request }) => {
        timeZone = new URL(request.url).searchParams.get('timeZone')
        return HttpResponse.json({ items: [] })
      }))

      expect(await api.getStudyPlan()).toEqual({ items: [] })
      expect(timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    })

    it('saves the preferences and returns the new plan', async () => {
      let body: unknown
      server.use(http.put('/api/study-plan/preferences', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ dailyStudyMinutes: 60 })
      }))

      const preferences = { examDate: '2027-01-31', dailyStudyMinutes: 60 }
      expect(await api.updateStudyPreferences(preferences)).toEqual({ dailyStudyMinutes: 60 })
      expect(body).toEqual(preferences)
    })
  })

  describe('progress', () => {
    it('asks for progress in the browser time zone', async () => {
      let timeZone: string | null = null
      server.use(http.get('/api/progress', ({ request }) => {
        timeZone = new URL(request.url).searchParams.get('timeZone')
        return HttpResponse.json({ readiness: null })
      }))

      expect(await api.getProgress()).toEqual({ readiness: null })
      expect(timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    })

    it('posts a case result and accepts an empty reply', async () => {
      let body: unknown
      server.use(http.post('/api/ngn/results', async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      }))

      const result = {
        caseId: 'c1', questionId: 'q1', topic: 'Sepsis', ncjmmStep: 'take_action',
        score: 1, maxScore: 2, answeredAt: '2026-12-22T15:00:00.000Z',
      }
      await api.saveCaseResult(result)
      expect(body).toEqual(result)
    })
  })

  describe('updateStats', () => {
    it('calls PUT /api/stats with data', async () => {
      const result = await api.updateStats({ streak: 10 })
      expect(result).toHaveProperty('streak')
    })
  })

  describe('updateStreak', () => {
    it('calls PATCH /api/stats/streak', async () => {
      const result = await api.updateStreak(6)
      expect(result).toHaveProperty('streak', 6)
    })
  })

  describe('appendHistory', () => {
    it('calls PATCH /api/stats/history', async () => {
      const result = await api.appendHistory({ topic: 'test', correct: true })
      expect(result).toHaveProperty('history')
    })
  })

  // ── Flags ─────────────────────────────────────────────────────

  describe('getFlags', () => {
    it('returns the content of the page as an array', async () => {
      const result = await api.getFlags()
      expect(result).toEqual([])
    })

    it('fetches size=100 pages until the last one, keeping the filters', async () => {
      const queries: string[] = []
      server.use(http.get('/api/flags', ({ request }) => {
        const params = new URL(request.url).searchParams
        queries.push(params.toString())
        const page = Number(params.get('page'))
        return HttpResponse.json({ content: [{ id: `f${page}` }], totalPages: 3, last: page === 2 })
      }))

      const result = await api.getFlags({ category: 'REVIEW', topic: 'pharma' })

      expect(result.map((f) => f.id)).toEqual(['f0', 'f1', 'f2'])
      expect(queries).toEqual([0, 1, 2].map((p) => `category=REVIEW&topic=pharma&size=100&page=${p}`))
    })
  })

  describe('createFlashcard', () => {
    const request = { topic: 'pharma', rationale: 'Because.', stem: 'Why?', source: 'Book' }

    it.each([[201, true], [200, false]])('reports status %i as created=%s', async (status, created) => {
      let body: unknown
      let timeZone: string | null = null
      server.use(http.post('/api/flashcards', async ({ request: req }) => {
        body = await req.json()
        timeZone = new URL(req.url).searchParams.get('timeZone')
        return HttpResponse.json({ id: 'c1' }, { status })
      }))

      expect(await api.createFlashcard(request)).toEqual({ card: { id: 'c1' }, created })
      expect(body).toEqual(request)
      expect(timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
    })

    it('does not retry a server error', async () => {
      let calls = 0
      server.use(http.post('/api/flashcards', () => {
        calls++
        return HttpResponse.json({ message: 'Claude failed' }, { status: 502 })
      }))

      await expect(api.createFlashcard(request)).rejects.toThrow('Claude failed')
      expect(calls).toBe(1)
    })
  })

  describe('question flags', () => {
    it('reads, sets and removes the flag on a question', async () => {
      const calls: string[] = []
      let body: unknown
      server.use(
        http.get('/api/flags/questions/q1', () => HttpResponse.json({ category: 'GUESSED' })),
        http.put('/api/flags/questions/q1', async ({ request }) => {
          body = await request.json()
          calls.push(`PUT ${new URL(request.url).searchParams.get('timeZone')}`)
          return HttpResponse.json({ id: 'f1' })
        }),
        http.delete('/api/flags/questions/q1', () => {
          calls.push('DELETE')
          return HttpResponse.json({})
        }),
      )

      expect(await api.getQuestionFlag('q1')).toEqual({ category: 'GUESSED' })
      expect(await api.setQuestionFlag('q1', 'CONFUSED')).toEqual({ id: 'f1' })
      await api.clearQuestionFlag('q1')

      expect(body).toEqual({ category: 'CONFUSED' })
      expect(calls).toEqual([`PUT ${Intl.DateTimeFormat().resolvedOptions().timeZone}`, 'DELETE'])
    })
  })

  describe('createFlag', () => {
    it('calls POST /api/flags', async () => {
      const result = await api.createFlag({ topic: 'test', question: {}, category: 'REVIEW' })
      expect(result).toHaveProperty('id', '1')
    })
  })

  describe('updateFlag', () => {
    it('calls PUT /api/flags/:id', async () => {
      const result = await api.updateFlag('1', { category: 'HARD' })
      expect(result).toHaveProperty('category', 'HARD')
    })
  })

  describe('deleteFlag', () => {
    it('calls DELETE /api/flags/:id', async () => {
      await expect(api.deleteFlag('1')).resolves.toBeUndefined()
    })
  })

  // ── Claude chat ───────────────────────────────────────────────

  describe('chatWithClaude', () => {
    it('calls POST /api/claude/chat', async () => {
      const result = await api.chatWithClaude([{ role: 'user', content: 'hello' }])
      expect(result).toHaveProperty('content')
    })
  })

  // ── Reading positions ─────────────────────────────────────────

  describe('getReadingPositions', () => {
    it('returns array', async () => {
      const result = await api.getReadingPositions()
      expect(Array.isArray(result)).toBe(true)
    })
  })

  describe('getReadingPosition', () => {
    it('returns position or null', async () => {
      const result = await api.getReadingPosition('test-key')
      // Handler returns null
      expect(result).toBeNull()
    })

    const answers = (response: () => Response) => server.use(http.get('/api/reading-positions/:key', response))

    it('reads an empty answer as no saved place', async () => {
      answers(() => new HttpResponse(null, { status: 200 }))
      await expect(api.getReadingPosition('test-key')).resolves.toBeNull()
    })

    it('returns a saved place', async () => {
      answers(() => HttpResponse.json({ contentKey: 'test-key', position: { page: 7 } }))
      await expect(api.getReadingPosition('test-key')).resolves.toMatchObject({ position: { page: 7 } })
    })

    it('fails on an answer that is not JSON', async () => {
      answers(() => HttpResponse.html('<html>Sign in to the Wi-Fi</html>'))
      await expect(api.getReadingPosition('test-key')).rejects.toThrow(SyntaxError)
    })
  })

  describe('setReadingPosition', () => {
    it('calls PUT /api/reading-positions', async () => {
      const result = await api.setReadingPosition('test-key', { page: 5 })
      expect(result).toHaveProperty('contentKey')
    })
  })

  // ── Annotation sync ──────────────────────────────────────────────

  describe('syncBookmarks', () => {
    it('calls POST /api/annotations/bookmarks/sync', async () => {
      const result = await api.syncBookmarks([{ clientId: 'b1', contentKey: 'book1', page: 1, label: '', action: 'upsert' }])
      expect(result).toHaveProperty('bookmarks')
      expect(result).toHaveProperty('serverTime')
    })
  })

  describe('syncHighlights', () => {
    it('calls POST /api/annotations/highlights/sync', async () => {
      const result = await api.syncHighlights([{
        clientId: 'h1', contentKey: 'book1', color: 'yellow',
        text: 'test', note: '', startXpath: '', startOffset: 0,
        endXpath: '', endOffset: 4, action: 'upsert',
      }])
      expect(result).toHaveProperty('highlights')
      expect(result).toHaveProperty('serverTime')
    })
  })

  it.each([
    ['bookmarks', () => api.syncBookmarks([], undefined, 1)],
    ['highlights', () => api.syncHighlights([], undefined, 1)],
  ])('tries a %s sync once when asked to', async (type, sync) => {
    let calls = 0
    server.use(
      http.post(`/api/annotations/${type}/sync`, () => {
        calls++
        return HttpResponse.json({}, { status: 500 })
      })
    )

    await expect(sync()).rejects.toMatchObject({ status: 500 })
    expect(calls).toBe(1)
  })

  describe.each([
    ['bookmarks', (signal: AbortSignal) => api.syncBookmarks([], signal)],
    ['highlights', (signal: AbortSignal) => api.syncHighlights([], signal)],
  ])('a %s sync that is aborted', (type, sync) => {
    it('is not retried', async () => {
      const controller = new AbortController()
      let calls = 0
      server.use(
        http.post(`/api/annotations/${type}/sync`, () => {
          calls++
          controller.abort()
          return new Promise<never>(() => {})
        })
      )

      await expect(sync(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(calls).toBe(1)
    })
  })

  describe('getAnnotationChanges', () => {
    it('is not retried once aborted', async () => {
      const controller = new AbortController()
      let calls = 0
      server.use(
        http.get('/api/annotations/changes', () => {
          calls++
          controller.abort()
          return new Promise<never>(() => {})
        })
      )

      await expect(api.getAnnotationChanges('2025-01-01T00:00:00Z', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(calls).toBe(1)
    })

    it('calls GET /api/annotations/changes with since param', async () => {
      const result = await api.getAnnotationChanges('2025-01-01T00:00:00Z')
      expect(result).toHaveProperty('bookmarks')
      expect(result).toHaveProperty('highlights')
      expect(result).toHaveProperty('serverTime')
    })
  })

  // ── Question reports ──────────────────────────────────────────

  describe('submitReport', () => {
    it('calls POST /api/reports with the report', async () => {
      const data = { questionTopic: 'pharm', questionData: { stem: 'Q1' }, reportReason: 'Other', userNotes: 'see line 5' }
      let body: unknown
      server.use(
        http.post('/api/reports', async ({ request }) => {
          body = await request.json()
          return HttpResponse.json({ id: 'r1' })
        })
      )

      await expect(api.submitReport(data)).resolves.toEqual({ id: 'r1' })
      expect(body).toEqual(data)
    })

    it('rejects with the server message without redirecting on 403', async () => {
      server.use(
        http.post('/api/reports', () => HttpResponse.json({ message: 'Forbidden' }, { status: 403 }))
      )

      await expect(
        api.submitReport({ questionTopic: 'pharm', questionData: { stem: 'Q1' }, reportReason: 'Other' })
      ).rejects.toThrow('Forbidden')
    })
  })
})

describe('account endpoints', () => {
  it.each([
    ['post', '/api/auth/forgot-password', () => api.forgotPassword('a@b.com'), { email: 'a@b.com' }],
    ['post', '/api/auth/reset-password', () => api.resetPassword('t', 'new-password'), { token: 't', newPassword: 'new-password' }],
    ['put', '/api/account/password', () => api.changePassword('old', 'new-password'), { currentPassword: 'old', newPassword: 'new-password' }],
    ['post', '/api/account/delete', () => api.deleteAccount('a@b.com'), { confirmEmail: 'a@b.com' }],
    ['put', '/api/account/email', () => api.changeEmail('old', 'new@b.com'), { currentPassword: 'old', newEmail: 'new@b.com' }],
    ['put', '/api/account/profile', () => api.updateProfile('Sam'), { displayName: 'Sam' }],
    ['put', '/api/account/question-mode', () => api.updateQuestionMode('NGN'), { questionMode: 'NGN' }],
    ['post', '/api/account/cancel-deletion', () => api.cancelDeletion({ token: 't' }), { token: 't' }],
  ] as const)('%s %s', async (method, path, call, body) => {
    let sent: unknown
    server.use(
      http[method](path, async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ message: 'ok' })
      })
    )

    await expect(call()).resolves.toEqual({ message: 'ok' })
    expect(sent).toEqual(body)
  })

  it('puts the error name from the body on ApiError.code', async () => {
    server.use(
      http.post('/api/auth/login', () =>
        HttpResponse.json({ error: 'AccountPendingDeletionException', message: 'Scheduled' }, { status: 403 })
      )
    )

    const error = await api.login('a@b.com', 'password123').catch((err: unknown) => err)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 403, code: 'AccountPendingDeletionException', message: 'Scheduled' })
  })
})

// A repeat would report a failure for a request that had already worked.
describe('requests that are sent only once', () => {
  const calls = [
    ['post', '/api/auth/reset-password', () => api.resetPassword('t', 'new-password')],
    ['put', '/api/account/password', () => api.changePassword('old', 'new-password')],
    ['put', '/api/account/email', () => api.changeEmail('old', 'new@b.com')],
    ['post', '/api/account/delete', () => api.deleteAccount('a@b.com')],
    ['post', '/api/account/cancel-deletion', () => api.cancelDeletion({ token: 't' })],
  ] as const

  it.each(calls)('does not retry %s %s after a 5xx', async (method, path, call) => {
    let attempts = 0
    server.use(
      http[method](path, () => {
        attempts++
        return HttpResponse.json({ message: 'Server error' }, { status: 502 })
      })
    )

    await expect(call()).rejects.toMatchObject({ status: 502 })
    expect(attempts).toBe(1)
  })

  it.each(calls)('does not retry %s %s after a network error', async (method, path, call) => {
    let attempts = 0
    server.use(
      http[method](path, () => {
        attempts++
        return HttpResponse.error()
      })
    )

    await expect(call()).rejects.toThrow(TypeError)
    expect(attempts).toBe(1)
  })
})

describe('admin passkey requests', () => {
  it('list and revoke by user', async () => {
    const fetchMock = vi.fn(async () => new Response('[]', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { adminApi } = await import('../../services/admin-api')

    await adminApi.listPasskeys('u1')
    await adminApi.revokePasskeys('u1')

    expect(fetchMock.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      '/api/admin/users/u1/passkeys',
      '/api/admin/users/u1/passkeys',
    ])
    expect(fetchMock).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ method: 'DELETE' }))
    vi.unstubAllGlobals()
  })
})

describe('a 401 from passkey sign-in', () => {
  it.each([
    [{ error: 'UnknownPasskeyException', message: 'Gone.' }, { message: 'Gone.', code: 'UnknownPasskeyException' }],
    [{ error: 'UnauthorizedException', message: 'Bad.' }, { message: 'Authentication required', code: undefined }],
  ])('passes on only the server message the app acts on (%#)', async (body, expected) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 401 })))

    await expect(api.passkeyLogin('c1', {} as never)).rejects.toMatchObject({ status: 401, ...expected })
    vi.unstubAllGlobals()
  })
})
