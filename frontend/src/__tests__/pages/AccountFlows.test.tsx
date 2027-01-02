import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../services/content-setup', () => ({
  contentSetup: { needsSetup: () => false, runFullSetup: vi.fn() },
}))

const mockApi = vi.hoisted(() => ({
  getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
  getMe: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  getStudyPlan: vi.fn(),
  listPasskeys: () => Promise.resolve([]),
  getTwoFactor: () => new Promise(() => {}),
  deleteAccount: vi.fn(),
  cancelDeletion: vi.fn(),
  resetPassword: vi.fn(),
  appendHistory: vi.fn(),
  submitReport: vi.fn(),
}))
vi.mock('../../services/api', () => ({ api: mockApi }))

const me = { authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' }

function apiError(message: string, status: number, code?: string) {
  return Object.assign(new Error(message), { status, code })
}

function renderApp(url: string) {
  window.history.replaceState(null, '', url)
  render(<MemoryRouter initialEntries={[url.split('#')[0]]}><App /></MemoryRouter>)
}

async function logIn() {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'user@test.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

const pendingMessage = 'This account is scheduled for deletion on January 21, 2027.'
const pendingError = () => apiError(pendingMessage, 403, 'AccountPendingDeletionException')

describe('account flows', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    // The module outlives each rendered app.
    setStudyDataUser(null)
    mockApi.getMe.mockResolvedValue({ authenticated: false })
    mockApi.logout.mockResolvedValue({ message: 'ok' })
    mockApi.getStudyPlan.mockRejectedValue(new Error('offline'))
  })

  it('shows the confirmation, not the login page, after deleting the account', async () => {
    mockApi.getMe.mockResolvedValue(me)
    mockApi.deleteAccount.mockResolvedValue({ deletionScheduledAt: '2027-01-21T12:00:00Z', emailAvailable: false })
    renderApp('/')

    fireEvent.click(await screen.findByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }))
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'user@test.com' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete my account' })[1])

    expect(await screen.findByText(/Your account is scheduled for deletion on/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
    expect(mockApi.logout).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('link', { name: 'Go to login' }))
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })

  it('clears study data when the account is deleted, not on logout', async () => {
    localStorage.clear()
    localStorage.setItem('nclex:sync_queue:user:1', '[]')
    localStorage.setItem('reader-fs', '22')
    mockApi.getMe.mockResolvedValue(me)
    mockApi.login.mockResolvedValue({ message: 'ok' })
    mockApi.deleteAccount.mockResolvedValue({ deletionScheduledAt: '2027-01-21T12:00:00Z', emailAvailable: false })
    renderApp('/')

    fireEvent.click(await screen.findByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(localStorage.getItem('nclex:sync_queue:user:1')).toBe('[]')

    await logIn()
    fireEvent.click(await screen.findByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }))
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'user@test.com' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete my account' })[1])

    expect(await screen.findByText(/Your account is scheduled for deletion on/)).toBeInTheDocument()
    expect(localStorage.getItem('nclex:sync_queue:user:1')).toBeNull()
    expect(localStorage.getItem('reader-fs')).toBe('22')
  })

  it('clears the data of the student who asked, even after the session has ended', async () => {
    localStorage.clear()
    localStorage.setItem('nclex:sync_queue:user:1', '[]')
    localStorage.setItem('reader-bookmarks-book:user:1', '[]')
    mockApi.getMe.mockResolvedValue(me)
    let answer!: (result: unknown) => void
    mockApi.deleteAccount.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    renderApp('/')

    fireEvent.click(await screen.findByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('link', { name: 'Settings' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }))
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: 'user@test.com' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete my account' })[1])
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'nclex:signed_in_user', newValue: '2' }))
    })
    await screen.findByLabelText('Email')

    await act(async () => answer({ deletionScheduledAt: '2027-01-21T12:00:00Z', emailAvailable: false }))

    expect(localStorage.getItem('nclex:sync_queue:user:1')).toBeNull()
    expect(localStorage.getItem('reader-bookmarks-book:user:1')).toBeNull()
  })

  it("never sends one student's queued work to the next", async () => {
    localStorage.clear()
    const other = { ...me, email: 'other@test.com', userId: '2' }
    const report = { questionTopic: 'Cardio', questionData: {}, reportReason: 'Wrong rationale' }
    // Left by the version before keys named a student.
    localStorage.setItem('nclex:sync_queue', JSON.stringify([
      { id: 'q1', type: 'history_append', payload: { topic: 'a' }, createdAt: '2026-01-01T00:00:00Z', retries: 0 },
      { id: 'q2', type: 'report_create', payload: report, createdAt: '2026-01-01T00:00:00Z', retries: 0 },
    ]))
    mockApi.getMe.mockResolvedValue(me)
    mockApi.login.mockResolvedValue({ message: 'ok' })
    mockApi.appendHistory.mockRejectedValue(new TypeError('offline'))
    mockApi.submitReport.mockRejectedValue(new TypeError('offline'))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderApp('/')

    // Sent at once for the student who is still signed in, which fails for now.
    await waitFor(() => expect(mockApi.submitReport).toHaveBeenCalled())
    // The bar's own attempt, which leaves them behind too.
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(await screen.findByText("2 changes haven't been sent yet.")).toBeInTheDocument()
    vi.useRealTimers()

    mockApi.appendHistory.mockReset().mockResolvedValue({})
    mockApi.submitReport.mockReset().mockResolvedValue({})
    mockApi.getMe.mockResolvedValue(other)
    fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await logIn()
    await screen.findByRole('button', { name: 'Account: other@test.com' })

    expect(screen.queryByText(/been sent yet/)).not.toBeInTheDocument()
    expect(mockApi.appendHistory).not.toHaveBeenCalled()
    expect(mockApi.submitReport).not.toHaveBeenCalled()
    expect(syncQueue.getQueue('1')).toHaveLength(2)

    mockApi.getMe.mockResolvedValue(me)
    fireEvent.click(screen.getByRole('button', { name: /^Account:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await logIn()

    await waitFor(() => expect(syncQueue.getQueue('1')).toEqual([]))
    expect(mockApi.appendHistory.mock.calls).toEqual([[{ topic: 'a' }]])
    expect(mockApi.submitReport.mock.calls).toEqual([[report]])
  })

  it('removes unnamed data rather than give it to whoever signs in with the form', async () => {
    localStorage.clear()
    localStorage.setItem('nclex:sync_queue', JSON.stringify([
      { id: 'q1', type: 'history_append', payload: { topic: 'a' }, createdAt: '', retries: 0 },
    ]))
    mockApi.login.mockResolvedValue({ message: 'ok' })
    renderApp('/login')
    await screen.findByLabelText('Email')

    mockApi.getMe.mockResolvedValue(me)
    await logIn()
    await screen.findByRole('button', { name: 'Account: user@test.com' })

    expect(localStorage.getItem('nclex:sync_queue')).toBeNull()
    expect(syncQueue.getQueue('1')).toEqual([])
    expect(mockApi.appendHistory).not.toHaveBeenCalled()
  })

  it('links to forgot password in login mode only', async () => {
    renderApp('/login')
    expect(await screen.findByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password')

    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.queryByRole('link', { name: 'Forgot password?' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    fireEvent.click(screen.getByRole('link', { name: 'Forgot password?' }))
    expect(screen.getByRole('heading', { name: 'Forgot password' })).toBeInTheDocument()
  })

  it('words a wrong password clearly', async () => {
    mockApi.login.mockRejectedValue(apiError('Authentication required', 401))
    renderApp('/login')
    await logIn()
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  const deactivatedMessage = 'This account has been deactivated. Contact the site administrator.'
  const deactivatedError = () => apiError(deactivatedMessage, 403, 'AccountDeactivatedException')

  it('shows a deactivated account the reason, without a way to cancel', async () => {
    mockApi.login.mockRejectedValue(deactivatedError())
    renderApp('/login')
    await logIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(deactivatedMessage)
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  it('shows the deactivation after a deactivated student cancels their deletion', async () => {
    mockApi.login.mockRejectedValueOnce(pendingError()).mockRejectedValue(deactivatedError())
    mockApi.cancelDeletion.mockResolvedValue({ message: 'ok' })
    renderApp('/login')
    await logIn()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel deletion' }))

    expect(await screen.findByText(deactivatedMessage)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  it('cancels a pending deletion from the login page and signs in', async () => {
    mockApi.login.mockRejectedValueOnce(pendingError()).mockResolvedValueOnce({ message: 'ok' })
    mockApi.getMe.mockResolvedValueOnce({ authenticated: false }).mockResolvedValue(me)
    mockApi.cancelDeletion.mockResolvedValue({ message: 'ok' })
    renderApp('/login')
    await logIn()

    expect(await screen.findByRole('alert')).toHaveTextContent(pendingMessage)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel deletion' }))

    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
    expect(mockApi.cancelDeletion).toHaveBeenCalledWith({ email: 'user@test.com', password: 'password123' })
  })

  it('shows why cancelling from the login page failed', async () => {
    mockApi.login.mockRejectedValue(pendingError())
    mockApi.cancelDeletion.mockRejectedValueOnce(apiError('The deadline has passed', 410)).mockRejectedValue('x')
    renderApp('/login')
    await logIn()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel deletion' }))
    expect(await screen.findByText('The deadline has passed')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel deletion' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel deletion' }))
    expect(await screen.findByText('An error occurred')).toBeInTheDocument()
  })

  it('reports a sign-in failure after the deletion was cancelled', async () => {
    mockApi.login.mockRejectedValueOnce(pendingError()).mockRejectedValue(apiError('Authentication required', 401))
    mockApi.cancelDeletion.mockResolvedValue({ message: 'ok' })
    renderApp('/login')
    await logIn()

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel deletion' }))

    expect(await screen.findByText('Incorrect email or password.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  it.each(['Email', 'Password'])('forgets the pending deletion when %s is edited', async (field) => {
    mockApi.login.mockRejectedValue(pendingError())
    renderApp('/login')
    await logIn()
    await screen.findByRole('button', { name: 'Cancel deletion' })

    fireEvent.change(screen.getByLabelText(field), { target: { value: 'changed@test.com' } })

    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('signs out locally after a password reset while signed in', async () => {
    mockApi.getMe.mockResolvedValue(me)
    mockApi.resetPassword.mockResolvedValue({ message: 'Your password has been reset.' })
    renderApp('/reset-password#token=abc')

    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'new-password' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'new-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))
    expect(await screen.findByText(/Your password has been reset\./)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('link', { name: 'Go to login' }))
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })

  it.each(['/cancel-deletion#token=abc', '/forgot-password'])('opens %s when signed out', async (url) => {
    renderApp(url)
    expect(await screen.findByRole('heading', { name: 'NCLEX Trainer' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
  })
})
