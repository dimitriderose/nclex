/** Books are far too large to copy into Cache Storage, so the worker must leave them alone. */
import { describe, it, expect, vi } from 'vitest'
import workerSource from '../../../public/sw.js?raw'

function handled(path: string): boolean {
  const listeners: Record<string, (event: unknown) => void> = {}
  const self = { addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener } }
  const fetch = vi.fn(() => new Promise<Response>(() => {}))
  new Function('self', 'fetch', 'caches', workerSource)(self, fetch, {})

  const respondWith = vi.fn()
  listeners.fetch({ request: { url: `https://nclex.example${path}` }, respondWith })
  return respondWith.mock.calls.length > 0
}

describe('service worker', () => {
  it('does not take over requests for books', () => {
    expect(handled('/books/pdfs/pharmacology.pdf')).toBe(false)
    expect(handled('/books/epubs/pharmacology.epub')).toBe(false)
  })

  it('still handles the app and the API', () => {
    expect(handled('/index.html')).toBe(true)
    expect(handled('/api/content')).toBe(true)
  })
})
