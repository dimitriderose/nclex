import { describe, it, expect, vi, beforeEach } from 'vitest'
import source from '../../../public/sw.js?raw'

const ORIGIN = 'https://app.test'
type Handler = (event: Record<string, unknown>) => void

const html = (body: string, init: ResponseInit = {}) =>
  new Response(body, { headers: { 'Content-Type': 'text/html' }, ...init })

let handlers: Record<string, Handler>
let stored: Map<string, Response>
const fetchMock = vi.fn()
const cache = {
  match: vi.fn(async (key: string) => stored.get(key)),
  addAll: vi.fn(async (urls: string[]) => urls.forEach((url) => stored.set(url, new Response(url)))),
  put: vi.fn(async (key: string | { url: string }, response: Response) => {
    stored.set(typeof key === 'string' ? key : key.url, response)
  }),
}
const caches = {
  open: vi.fn(async () => cache),
  match: vi.fn(async (key: string | { url: string }) =>
    stored.get(typeof key === 'string' ? key : key.url)?.clone()),
}

let background: Promise<unknown>

const flush = () => new Promise((resolve) => setTimeout(resolve))

async function install() {
  let done: Promise<unknown> = Promise.resolve()
  handlers.install({ waitUntil: (p: Promise<unknown>) => { done = p } })
  await done
}

function request(path: string, init: { method?: string; mode?: string } = {}) {
  return { url: new URL(path, ORIGIN).href, method: 'GET', mode: 'cors', ...init }
}

function dispatch(req: ReturnType<typeof request>) {
  let response: Promise<Response> | undefined
  handlers.fetch({
    request: req,
    respondWith: (p: Promise<Response>) => { response = p },
    waitUntil: (p: Promise<unknown>) => { background = p },
  })
  return response
}

const navigate = (path: string) => dispatch(request(path, { mode: 'navigate' }))!
const offline = () => fetchMock.mockRejectedValue(new TypeError('offline'))

describe('service worker', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    handlers = {}
    stored = new Map()
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, handler: Handler) => { handlers[type] = handler },
      skipWaiting: vi.fn(),
    }
    new Function('self', 'caches', 'fetch', source)(self, caches, fetchMock)
  })

  it('caches the shell and the assets it names on install', async () => {
    fetchMock.mockResolvedValue(html(`
      <link rel="icon" href="/favicon.ico">
      <script type="module" crossorigin src="/assets/index-a1.js"></script>
      <link rel="modulepreload" crossorigin href="/assets/vendor-b2.js">
      <link rel="stylesheet" href="/assets/index-c3.css">
    `))

    await install()

    expect(cache.addAll).toHaveBeenCalledWith(['/assets/index-a1.js', '/assets/vendor-b2.js', '/assets/index-c3.css'])
    expect(stored.has('/index.html')).toBe(true)
  })

  it('fails the install when the shell cannot be fetched', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 502 }))

    await expect(install()).rejects.toThrow('502')
  })

  it('serves the latest page for any route when offline', async () => {
    fetchMock.mockResolvedValue(html('old'))
    await navigate('/')
    fetchMock.mockResolvedValue(html('new'))
    await navigate('/plan')
    await flush()
    fetchMock.mockResolvedValue(html('gateway error', { status: 502 }))
    await navigate('/plan')
    await flush()
    offline()

    expect(await (await navigate('/review?x=1')).text()).toBe('new')
  })

  it('caches the assets a new page names before storing the page', async () => {
    stored.set('/index.html', html('old'))
    stored.set('/assets/kept.js', new Response('kept'))
    let finish!: () => void
    cache.addAll.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve }))
    fetchMock.mockResolvedValue(html('<script src="/assets/kept.js"></script><script src="/assets/new.js"></script>'))

    // The page gets its answer while the assets are still downloading.
    expect(await (await navigate('/')).text()).toContain('new.js')
    await flush()
    expect(cache.addAll).toHaveBeenCalledWith(['/assets/new.js'])
    expect(await stored.get('/index.html')!.clone().text()).toBe('old')

    finish()
    await background
    expect(await stored.get('/index.html')!.clone().text()).toContain('new.js')
  })

  it('keeps the old page when an asset cannot be cached', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    stored.set('/index.html', html('old'))
    cache.addAll.mockRejectedValueOnce(new TypeError('offline'))
    fetchMock.mockResolvedValue(html('<script src="/assets/new.js"></script>'))

    await navigate('/')

    await expect(background).resolves.toBeUndefined()
    expect(await stored.get('/index.html')!.clone().text()).toBe('old')
  })

  it('answers offline misses with a network error', async () => {
    offline()

    expect((await navigate('/')).type).toBe('error')
    expect((await dispatch(request('/assets/x.js'))!).type).toBe('error')
  })

  it('serves a cached asset when offline', async () => {
    fetchMock.mockResolvedValue(new Response('code'))
    await dispatch(request('/assets/x.js'))
    await flush()
    offline()

    expect(await (await dispatch(request('/assets/x.js'))!).text()).toBe('code')
  })

  it.each([
    ['a POST', request('/thing', { method: 'POST' })],
    ['another origin', request('https://elsewhere.test/x.js')],
    ['another scheme', request('chrome-extension://abc/x.js')],
  ])('leaves %s to the browser', (_name, req) => {
    expect(dispatch(req)).toBeUndefined()
  })

  it('answers API requests with a 503 when offline', async () => {
    offline()

    const response = await dispatch(request('/api/stats', { method: 'PATCH' }))!

    expect(response.status).toBe(503)
    expect(cache.put).not.toHaveBeenCalled()
  })

  it.each([
    [true, "Can't reach the server right now. Please wait a moment and try again."],
    [false, "You're offline."],
  ])('words its stand-in by whether the device is online (%s)', async (online, message) => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
    offline()

    expect(await (await dispatch(request('/api/stats'))!).json()).toEqual({ error: 'offline', message })
    spy.mockRestore()
  })

  it('leaves book downloads to the browser, so they never fill Cache Storage', () => {
    expect(dispatch(request('/books/pdfs/pharmacology.pdf'))).toBeUndefined()
    expect(dispatch(request('/books/epubs/pharmacology.epub'))).toBeUndefined()
  })
})
