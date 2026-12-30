import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { NavBar } from '../../components/NavBar'
import { api } from '../../services/api'
import { loadReviewFlags, patchReviewCopy } from '../../services/review-store'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'
import type { AuthUser, FlaggedQuestion } from '../../types'

vi.mock('../../services/api', () => ({ api: { getFlags: vi.fn() } }))

const user = { userId: 's1', email: 'dana@example.com', role: 'STUDENT' } as AuthUser
// One question flag each, and every third one a flashcard.
const flags = (count: number) => Array.from({ length: count }, (_, i) => ({
  id: `f${i}`, category: i % 3 === 2 ? 'FLASHCARD' : 'CONFUSED', questionId: `q${i}`, question: {}, topic: 't',
})) as unknown as FlaggedQuestion[]

const bar = () => render(
  <MemoryRouter>
    <NavBar user={user} current="/" held={null} onAsk={() => {}} onLogout={() => {}} />
  </MemoryRouter>
)
const fetchFlags = async (count: number) => {
  vi.mocked(api.getFlags).mockResolvedValue(flags(count))
  await act(async () => { await loadReviewFlags() })
}
const review = () => screen.getByRole('link', { name: /^Review/ })
const badge = () => document.querySelector('.nav-count')?.textContent

describe('the Review number', () => {
  beforeEach(() => {
    localStorage.clear()
    setStudyDataUser('s1', true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setStudyDataUser(null)
  })

  it('shows nothing at zero', async () => {
    bar()
    await fetchFlags(0)

    expect(review()).toHaveAccessibleName('Review')
    expect(badge()).toBeUndefined()
  })

  it('counts due questions and flashcards, and says so', async () => {
    bar()
    await fetchFlags(5)

    expect(review()).toHaveAccessibleName('Review, 5 due')
    expect(badge()).toBe('5')
  })

  it('stops at 99+', async () => {
    bar()
    await fetchFlags(124)

    expect(badge()).toBe('99+')
    expect(review()).toHaveAccessibleName('Review, 124 due')
  })

  it('drops at once when something is graded or removed, offline too', async () => {
    bar()
    await fetchFlags(3)
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString()
    vi.mocked(api.getFlags).mockClear()

    act(() => patchReviewCopy('f0', {
      easinessFactor: 2.5, repetitionCount: 1, intervalDays: 3, nextReviewDate: later, lastReviewedAt: new Date().toISOString(),
    }))
    expect(badge()).toBe('2')

    act(() => patchReviewCopy('f1', null))
    expect(badge()).toBe('1')

    // A removal still waiting to be sent counts too.
    act(() => { syncQueue.enqueue('flag_delete', { id: 'f2' }) })
    expect(badge()).toBeUndefined()
    expect(api.getFlags).not.toHaveBeenCalled()
  })

  it('comes from the saved copy on opening, without a request', async () => {
    await fetchFlags(2)
    vi.mocked(api.getFlags).mockClear()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    bar()

    expect(badge()).toBe('2')
    expect(api.getFlags).not.toHaveBeenCalled()
  })
})

describe('the Offline sign', () => {
  afterEach(() => vi.restoreAllMocks())

  it('shows only while offline, and there is no Online sign', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    bar()
    expect(screen.queryByText(/online|offline/i)).not.toBeInTheDocument()

    online.mockReturnValue(false)
    act(() => { window.dispatchEvent(new Event('offline')) })

    expect(screen.getByRole('status')).toHaveTextContent('Offline')
  })
})

describe('the account menu', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  // Without act, as in a browser: a passive effect runs after the menu is already on screen.
  it('stays open when pressed as soon as it appears', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    // Makes React think each slice of work ran long, so it always yields before a passive effect.
    let time = performance.now()
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 10))
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    const drawn = new Promise<void>((resolve) => {
      new MutationObserver((_, observer) => { observer.disconnect(); resolve() })
        .observe(host, { childList: true })
    })
    root.render(
      <MemoryRouter>
        <NavBar user={user} current="/" held={null} onAsk={() => {}} onLogout={() => {}} />
      </MemoryRouter>
    )
    await drawn
    const button = host.querySelector<HTMLButtonElement>('.account-button')!
    button.click()
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(button.getAttribute('aria-expanded')).toBe('true')
    root.unmount()
    host.remove()
  })
})
