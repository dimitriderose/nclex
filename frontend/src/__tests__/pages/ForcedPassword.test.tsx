import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import App from '../../App'
import { api } from '../../services/api'
import { contentSetup } from '../../services/content-setup'
import { setStudyDataUser } from '../../services/user-study-data'

const me = (mustChangePassword: boolean) => http.get('/api/auth/me', () => HttpResponse.json({
  authenticated: true, userId: 'u1', email: 's@test.com', role: 'USER', mustChangePassword,
}))

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  vi.spyOn(contentSetup, 'needsSetup').mockReturnValue(true)
  vi.spyOn(contentSetup, 'runFullSetup').mockResolvedValue()
  server.use(
    http.get('/api/questions/subtopics', () => HttpResponse.json([])),
    http.post('/api/questions/generate/batch', () => HttpResponse.json([])),
  )
})
afterEach(() => {
  server.resetHandlers()
  localStorage.clear()
  setStudyDataUser(null)
  vi.restoreAllMocks()
})

const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)

const fill = (temporary: string, password: string, again = password) => {
  fireEvent.change(screen.getByLabelText('Temporary password'), { target: { value: temporary } })
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: again } })
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }))
}

describe('forced password change', () => {
  it('shows only the new password screen, then lets the student in', async () => {
    server.use(me(true))
    open('/progress')
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    expect(screen.getByText('An admin set a temporary password for this account. Enter it, then choose your own.'))
      .toBeInTheDocument()
    expect(screen.getByText("Don't have it? Ask the admin, or log out and use Forgot password.")).toBeInTheDocument()
    expect(contentSetup.runFullSetup).not.toHaveBeenCalled()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()

    fill('temp-pass-123', 'brand-new-pass', 'different-pass')
    expect(screen.getByRole('alert')).toHaveTextContent('do not match')

    server.use(http.put('/api/account/password', () =>
      HttpResponse.json({ message: 'Current password is incorrect' }, { status: 400 })))
    fill('wrong-pass-123', 'brand-new-pass')
    expect(await screen.findByText('Current password is incorrect')).toBeInTheDocument()

    server.use(http.put('/api/account/password', () => HttpResponse.json({ message: 'ok' })))
    fill('temp-pass-123', 'brand-new-pass')
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    await waitFor(() => expect(contentSetup.runFullSetup).toHaveBeenCalled())
    expect(localStorage.getItem('nclex:saved_login')).toContain('s@test.com')
  })

  it('comes first after signing in, without a passkey offer, and can be left by logging out', async () => {
    server.use(http.get('/api/auth/me', () => HttpResponse.json({ authenticated: false })))
    open('/login')
    fireEvent.change(await screen.findByPlaceholderText('Email'), { target: { value: 's@test.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'temp-pass-123' } })
    server.use(me(true))
    fireEvent.click(screen.getByRole('button', { name: 'Login' }))
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()

    // The new password page has its own button.
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
  })

  it('takes over a running session that the server refuses', async () => {
    server.use(me(false), http.get('/api/stats', () =>
      HttpResponse.json({ error: 'PasswordChangeRequired', message: 'Choose a new password' }, { status: 403 })))
    open('/guides')
    await screen.findByRole('navigation', { name: 'Main' })
    expect(localStorage.getItem('nclex:saved_login')).not.toBeNull()
    await expect(api.getStats()).rejects.toMatchObject({ status: 403 })
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()
  })

  it('holds when the saved login opens the app before the server answers', async () => {
    localStorage.setItem('nclex:saved_login', JSON.stringify({
      userId: 'u1', email: 's@test.com', role: 'USER', confirmedAt: new Date().toISOString(),
    }))
    let answer = () => {}
    server.use(http.get('/api/auth/me', async () => {
      await new Promise<void>((resolve) => { answer = resolve })
      return HttpResponse.json({ authenticated: true, userId: 'u1', email: 's@test.com', role: 'USER', mustChangePassword: true })
    }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      open('/guides')
      await vi.advanceTimersByTimeAsync(5_000)
      await screen.findByRole('navigation', { name: 'Main' })
      answer()
      expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
      expect(localStorage.getItem('nclex:saved_login')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['/forgot-password', 'Forgot password'],
    ['/reset-password#token=abc', 'Reset password'],
  ])('leaves an emailed link to %s usable', async (path, heading) => {
    window.location.hash = path.split('#')[1] ?? ''
    server.use(me(true))
    open(path.split('#')[0])
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Choose a new password' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  it('leaves the cancel-deletion link usable', async () => {
    window.location.hash = 'token=abc'
    server.use(me(true))
    open('/cancel-deletion')
    expect(await screen.findByRole('button', { name: 'Keep my account' })).toBeInTheDocument()
  })

  it.each(['/', '/login', '/settings', '/admin', '/progress', '/nowhere'])('opens nothing else at %s', async (path) => {
    server.use(me(true))
    open(path)
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  })

  it('signs out after a password reset, keeping its confirmation on screen', async () => {
    window.location.hash = 'token=abc'
    server.use(me(true), http.post('/api/auth/reset-password', () => HttpResponse.json({ message: 'ok' })))
    open('/reset-password')
    fireEvent.change(await screen.findByLabelText('New password'), { target: { value: 'brand-new-pass' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'brand-new-pass' } })
    fireEvent.click(screen.getByRole('button', { name: 'Reset password' }))
    expect(await screen.findByText(/Your password has been reset/)).toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()

    fireEvent.click(screen.getByRole('link', { name: 'Go to login' }))
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
  })
})
