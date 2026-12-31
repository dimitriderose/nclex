import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ChapterReader } from '../../components/ChapterReader'

const section = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>
<h1>6.7 Cardiac Glycosides</h1>
<p onclick="alert(1)">Digoxin<a href="#footnote-1">[1]</a></p>
<script>alert(2)</script>
<img src="assets/pill.png" alt="Pill"/>
<img src="https://elsewhere.example/icon.png" alt="Icon"/>
<table><tbody><tr><td>0.8 to 2</td></tr></tbody></table>
<a href="other.xhtml#part">Next section</a>
<a href="chapter.xhtml#footnote-1">Same section</a>
<a href="https://example.org/">Outside</a>
<a href="assets/pill.png">A file</a>
<div id="footnote-1">Source</div>
</body></html>`

function respond(body: string, status = 200, type = 'application/xhtml+xml') {
  return new Response(body, { status, headers: { 'content-type': type } })
}

const onOpen = vi.fn()

function renderReader(props: Partial<React.ComponentProps<typeof ChapterReader>> = {}) {
  const all = { bookKey: 'pharmacology', href: 'chapter.xhtml', onOpen, ...props }
  const view = render(<MemoryRouter><ChapterReader {...all} /></MemoryRouter>)
  return {
    ...view,
    show: (href: string) => view.rerender(<MemoryRouter><ChapterReader {...all} href={href} /></MemoryRouter>),
  }
}

describe('ChapterReader', () => {
  let fetchSpy: MockInstance<typeof fetch>

  beforeEach(() => {
    localStorage.clear()
    onOpen.mockReset()
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => respond(section))
  })

  afterEach(() => fetchSpy.mockRestore())

  it('shows the section, made safe, with its pictures and attribution', async () => {
    localStorage.setItem('reader-theme', 'dark')
    localStorage.setItem('reader-fs', '24')
    const { container } = renderReader()

    const picture = await screen.findByAltText('Pill')
    expect(fetchSpy).toHaveBeenCalledWith('/books/chapters/pharmacology/chapter.xhtml')
    expect(picture).toHaveAttribute('src', '/books/chapters/pharmacology/assets/pill.png')
    expect(picture).toHaveAttribute('loading', 'lazy')
    expect(screen.queryByAltText('Icon')).toBeNull()
    expect(container.querySelector('script, [onclick]')).toBeNull()
    expect(container.querySelector('.chapter-table > table')).not.toBeNull()
    expect(screen.getByText('Nursing Pharmacology 3e · 6.7 Cardiac Glycosides')).toBeInTheDocument()
    expect(screen.getByText(/not for commercial use/)).toHaveTextContent('OpenRN, CC BY-NC-SA 4.0')
    expect(screen.getByRole('link', { name: 'CC BY-NC-SA 4.0' }))
      .toHaveAttribute('href', 'https://creativecommons.org/licenses/by-nc-sa/4.0/')
    expect(screen.getByRole('link', { name: 'Open the whole book here' })).toHaveAttribute(
      'href',
      '/library?book=pharmacology&chapter=chapter.xhtml&whole=1'
    )
    expect(container.querySelector('.chapter-reader')).toHaveAttribute('data-reader-theme', 'dark')
    expect(container.querySelector<HTMLElement>('.chapter-content')!.style.fontSize).toBe('24px')
  })

  it('keeps footnotes in the panel, opens other sections and leaves outside links alone', async () => {
    const { show } = renderReader()
    const note = await screen.findByRole('link', { name: '[1]' })
    const scroller = document.querySelector<HTMLElement>('.chapter-scroll')!
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { top: this.id === 'footnote-1' ? 500 : 100 } as DOMRect
    })

    expect(fireEvent.click(note)).toBe(false)
    expect(scroller.scrollTop).toBe(392)
    expect(fireEvent.click(screen.getByText('Same section'))).toBe(false)
    expect(onOpen).not.toHaveBeenCalled()

    expect(fireEvent.click(screen.getByText('A file'))).toBe(false)
    expect(fireEvent.click(screen.getByText('Outside'))).toBe(true)
    expect(screen.getByText('Outside')).toHaveAttribute('target', '_blank')
    fireEvent.click(screen.getByText('Digoxin', { exact: false, selector: 'p' }))
    expect(onOpen).not.toHaveBeenCalled()

    expect(fireEvent.click(screen.getByText('Next section'))).toBe(false)
    expect(onOpen).toHaveBeenCalledWith('other.xhtml')

    fetchSpy.mockImplementation(async () => respond(section.replace('<div id="footnote-1">', '<div id="part">')))
    show('other.xhtml')
    await screen.findByText('Source', { selector: '#part' })
    expect(fetchSpy).toHaveBeenLastCalledWith('/books/chapters/pharmacology/other.xhtml')
    rect.mockRestore()
  })

  it.each([
    ['a missing file', () => respond('no', 404, 'text/html')],
    ['the app answering in its place', () => respond('<!doctype html>', 200, 'text/html')],
    ['a file with no text', () => respond('<not-a-page/>')],
  ])('says %s is not available', async (_name, reply) => {
    fetchSpy.mockImplementation(async () => reply())
    renderReader({ title: '6.7 Cardiac Glycosides' })

    expect(await screen.findByRole('alert')).toHaveTextContent("This chapter isn't available right now.")
    expect(screen.getByText('Nursing Pharmacology 3e · 6.7 Cardiac Glycosides')).toBeInTheDocument()
  })

  it.each([
    ['there is no network', () => Promise.reject(new TypeError('offline'))],
    ['the server fails', () => Promise.resolve(respond('', 503))],
  ])('offers a retry when %s', async (_name, reply) => {
    fetchSpy.mockImplementationOnce(reply)
    renderReader()

    expect(await screen.findByRole('alert')).toHaveTextContent('Connect to the internet to read this chapter.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByAltText('Pill')).toBeInTheDocument()
  })

  it.each([
    ['an unknown book', { bookKey: '../secrets' }],
    ['a path', { href: '../../index.html' }],
  ])('asks for nothing given %s', (_name, props) => {
    renderReader(props)

    expect(screen.getByRole('alert')).toHaveTextContent("isn't available")
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
