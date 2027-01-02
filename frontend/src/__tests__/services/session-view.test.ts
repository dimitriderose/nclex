import { describe, it, expect, vi, afterEach } from 'vitest'
import { apiFetch, onSetupRequired, startViewing, stopViewing } from '../../services/session'

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

afterEach(() => {
  stopViewing()
  vi.unstubAllGlobals()
})

describe('apiFetch while viewing a student', () => {
  it('adds the header to reads outside the admin’s own paths, keeping other headers', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => answer(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    startViewing('t', vi.fn())
    await apiFetch('/api/progress?timeZone=UTC', { headers: { 'Content-Type': 'application/json' } })
    await apiFetch('/api/study-plan')
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ 'Content-Type': 'application/json', 'X-View-As': 't' })
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ 'X-View-As': 't' })

    for (const url of ['/api/admin/users', '/api/auth/me', '/api/account/passkeys']) {
      await apiFetch(url, { method: 'GET' })
      expect(fetchMock.mock.calls[fetchMock.mock.calls.length - 1][1]).toEqual({ method: 'GET' })
    }
  })

  it('refuses writes without sending them, and sends the admin’s own', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => answer(200, {}))
    vi.stubGlobal('fetch', fetchMock)
    startViewing('t', vi.fn())
    for (const method of ['post', 'PUT', 'PATCH', 'DELETE']) {
      const response = await apiFetch('/api/flags', { method })
      expect(response.status).toBe(403)
      expect((await response.json()).error).toBe('ViewAsReadOnly')
    }
    expect(fetchMock).not.toHaveBeenCalled()
    await apiFetch('/api/admin/users/u1/view-as', { method: 'POST' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    stopViewing()
    await apiFetch('/api/flags', { method: 'POST' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports an expired view, not other refusals', async () => {
    const expired = vi.fn()
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(answer(403, { error: 'ViewAsReadOnly' }))
      .mockResolvedValueOnce(new Response('<html>', { status: 403 }))
      .mockResolvedValueOnce(answer(403, { error: 'ViewAsExpired' }))
    vi.stubGlobal('fetch', fetchMock)
    startViewing('t', expired)
    await apiFetch('/api/stats')
    await apiFetch('/api/stats')
    expect(expired).not.toHaveBeenCalled()
    const response = await apiFetch('/api/stats')
    expect(expired).toHaveBeenCalledTimes(1)
    // The caller can still read it.
    expect((await response.json()).error).toBe('ViewAsExpired')
  })

  it('tells listeners when a new password is required, until they leave', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => answer(403, { error: 'PasswordChangeRequired' })))
    const listener = vi.fn()
    const leave = onSetupRequired(listener)
    await apiFetch('/api/stats')
    leave()
    await apiFetch('/api/stats')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('a refusal for want of two-factor sign-in', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('tells the listener what is missing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ error: 'TwoFactorSetupRequired' }), { status: 403 })))
    const listener = vi.fn()
    const leave = onSetupRequired(listener)
    await apiFetch('/api/stats')
    leave()
    await apiFetch('/api/stats')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({ twoFactorSetupRequired: true })
  })
})
