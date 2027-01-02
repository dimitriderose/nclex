import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import { endSession } from '../../services/session'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({
  OfflineBanner: () => null,
  SyncStatusIndicator: () => null,
}))

const { mockApi, needsSetup } = vi.hoisted(() => ({
  mockApi: { getMe: vi.fn(), login: vi.fn(), logout: vi.fn(), appendHistory: vi.fn(),
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }), },
  needsSetup: vi.fn(() => false),
}))
vi.mock('../../services/api', () => ({ api: mockApi }))
vi.mock('../../services/content-setup', () => ({
  contentSetup: { needsSetup, runFullSetup: vi.fn() },
}))

const KEY = 'nclex:saved_login'
const me = { authenticated: true, userId: 'u1', email: 'user@test.com', role: 'USER' }
const DAY = 24 * 60 * 60 * 1000

function save(daysAgo = 1) {
  localStorage.setItem(KEY, JSON.stringify({
    userId: 'u1', email: 'user@test.com', role: 'USER',
    confirmedAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
  }))
}
const savedAt = () => Date.parse(JSON.parse(localStorage.getItem(KEY) ?? '{}').confirmedAt)

async function start() {
  render(<MemoryRouter><App /></MemoryRouter>)
  await act(async () => {})
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const goOnline = () => act(async () => { window.dispatchEvent(new Event('online')) })
const signedIn = () => screen.queryByText('TodayPage') !== null
const loginShown = () => screen.queryByLabelText('Email') !== null

let online: boolean

describe('opening the app without the server', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    vi.resetAllMocks()
    needsSetup.mockReturnValue(false)
    online = true
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('saves a login that the server confirms at startup', async () => {
    mockApi.getMe.mockResolvedValue(me)

    await start()

    expect(signedIn()).toBe(true)
    expect(savedAt()).toBeCloseTo(Date.now(), -3)
  })

  it('saves the login made with the form', async () => {
    mockApi.getMe.mockResolvedValueOnce({ authenticated: false }).mockResolvedValue(me)
    mockApi.login.mockResolvedValue({})
    await start()

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: me.email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })) })

    expect(signedIn()).toBe(true)
    expect(localStorage.getItem(KEY)).not.toBeNull()
  })

  it.each([
    ['there is no connection', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the request is aborted', () => Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))],
    ['a Wi-Fi sign-in page answers', () => Promise.reject(new SyntaxError('Unexpected token <'))],
    ['the server fails', () => Promise.reject(Object.assign(new Error('offline'), { status: 503 }))],
    ['the login cannot be renewed', () => Promise.resolve({ authenticated: false, renewable: true })],
  ])('uses the saved login when %s', async (_name, answer) => {
    save()
    mockApi.getMe.mockImplementation(answer)

    await start()

    expect(signedIn()).toBe(true)
    expect(screen.getByRole('button', { name: 'Account: user@test.com' })).toBeInTheDocument()
  })

  it('uses it at once when the browser is offline', async () => {
    save()
    online = false

    await start()

    expect(signedIn()).toBe(true)
    expect(mockApi.getMe).not.toHaveBeenCalled()
  })

  it.each([
    ['expired', () => save(8)],
    ['a logout is pending', () => { save(); localStorage.setItem('nclex:logout_pending', '1') }],
    ['there is none', () => {}],
  ])('shows login when the saved login is unusable: %s', async (_name, arrange) => {
    arrange()
    online = false
    mockApi.getMe.mockRejectedValue(new TypeError('offline'))

    await start()

    expect(loginShown()).toBe(true)
  })

  it('shows login and forgets the saved one on a clear "not signed in"', async () => {
    save()
    mockApi.getMe.mockResolvedValue({ authenticated: false })

    await start()

    expect(loginShown()).toBe(true)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('keeps the saved login, but does not use it, when the server refuses the request', async () => {
    save()
    mockApi.getMe.mockRejectedValue(Object.assign(new Error('too many'), { status: 429 }))

    await start()

    expect(loginShown()).toBe(true)
    expect(localStorage.getItem(KEY)).not.toBeNull()
  })

  // Opens on the timer, then leaves the test to answer.
  async function startSlow() {
    save(3)
    let answer!: (value: unknown) => void
    let fail!: (err: unknown) => void
    mockApi.getMe.mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; fail = reject }))
    await start()
    await wait(5_000)
    return {
      answer: (value: unknown) => act(async () => answer(value)),
      fail: (err: unknown) => act(async () => fail(err)),
    }
  }

  it('opens after 5 seconds without an answer', async () => {
    save()
    mockApi.getMe.mockReturnValue(new Promise(() => {}))
    await start()

    await wait(4_999)
    expect(screen.getByText('Loading...')).toBeInTheDocument()
    await wait(1)
    expect(signedIn()).toBe(true)
  })

  it('confirms with a late answer for the same user, and sends queued work', async () => {
    needsSetup.mockReturnValue(true)
    mockApi.appendHistory.mockResolvedValue({})
    localStorage.setItem('nclex:sync_queue:user:u1', JSON.stringify([
      { id: 'q1', type: 'history_append', payload: { topic: 'T' }, createdAt: '', retries: 0 },
    ]))
    const late = await startSlow()
    mockApi.getMe.mockResolvedValue(me)

    await late.answer(me)

    expect(savedAt()).toBeCloseTo(Date.now(), -3)
    expect(needsSetup).toHaveBeenCalled()
    expect(mockApi.appendHistory).toHaveBeenCalledWith({ topic: 'T' })
  })

  it.each([
    ['a late answer', async () => {
      const late = await startSlow()
      await late.answer({ ...me, displayName: 'Fresh' })
    }],
    ['a later check', async () => {
      save()
      online = false
      await start()
      online = true
      mockApi.getMe.mockResolvedValue({ ...me, displayName: 'Fresh' })
      await goOnline()
    }],
  ])('takes the server\'s values from %s', async (_name, confirm) => {
    await confirm()

    expect(screen.getByRole('button', { name: 'Account: Fresh' })).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ displayName: 'Fresh' })
  })

  it.each([
    ['nobody', { authenticated: false }],
    ['someone else', { ...me, userId: 'u2' }],
  ])('ends the session when a late answer finds %s signed in', async (_name, value) => {
    const late = await startSlow()

    await late.answer(value)

    expect(screen.getByRole('status')).toHaveTextContent('Your session has ended')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it.each([
    ['a failure', (late: Awaited<ReturnType<typeof startSlow>>) => late.fail(new TypeError('offline'))],
    ['renewable', (late: Awaited<ReturnType<typeof startSlow>>) => late.answer({ authenticated: false, renewable: true })],
  ])('ignores a late answer that is %s', async (_name, settle) => {
    const late = await startSlow()

    await settle(late)

    expect(signedIn()).toBe(true)
    expect(savedAt()).toBeLessThan(Date.now() - DAY)
  })

  it('ignores a late answer after a logout', async () => {
    mockApi.logout.mockResolvedValue({})
    const late = await startSlow()
    fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log out' })) })

    await late.answer(me)

    expect(loginShown()).toBe(true)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('ignores a late answer when the login has changed since', async () => {
    const late = await startSlow()
    mockApi.getMe.mockResolvedValue(me)
    mockApi.logout.mockResolvedValue({})
    mockApi.login.mockResolvedValue({})
    // endSession counts as a change of login, as a sign-in does.
    await act(async () => endSession())
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: me.email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in' })) })

    await late.answer({ authenticated: false })

    expect(signedIn()).toBe(true)
  })

  it('keeps waiting after 5 seconds with no saved login', async () => {
    mockApi.getMe.mockReturnValue(new Promise(() => {}))
    await start()

    await wait(60_000)

    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })

  it('confirms when back online, then sets up content and stops checking', async () => {
    save(3)
    online = false
    needsSetup.mockReturnValue(true)
    await start()
    expect(needsSetup).not.toHaveBeenCalled()
    await wait(30_000)
    expect(mockApi.getMe).not.toHaveBeenCalled()

    online = true
    mockApi.getMe.mockResolvedValue(me)
    await goOnline()

    expect(savedAt()).toBeCloseTo(Date.now(), -3)
    expect(needsSetup).toHaveBeenCalled()
    mockApi.getMe.mockClear()
    await goOnline()
    await wait(60_000)
    expect(mockApi.getMe).not.toHaveBeenCalled()
  })

  it('checks every 30 seconds, staying signed in while the server is unreachable', async () => {
    save()
    mockApi.getMe.mockRejectedValue(new TypeError('offline'))
    await start()
    mockApi.getMe.mockClear()

    await goOnline()
    mockApi.getMe.mockResolvedValue({ authenticated: false, renewable: true })
    await wait(30_000)

    expect(mockApi.getMe).toHaveBeenCalledTimes(2)
    expect(signedIn()).toBe(true)
  })

  it.each([
    ['nobody', { authenticated: false }],
    ['someone else', { ...me, userId: 'u2' }],
  ])('ends the session when the re-check finds %s signed in', async (_name, answer) => {
    save()
    online = false
    await start()

    online = true
    mockApi.getMe.mockResolvedValue(answer)
    await goOnline()

    expect(screen.getByRole('status')).toHaveTextContent('Your session has ended')
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('sends queued work once confirmed, without an online event', async () => {
    save()
    mockApi.getMe.mockRejectedValue(new TypeError('offline'))
    mockApi.appendHistory.mockResolvedValue({})
    localStorage.setItem('nclex:sync_queue:user:u1', JSON.stringify([
      { id: 'q1', type: 'history_append', payload: { topic: 'T' }, createdAt: '', retries: 0 },
    ]))
    await start()

    mockApi.getMe.mockResolvedValue(me)
    await wait(30_000)

    expect(mockApi.appendHistory).toHaveBeenCalledWith({ topic: 'T' })
  })

  it('forgets the saved login at logout', async () => {
    save()
    online = false
    mockApi.logout.mockRejectedValue(new TypeError('offline'))
    await start()

    fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Log out' })) })

    expect(loginShown()).toBe(true)
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
