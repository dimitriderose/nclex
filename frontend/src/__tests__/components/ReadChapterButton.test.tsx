import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ReadChapterButton } from '../../components/ReadChapterButton'
import { api } from '../../services/api'

vi.mock('../../services/api', () => ({ api: { findTextbookChapters: vi.fn() } }))

const chapter = { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.7 Cardiac Glycosides', href: 'c.xhtml' }
const page = (text: string) =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><body><p>${text}</p><a href="d.xhtml">Onward</a></body></html>`

// Answers are remembered between tests, so each asks its own question.
let asked = 0
const question = () => ({ topic: `Topic ${++asked}` })

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true })
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
}

const renderButton = (props = question()) => render(<MemoryRouter><ReadChapterButton {...props} /></MemoryRouter>)

describe('ReadChapterButton', () => {
  let fetchSpy: MockInstance<typeof fetch>

  beforeEach(() => {
    setOnline(true)
    vi.mocked(api.findTextbookChapters).mockReset().mockResolvedValue([chapter])
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      new Response(page(String(url)), { headers: { 'content-type': 'application/xhtml+xml' } })
    )
  })

  afterEach(() => fetchSpy.mockRestore())

  it('opens the section beside the page, and gives focus back on closing', async () => {
    renderButton()
    const button = await screen.findByRole('button', { name: /Read: 6\.7 Cardiac Glycosides/ })
    expect(button).toHaveTextContent('Nursing Pharmacology')
    expect(api.findTextbookChapters).toHaveBeenCalledWith(expect.objectContaining({ limit: 1 }))

    button.focus()
    fireEvent.click(button)
    const drawer = screen.getByRole('dialog', { name: 'Textbook: 6.7 Cardiac Glycosides' })
    expect(drawer).toHaveAttribute('aria-modal', 'false')
    expect(drawer.parentElement).toBe(document.body)
    expect(drawer).toHaveFocus()
    fireEvent.click(await screen.findByText('Onward'))
    expect(await screen.findByText('/books/chapters/pharmacology/d.xhtml')).toBeInTheDocument()

    fireEvent.keyDown(document.body, { key: 'a' })
    expect(drawer).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(button).toHaveFocus()

    fireEvent.click(button)
    fireEvent.click(screen.getByRole('button', { name: 'Close textbook' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the open section when another one opens', async () => {
    const other = { ...chapter, title: '6.9 Diuretics', href: 'e.xhtml' }
    vi.mocked(api.findTextbookChapters).mockResolvedValueOnce([chapter]).mockResolvedValueOnce([other])
    render(<MemoryRouter><ReadChapterButton {...question()} /><ReadChapterButton {...question()} /></MemoryRouter>)

    fireEvent.click(await screen.findByRole('button', { name: /Read: 6\.7/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Read: 6\.9/ }))
    const drawer = screen.getByRole('dialog')
    expect(drawer).toHaveAccessibleName('Textbook: 6.9 Diuretics')
    expect(drawer).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: /Read: 6\.7/ }))
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Textbook: 6.7 Cardiac Glycosides')
  })

  it('stays clear of the nav', async () => {
    const nav = document.body.appendChild(document.createElement('nav'))
    nav.className = 'main-nav'
    nav.getBoundingClientRect = () => ({ bottom: 96 }) as DOMRect
    renderButton()

    fireEvent.click(await screen.findByRole('button', { name: /Read:/ }))
    const drawer = screen.getByRole('dialog')
    expect(drawer.style.getPropertyValue('--nav-bottom')).toBe('96px')
    nav.getBoundingClientRect = () => ({ bottom: -10 }) as DOMRect
    fireEvent.scroll(window)
    expect(drawer.style.getPropertyValue('--nav-bottom')).toBe('0px')
    nav.remove()
  })

  it.each([
    ['nothing covers it', () => Promise.resolve([])],
    ['the lookup fails', () => Promise.reject(new Error('down'))],
  ])('shows nothing when %s', async (_name, reply) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(api.findTextbookChapters).mockImplementation(reply)
    const { container } = renderButton()

    await waitFor(() => expect(api.findTextbookChapters).toHaveBeenCalled())
    await act(async () => {})
    expect(container).toBeEmptyDOMElement()
    warn.mockRestore()
  })

  it('waits for a connection, and hides again without one', async () => {
    setOnline(false)
    const { container } = renderButton()
    expect(container).toBeEmptyDOMElement()
    expect(api.findTextbookChapters).not.toHaveBeenCalled()

    setOnline(true)
    await screen.findByRole('button', { name: /Read:/ })
    setOnline(false)
    expect(screen.queryByRole('button', { name: /Read:/ })).toBeNull()
  })
})
