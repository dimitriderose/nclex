/** The real content setup behind App: the overlay must close however the textbook download goes. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import { indexedDBStore } from '../../services/indexeddb-store'
import { localStorageManager } from '../../services/localstorage-manager'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({
  OfflineBanner: () => null,
  SyncStatusIndicator: () => null,
}))
vi.mock('../../services/api', () => ({
  api: {
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
    getMe: () => Promise.resolve({ authenticated: true, email: 'new@test.com', role: 'USER', userId: '1' }),
  },
}))
vi.mock('../../services/indexeddb-store', () => ({
  indexedDBStore: { count: vi.fn(), bulkPut: vi.fn() },
}))

const overlay = () => screen.queryByText('Setting up content...')
const fetchMock = vi.fn()
let warn: ReturnType<typeof vi.spyOn>

const signIn = () => render(<MemoryRouter><App /></MemoryRouter>)
const warned = (text: string) => waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining(text)))

describe('first sign-in', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.mocked(indexedDBStore.count).mockResolvedValue(0)
    vi.stubGlobal('fetch', fetchMock)
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('closes the overlay while the textbooks are still downloading', async () => {
    let answer: (res: Response) => void = () => {}
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => { answer = resolve }))
    signIn()

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/bundled-content.json'))
    await screen.findByRole('button', { name: 'Account: new@test.com' })
    await waitFor(() => expect(overlay()).not.toBeInTheDocument())
    expect(localStorageManager.getMeta()?.phase1Complete).toBe(true)

    answer(new Response(JSON.stringify({ openrn: {}, openstax: { ngn: {} } })))

    await waitFor(() => expect(localStorageManager.getMeta()?.phase2Complete).toBe(true))
    expect(overlay()).not.toBeInTheDocument()
  })

  it.each([
    ['missing', () => new Response('Not found', { status: 404 })],
    ['answered with index.html', () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })],
  ])('closes the overlay when the textbook file is %s', async (_, response) => {
    fetchMock.mockResolvedValue(response())
    signIn()

    await warned('bundled-content.json is not there')
    expect(screen.getByRole('button', { name: 'Account: new@test.com' })).toBeInTheDocument()
    expect(overlay()).not.toBeInTheDocument()
    expect(indexedDBStore.bulkPut).not.toHaveBeenCalled()
  })

  it('closes the overlay when the modules cannot be stored', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    signIn()

    await warned('Content setup failed')
    expect(screen.getByRole('button', { name: 'Account: new@test.com' })).toBeInTheDocument()
    await waitFor(() => expect(overlay()).not.toBeInTheDocument())
  })
})
