import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { browserError, creationOptions, fakePasskeySupport } from '../../test/mocks/passkeys'
import App from '../../App'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({ OfflineBanner: () => null, SyncStatusIndicator: () => null }))
vi.mock('../../services/content-setup', () => ({ contentSetup: { needsSetup: () => false, runFullSetup: vi.fn() } }))

const DOWN = "Can't reach the server right now. Please wait a moment and try again."
const me = { authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' }

// What nginx answers while the backend is down.
const badGateway = () => new HttpResponse('<html><h1>502 Bad Gateway</h1></html>', {
  status: 502, headers: { 'Content-Type': 'text/html' },
})
const OUTAGES = [
  ['a 502 page', badGateway],
  ['no connection', () => HttpResponse.error()],
  ['the service worker says offline', () => HttpResponse.json({ error: 'offline', message: 'You are offline' }, { status: 503 })],
] as const

let browser: ReturnType<typeof fakePasskeySupport>
let signedIn: boolean

const serverUp = () => server.use(
  http.get('/api/auth/me', () => HttpResponse.json(signedIn ? me : { authenticated: false })),
  http.post('/api/auth/login', () => { signedIn = true; return HttpResponse.json({}) }),
  http.post('/api/auth/register', () => { signedIn = true; return HttpResponse.json({}) }),
  http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: creationOptions })),
  http.post('/api/auth/passkey/login', () => { signedIn = true; return HttpResponse.json({}) }),
)
const serverDown = (answer: () => Response) => server.use(http.all('/api/*', answer))

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  signedIn = false
  browser = fakePasskeySupport()
  localStorage.setItem('passkeys:used_here', '1')
  serverUp()
})
afterEach(() => {
  server.resetHandlers()
  browser.remove()
  vi.restoreAllMocks()
})

async function openApp() {
  render(<MemoryRouter><App /></MemoryRouter>)
  // Startup retries for some seconds before giving up.
  await screen.findByLabelText('Email', {}, { timeout: 5000 })
}

function submit(button = 'Sign in') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: button }))
}

const tickAge = () => fireEvent.click(screen.getByLabelText("I'm 18 or older"))
const passkeyButton = () => screen.getByRole('button', { name: 'Sign in with a passkey' })
const inApp = () => screen.findByText('TodayPage')
const alert = () => screen.findByRole('alert')

describe('signing in while the server is down', () => {
  it.each(OUTAGES)('says so, keeps the form, and works once it is back: %s', async (_name, answer) => {
    await openApp()
    serverDown(answer)
    submit()

    expect(await alert()).toHaveTextContent(DOWN)
    expect(screen.getByLabelText('Email')).toHaveValue('a@b.com')
    expect(screen.getByLabelText('Password')).toHaveValue('password123')
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()

    server.resetHandlers()
    serverUp()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await inApp()
  })

  it('says so when registering', async () => {
    await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    serverDown(badGateway)
    tickAge()
    submit('Create account')

    expect(await alert()).toHaveTextContent(DOWN)
    server.resetHandlers()
    serverUp()
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
    await inApp()
  })

  it('offers sign-in when the server goes down just after registering', async () => {
    await openApp()
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    server.use(http.get('/api/auth/me', badGateway))
    tickAge()
    submit('Create account')

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(/^Your account was created/)
    server.resetHandlers()
    serverUp()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await inApp()
  }, 10_000)

  it('says so when the server goes down between the login and the check', async () => {
    await openApp()
    server.use(http.get('/api/auth/me', badGateway))
    submit()

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(DOWN)
  }, 10_000)

  it.each(['options', 'login'])('says so for a passkey, when %s fails', async (step) => {
    await openApp()
    server.use(http.post(`/api/auth/passkey/${step}`, () => HttpResponse.error()))
    fireEvent.click(passkeyButton())

    expect(await alert()).toHaveTextContent(DOWN)
    expect(passkeyButton()).toBeEnabled()
    server.resetHandlers()
    serverUp()
    fireEvent.click(passkeyButton())
    await inApp()
  })

  it('says so for a passkey, when the server goes down before the check', async () => {
    await openApp()
    server.use(http.get('/api/auth/me', badGateway))
    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent(DOWN)
  }, 10_000)

  it('keeps the message the server sent with a 500', async () => {
    await openApp()
    server.use(http.post('/api/auth/login', () =>
      HttpResponse.json({ message: 'An unexpected error occurred' }, { status: 500 })))
    submit()

    expect(await alert()).toHaveTextContent('An unexpected error occurred')
  })
})

describe('starting while the server is down', () => {
  it.each(OUTAGES)('says so on the login page until a sign-in is tried: %s', async (_name, answer) => {
    serverDown(answer)
    await openApp()

    const note = screen.getByRole('status')
    expect(note).toHaveTextContent(DOWN)
    expect(note).toHaveClass('auth-note')

    server.resetHandlers()
    serverUp()
    submit()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await inApp()
  }, 10_000)

  it('clears the note when a passkey is tried', async () => {
    serverDown(badGateway)
    await openApp()
    server.resetHandlers()
    serverUp()
    browser.get.mockRejectedValue(browserError('NotAllowedError'))

    fireEvent.click(passkeyButton())

    expect(screen.queryByText(DOWN)).not.toBeInTheDocument()
  }, 10_000)

  it.each([
    ['the login cannot be renewed', () => server.use(
      http.get('/api/auth/me', () => HttpResponse.json({ authenticated: false, renewable: true })),
      http.post('/api/auth/refresh', badGateway),
    )],
    ['a logout has yet to arrive', () => {
      localStorage.setItem('nclex:logout_pending', '1')
      serverDown(badGateway)
    }],
  ])('says so too when %s', async (_name, arrange) => {
    arrange()
    await openApp()

    expect(screen.getByRole('status')).toHaveTextContent(DOWN)
  }, 10_000)

  it.each([
    ['nobody is signed in', () => {}],
    ['the server refuses', () => server.use(
      http.get('/api/auth/me', () => HttpResponse.json({ message: 'Slow down' }, { status: 429 })))],
  ])('says nothing when the server answered that %s', async (_name, arrange) => {
    arrange()
    await openApp()

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('opens with a saved login when the server gives 502', async () => {
    localStorage.setItem('nclex:saved_login', JSON.stringify({ ...me, confirmedAt: new Date().toISOString() }))
    serverDown(badGateway)
    render(<MemoryRouter><App /></MemoryRouter>)

    expect(await screen.findByText('TodayPage', {}, { timeout: 5000 })).toBeInTheDocument()
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument()
  }, 10_000)
})
