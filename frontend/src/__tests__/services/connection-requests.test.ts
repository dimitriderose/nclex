import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { noteAnswer, noteNoAnswer } from '../../services/connection'
import { apiFetch, renewSession, resendPendingLogout, setLogoutPending } from '../../services/session'
import { api } from '../../services/api'
import { examApi } from '../../services/exam-api'
import { questionService } from '../../services/question-service'
import { SERVER_UNREACHABLE } from '../../services/unreachable'

vi.mock('../../services/connection', () => ({ noteNoAnswer: vi.fn(), noteAnswer: vi.fn() }))

const fetchMock = vi.fn()
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status })
const page = (status: number) => async () => new Response('<html>', { status })

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('what requests say about the connection', () => {
  it.each([
    ['a 502', page(502), 1],
    ['a 504', page(504), 1],
    ["the service worker's stand-in", json(503, { error: 'offline' }), 1],
    ['a 503 with a message of its own', json(503, { message: 'Busy' }), 0],
    ['a 503 page', page(503), 1],
    ['an empty 503', async () => new Response(null, { status: 503 }), 1],
    ['a 503 without a message', json(503, {}), 1],
    ['a sign-in page', async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }), 1],
    ['a 500', page(500), 0],
  ])('notes no answer for %s: %#', async (_name, answer, times) => {
    fetchMock.mockImplementation(answer)
    await apiFetch('/api/stats')
    expect(noteNoAnswer).toHaveBeenCalledTimes(times)
    expect(noteAnswer).not.toHaveBeenCalled()
  })

  it('takes an empty 503 from the speech endpoint as its own', async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 503 }))
    await apiFetch('/api/voice/speak', { method: 'POST' })
    expect(noteNoAnswer).not.toHaveBeenCalled()
  })

  it.each([
    ['a sign-in page', 200, 'text/html', '<html>'],
    ['a 503', 503, 'application/json', '{"message":"Busy"}'],
  ])('leaves the body of %s for the caller', async (_name, status, type, body) => {
    fetchMock.mockResolvedValue(new Response(body, { status, headers: { 'Content-Type': type } }))
    expect(await (await apiFetch('/api/stats')).text()).toBe(body)
  })

  it('notes a network error, and not an abort', async () => {
    fetchMock.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
    await expect(apiFetch('/api/stats')).rejects.toThrow()
    expect(noteNoAnswer).not.toHaveBeenCalled()

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(apiFetch('/api/stats')).rejects.toThrow()
    expect(noteNoAnswer).toHaveBeenCalledOnce()
  })

  it('notes an answer', async () => {
    fetchMock.mockImplementation(json(200, {}))
    await apiFetch('/api/stats')
    expect(noteAnswer).toHaveBeenCalledOnce()
  })

  it('notes a renewal that could not reach the server', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await renewSession()).toBe('unreachable')
    expect(noteNoAnswer).toHaveBeenCalled()
  })

  it('notes a logout that did not arrive', async () => {
    setLogoutPending(true)
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await resendPendingLogout()
    expect(noteNoAnswer).toHaveBeenCalled()
  })

  const calls = [
    ['api', () => api.getStudyPlan()],
    ['exam-api', () => examApi.getCurrentExam()],
    ['question-service', () => questionService.getSubtopics('x')],
  ] as const

  describe.each(calls)('%s', (_name, call) => {
    it.each([502, 503, 504])('words an unreadable %i as the server being unreachable', async (status) => {
      // api.ts retries a 5xx, with waits.
      vi.useFakeTimers()
      fetchMock.mockImplementation(page(status))
      const failed = expect(call()).rejects.toMatchObject({ message: SERVER_UNREACHABLE, status })
      await vi.runAllTimersAsync()
      await failed
      vi.useRealTimers()
    })

    it("keeps the server's own message, and marks it as such", async () => {
      fetchMock.mockImplementation(json(400, { message: 'No such thing' }))
      await expect(call()).rejects.toMatchObject({ message: 'No such thing', fromServer: true })
    })
  })
})
