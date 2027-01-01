import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import JSZip from 'jszip'
import { parseEpub, sanitizeBookHtml } from '../../reader/epubParser'

vi.mock('../../reader/readerLogger', () => ({
  readerLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

/** A real EPUB with one chapter for each body, and a picture or two. */
function epub(...bodies: string[]) {
  const zip = new JSZip()
  zip.file('META-INF/container.xml',
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>')
  const items = bodies.map((_, i) => `<item id="c${i}" href="text/c${i}.xhtml" media-type="application/xhtml+xml"/>`)
  zip.file('OEBPS/content.opf',
    `<package xmlns="http://www.idpf.org/2007/opf"><manifest>${items.join('')}</manifest><spine>${bodies.map((_, i) => `<itemref idref="c${i}"/>`).join('')}</spine></package>`)
  bodies.forEach((body, i) =>
    zip.file(`OEBPS/text/c${i}.xhtml`, `<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`))
  zip.file('OEBPS/images/a.png', new Uint8Array([1, 2, 3]))
  zip.file('OEBPS/images/b.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')
  return zip.generateAsync({ type: 'arraybuffer' })
}

const A = '<img src="../images/a.png"/>'
const B = '<img src="../images/b.svg"/>'

const page = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const sources = (html: string) => [...page(html).querySelectorAll('img')].map((img) => img.getAttribute('src'))

describe('parseEpub — image URLs', () => {
  let made: string[]
  let blobs: Blob[]
  let revoked: string[]
  const { createObjectURL, revokeObjectURL } = URL

  beforeEach(() => {
    made = []
    blobs = []
    revoked = []
    // jsdom has neither.
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      made.push(`blob:test/${made.length}`)
      return made[made.length - 1]
    })
    URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url) })
  })

  afterEach(() => {
    Object.assign(URL, { createObjectURL, revokeObjectURL })
  })

  it('makes one URL for each picture, however often it is used, and releases them once', async () => {
    const book = await parseEpub(await epub(A + A, A + B))

    expect(made).toHaveLength(2)
    expect(sources(book.html)).toEqual([made[0], made[0], made[0], made[1]])
    expect(blobs.map((blob) => [blob.type, blob.size])).toEqual([['image/png', 3], ['image/svg+xml', 41]])
    expect(revoked).toEqual([])

    book.release()
    book.release()
    expect(revoked).toEqual(made)
  })

  it('keeps no blob: URL the book wrote itself, nor one anywhere but an image', async () => {
    const book = await parseEpub(await epub(
      `${A}<img src="blob:https://evil.example/x"/><a href="blob:test/0">x</a><img src="data:image/png;base64,AAAA" loading="lazy"/>`,
    ))

    expect(sources(book.html)).toEqual(['blob:test/0', null, 'data:image/png;base64,AAAA'])
    expect(page(book.html).querySelector('a')!.hasAttribute('href')).toBe(false)
    // Nothing is let through once the book is parsed.
    expect(sanitizeBookHtml('<img src="blob:test/0">')).toBe('<img>')
  })

  it('takes off lazy loading, which would leave a picture with no size', async () => {
    const book = await parseEpub(await epub('<img src="../images/a.png" loading="lazy"/>'))
    expect(page(book.html).querySelector('img')!.hasAttribute('loading')).toBe(false)
  })

  it('releases what it made when a later chapter cannot be read', async () => {
    const buffer = await epub(A, B)
    const parse = DOMParser.prototype.parseFromString
    const spy = vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (this: DOMParser, text, type) {
      if (type === 'application/xhtml+xml' && text.includes('b.svg')) throw new Error('broken chapter')
      return parse.call(this, text, type)
    })

    await expect(parseEpub(buffer)).rejects.toThrow('broken chapter')
    expect(made).toHaveLength(1)
    expect(revoked).toEqual(made)
    spy.mockRestore()
  })

  it('stops at the next chapter when aborted, and releases what it made', async () => {
    const controller = new AbortController()
    vi.mocked(URL.createObjectURL).mockImplementationOnce(() => {
      controller.abort()
      made.push('blob:test/0')
      return 'blob:test/0'
    })

    await expect(parseEpub(await epub(A, B), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(made).toHaveLength(1)
    expect(revoked).toEqual(made)
  })

  it('makes nothing if aborted before it starts', async () => {
    await expect(parseEpub(await epub(A), AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
    expect(made).toEqual([])
  })
})
