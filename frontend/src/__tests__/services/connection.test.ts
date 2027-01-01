import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const up = () => new Response(JSON.stringify({ status: 'UP' }))
const down = () => Promise.reject(new TypeError('Failed to fetch'))
const fetchMock = vi.fn()
let onLine: boolean
let visibility: DocumentVisibilityState
let connection: typeof import('../../services/connection')

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const browser = (online: boolean) => {
  onLine = online
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}
const show = (state: DocumentVisibilityState) => {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}
async function goDown() {
  fetchMock.mockImplementation(down)
  connection.noteNoAnswer()
  await wait(2_000)
  expect(connection.getConnection()).toBe('server-down')
  fetchMock.mockClear()
}

// A fresh module each time, as it keeps its state, and without the listeners of the last one.
const added: [EventTarget, string, EventListener][] = []
beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  onLine = true
  visibility = 'visible'
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine)
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  fetchMock.mockReset().mockImplementation(async () => up())
  vi.stubGlobal('fetch', fetchMock)
  const spies = [window, document].map((target) => {
    const add = target.addEventListener.bind(target)
    return vi.spyOn(target, 'addEventListener').mockImplementation(((type: string, listener: EventListener) => {
      added.push([target, type, listener])
      add(type, listener)
    }) as typeof target.addEventListener)
  })
  connection = await import('../../services/connection')
  spies.forEach((spy) => spy.mockRestore())
})
afterEach(() => {
  added.splice(0).forEach(([target, type, listener]) => target.removeEventListener(type, listener))
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('connection', () => {
  it('stays online, and then has no timers, when the check finds the server', async () => {
    connection.noteNoAnswer()
    connection.noteNoAnswer()
    await wait(0)

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.objectContaining({ cache: 'no-store' }))
    expect(connection.getConnection()).toBe('online')
    await wait(3_000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('tells the listeners of an outage too short to be seen, once no more has failed for a moment', async () => {
    const order: string[] = []
    connection.onReconnect(() => order.push('reload'))
    connection.onReconnect(() => order.push('send'), { sends: true })
    // A request and its retries, as api.ts spaces them.
    connection.noteNoAnswer()
    await wait(1_000)
    connection.noteNoAnswer()
    await wait(2_000)
    connection.noteNoAnswer()
    await wait(2_999)
    expect(order).toEqual([])

    await wait(1)
    expect(order).toEqual(['send', 'reload'])
    await wait(60_000)
    expect(order).toHaveLength(2)
  })

  it('tells them after a check whose first try failed', async () => {
    const back = vi.fn()
    connection.onReconnect(back)
    fetchMock.mockImplementationOnce(down)
    connection.noteNoAnswer()
    await wait(3_000)
    expect(back).toHaveBeenCalledOnce()
  })

  it('does not tell them again within 30 s of failing again', async () => {
    const back = vi.fn(() => connection.noteNoAnswer())
    connection.onReconnect(back)
    connection.noteNoAnswer()
    await wait(120_000)
    expect(back).toHaveBeenCalledOnce()

    connection.noteNoAnswer()
    await wait(3_000)
    expect(back).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['the server is found to be down', async () => {
      fetchMock.mockImplementation(down)
      connection.noteNoAnswer()
      await wait(2_000)
    }],
    ['the browser goes offline', async () => browser(false)],
  ])('drops the notice when %s first', async (_name, happens) => {
    const back = vi.fn()
    connection.onReconnect(back)
    connection.noteNoAnswer()
    await wait(1_000)
    await happens()
    await wait(3_000)
    expect(back).not.toHaveBeenCalled()
  })

  it('says the server is down only after a second check about 2 s later fails too', async () => {
    const listener = vi.fn()
    connection.onConnectionChange(listener)
    fetchMock.mockImplementation(down)
    connection.noteNoAnswer()
    await wait(1_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(connection.getConnection()).toBe('online')

    await wait(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(connection.getConnection()).toBe('server-down')
    expect(listener).toHaveBeenCalledOnce()
  })

  it('forgives one failed check', async () => {
    fetchMock.mockImplementationOnce(down)
    connection.noteNoAnswer()
    await wait(2_000)
    expect(connection.getConnection()).toBe('online')
  })

  it.each([
    ['not ok', async () => new Response(JSON.stringify({ status: 'DEGRADED' }), { status: 503 })],
    ['a sign-in page', async () => new Response('<html>')],
    ['other JSON', async () => new Response('{}')],
    ['no answer within 5 s', (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
    })],
  ])('does not count %s as the server', async (_name, answer) => {
    fetchMock.mockImplementation(answer)
    connection.noteNoAnswer()
    await wait(12_000)
    expect(connection.getConnection()).toBe('server-down')
  })

  it('looks again after 5, 10, 20, 40, then every 60 s, and reports the return once', async () => {
    const order: string[] = []
    connection.onReconnect(() => order.push('reload'))
    connection.onReconnect(() => order.push('send'), { sends: true })
    const removed = vi.fn()
    connection.onReconnect(removed)()
    await goDown()

    for (const seconds of [5, 10, 20, 40, 60, 60]) {
      fetchMock.mockClear()
      await wait(seconds * 1000 - 1)
      expect(fetchMock).not.toHaveBeenCalled()
      await wait(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
    fetchMock.mockImplementation(async () => up())
    await wait(60_000)

    expect(connection.getConnection()).toBe('online')
    expect(order).toEqual(['send', 'reload'])
    expect(removed).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits while the page is hidden, and looks at once when it is seen', async () => {
    await goDown()
    show('hidden')
    await wait(600_000)
    expect(fetchMock).not.toHaveBeenCalled()

    fetchMock.mockImplementation(async () => up())
    show('visible')
    await wait(0)
    expect(connection.getConnection()).toBe('online')
  })

  it('looks at once when a request is answered', async () => {
    await goDown()
    fetchMock.mockImplementation(async () => up())
    connection.noteAnswer()
    await wait(0)
    expect(connection.getConnection()).toBe('online')
  })

  it('goes offline and back with the browser, and checks quietly on return', async () => {
    const back = vi.fn()
    connection.onReconnect(back)
    browser(false)
    expect(connection.getConnection()).toBe('offline')
    connection.noteNoAnswer()
    expect(fetchMock).not.toHaveBeenCalled()

    browser(true)
    expect(connection.getConnection()).toBe('online')
    expect(back).toHaveBeenCalledOnce()
    await wait(0)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(back).toHaveBeenCalledOnce()
  })

  it('finds the server down after a return to the network', async () => {
    browser(false)
    fetchMock.mockImplementation(down)
    browser(true)
    await wait(2_000)
    expect(connection.getConnection()).toBe('server-down')
  })

  it('drops a check that the browser going offline has overtaken', async () => {
    fetchMock.mockImplementation(down)
    connection.noteNoAnswer()
    await wait(0)
    browser(false)
    await wait(2_000)
    onLine = true
    expect(connection.getConnection()).toBe('online')
  })

  it('words a failure at once, unless the server had its own say', () => {
    const { connectionLoss } = connection
    expect(connectionLoss(new TypeError('Failed to fetch'))).toBe('server-down')
    expect(connectionLoss({ status: 502 })).toBe('server-down')
    expect(connectionLoss({ status: 503, fromServer: true })).toBeNull()
    expect(connectionLoss({ status: 429 })).toBeNull()
    onLine = false
    expect(connectionLoss({ status: 503 })).toBe('offline')
  })
})
