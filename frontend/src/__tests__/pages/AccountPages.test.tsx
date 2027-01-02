import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const mockForgot = vi.fn()
const mockReset = vi.fn()
const mockCancel = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    forgotPassword: (...args: unknown[]) => mockForgot(...args),
    resetPassword: (...args: unknown[]) => mockReset(...args),
    cancelDeletion: (...args: unknown[]) => mockCancel(...args),
  },
}))

import { ForgotPasswordPage } from '../../pages/ForgotPasswordPage'
import { ResetPasswordPage } from '../../pages/ResetPasswordPage'
import { CancelDeletionPage } from '../../pages/CancelDeletionPage'
import { AccountDeletedPage } from '../../pages/AccountDeletedPage'

const onReset = vi.fn()

// StrictMode, because it runs the token initialiser and effect twice.
function renderPage(page: React.ReactElement, url = '/') {
  window.history.replaceState(null, '', url)
  render(<StrictMode><MemoryRouter>{page}</MemoryRouter></StrictMode>)
}

beforeEach(() => {
  vi.clearAllMocks()
})

// A newer emailed link opened in the same tab only changes the hash.
function openLink(hash: string) {
  act(() => {
    window.history.replaceState(null, '', window.location.pathname + hash)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
}

describe('ForgotPasswordPage', () => {
  function send() {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
  }

  it.each([
    [true, "If an account exists for that email, we've sent a reset link. It works for one hour."],
    [false, "Password reset by email isn't set up on this site yet, so nothing was sent."],
  ])('reports the result when emailAvailable is %s', async (emailAvailable, text) => {
    mockForgot.mockResolvedValue({ message: 'ok', emailAvailable })
    renderPage(<ForgotPasswordPage />)
    send()
    expect(await screen.findByRole('status')).toHaveTextContent(text)
    expect(mockForgot).toHaveBeenCalledWith('a@b.com')
  })

  it('shows why the request failed', async () => {
    mockForgot.mockRejectedValue(new Error('Too many requests'))
    renderPage(<ForgotPasswordPage />)
    send()
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests')
  })
})

describe('ResetPasswordPage', () => {
  function submit(password: string, confirmation = password) {
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: confirmation } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))
  }

  it('takes the token out of the address bar and resets the password', async () => {
    mockReset.mockResolvedValue({ message: 'Password reset. Sign in with your new password.' })
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password#token=abc123')
    expect(window.location.href).not.toContain('abc123')
    expect(window.location.pathname).toBe('/reset-password')

    submit('new-password')

    expect(await screen.findByRole('status')).toHaveTextContent('Password reset. Sign in with your new password.')
    // Only the server knows whether any passkeys were deleted.
    expect(screen.queryByText(/passkeys/)).not.toBeInTheDocument()
    expect(mockReset).toHaveBeenCalledWith('abc123', 'new-password')
    expect(onReset).toHaveBeenCalled()
    expect(screen.getByRole('link', { name: 'Go to login' })).toHaveAttribute('href', '/login')
  })

  it('does not send mismatched passwords', () => {
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password#token=abc123')
    submit('new-password', 'other-password')
    expect(screen.getByRole('alert')).toHaveTextContent('do not match')
    expect(mockReset).not.toHaveBeenCalled()
  })

  it('shows an expired link', async () => {
    mockReset.mockRejectedValue(new Error('This reset link is invalid or has expired. Request a new one.'))
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password#token=old')
    submit('new-password')
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired')
    expect(onReset).not.toHaveBeenCalled()
  })

  it('switches to a newer link opened in the same tab and drops the old error', async () => {
    mockReset.mockRejectedValueOnce(new Error('expired')).mockResolvedValue({ message: 'Your password has been reset.' })
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password#token=old')
    submit('new-password')
    expect(await screen.findByRole('alert')).toHaveTextContent('expired')

    openLink('#token=fresh')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(window.location.hash).toBe('')
    submit('new-password')
    expect(await screen.findByText(/Your password has been reset\./)).toBeInTheDocument()
    expect(mockReset).toHaveBeenLastCalledWith('fresh', 'new-password')

    openLink('#token=newest')
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeInTheDocument()
  })

  it('keeps the token when the hash changes to something else', async () => {
    mockReset.mockResolvedValue({ message: 'Your password has been reset.' })
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password#token=abc123')
    openLink('#top')
    expect(window.location.hash).toBe('')
    submit('new-password')
    expect(await screen.findByText(/Your password has been reset\./)).toBeInTheDocument()
    expect(mockReset).toHaveBeenCalledWith('abc123', 'new-password')
  })

  it('says when the link is incomplete', () => {
    renderPage(<ResetPasswordPage onReset={onReset} />, '/reset-password')
    expect(screen.getByRole('alert')).toHaveTextContent('incomplete')
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password')
  })
})

describe('CancelDeletionPage', () => {
  it('waits for a click before cancelling', async () => {
    mockCancel.mockResolvedValue({ message: 'ok' })
    renderPage(<CancelDeletionPage />, '/cancel-deletion#token=xyz')
    expect(window.location.hash).toBe('')
    expect(mockCancel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }))

    expect(await screen.findByText('Your account will not be deleted.')).toBeInTheDocument()
    expect(mockCancel).toHaveBeenCalledWith({ token: 'xyz' })
    expect(screen.getByRole('link', { name: 'Go to login' })).toHaveAttribute('href', '/login')
  })

  it('shows why cancelling failed', async () => {
    mockCancel.mockRejectedValue(new Error('The deadline has passed'))
    renderPage(<CancelDeletionPage />, '/cancel-deletion#token=xyz')
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The deadline has passed')
  })

  it('switches to a newer link opened in the same tab and drops the old result', async () => {
    mockCancel.mockResolvedValue({ message: 'ok' })
    renderPage(<CancelDeletionPage />, '/cancel-deletion#token=old')
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }))
    expect(await screen.findByText('Your account will not be deleted.')).toBeInTheDocument()

    openLink('#token=fresh')

    expect(window.location.hash).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Keep my account' }))
    expect(await screen.findByText('Your account will not be deleted.')).toBeInTheDocument()
    expect(mockCancel).toHaveBeenLastCalledWith({ token: 'fresh' })
  })

  it('says when the link is incomplete', () => {
    renderPage(<CancelDeletionPage />, '/cancel-deletion')
    expect(screen.getByRole('alert')).toHaveTextContent('incomplete')
    expect(screen.getByRole('link', { name: 'Go to login' })).toHaveAttribute('href', '/login')
  })
})

describe('AccountDeletedPage', () => {
  const at = '2027-01-21T12:00:00Z'
  const date = new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })

  it.each([true, false])('gives the date and how to cancel when emailAvailable is %s', (emailAvailable) => {
    renderPage(<AccountDeletedPage deletion={{ deletionScheduledAt: at, emailAvailable }} onDone={vi.fn()} />)
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent(date)
    expect(status).toHaveTextContent('signing in with your password')
    expect(status.textContent?.includes('link in the email')).toBe(emailAvailable)
  })
})
