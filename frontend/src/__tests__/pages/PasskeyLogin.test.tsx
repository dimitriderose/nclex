import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import App from '../../App'
import { endSession } from '../../services/session'
import { browserError, creationOptions, fakePasskeySupport } from '../../test/mocks/passkeys'

vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({ OfflineBanner: () => null, SyncStatusIndicator: () => null }))
vi.mock('../../services/content-setup', () => ({ contentSetup: { needsSetup: () => false, runFullSetup: vi.fn() } }))

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const student = { authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' }

let signedIn: boolean
let requests: string[]
// Replies that differ from success, by path.
let failures: Record<string, () => Response>
let browser: ReturnType<typeof fakePasskeySupport>

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  signedIn = false
  requests = []
  failures = {}
  browser = fakePasskeySupport()
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    requests.push(url)
    if (failures[url]) return failures[url]()
    if (url === '/api/auth/me') return reply(signedIn ? student : { authenticated: false })
    if (url === '/api/auth/login' || url === '/api/auth/passkey/login') signedIn = true
    return reply({ ceremonyId: 'c1', publicKey: creationOptions })
  }))
})

afterEach(() => {
  browser.remove()
  vi.restoreAllMocks()
})

async function openLogin() {
  render(<MemoryRouter><App /></MemoryRouter>)
  await screen.findByPlaceholderText('Email')
}

function logInWithPassword() {
  fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'a@b.com' } })
  fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: 'Login' }))
}

const passkeyButton = () => screen.getByRole('button', { name: 'Sign in with passkey' })
const inApp = () => screen.findByText('TodayPage')
const PROMPT = 'Add a passkey for faster login?'

describe('passkey button', () => {
  it('is hidden where passkeys are not supported, and no offer follows', async () => {
    browser.remove()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => reply(url === '/api/auth/me' && signedIn ? student : {})))
    await openLogin()

    expect(screen.queryByRole('button', { name: 'Sign in with passkey' })).not.toBeInTheDocument()
    signedIn = true
    logInWithPassword()
    await inApp()
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
  })

  it.each([
    [false, Node.DOCUMENT_POSITION_FOLLOWING],
    [true, Node.DOCUMENT_POSITION_PRECEDING],
  ])('with a passkey used here (%s) is placed accordingly', async (used, position) => {
    if (used) localStorage.setItem('passkeys:used_here', '1')
    await openLogin()

    expect(screen.getByPlaceholderText('Email').compareDocumentPosition(passkeyButton()) & position).toBeTruthy()
    expect(passkeyButton().classList.contains('passkey-secondary')).toBe(!used)
  })

  it('signs in without a password and without an offer', async () => {
    await openLogin()

    fireEvent.click(passkeyButton())

    await inApp()
    expect(requests.slice(1)).toEqual(['/api/auth/passkey/options', '/api/auth/passkey/login', '/api/auth/me'])
    expect(localStorage.getItem('passkeys:used_here')).toBe('1')
  })

  it('says nothing when the student cancels', async () => {
    browser.get.mockRejectedValue(browserError('NotAllowedError'))
    await openLogin()

    fireEvent.click(passkeyButton())

    await waitFor(() => expect(passkeyButton()).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each([
    [reply({ message: 'x' }, 401), 'Could not sign in with that passkey.'],
    [reply({ error: 'RateLimitException', message: 'Try again later.' }, 429), 'Try again later.'],
    [reply({ error: 'AccountDeactivatedException', message: 'Deactivated.' }, 403), 'Deactivated.'],
    [
      reply({ error: 'AccountPendingDeletionException', message: 'Scheduled.' }, 403),
      'Scheduled. To cancel the deletion, sign in with your email and password.',
    ],
  ])('reports a refusal (%#)', async (response, message) => {
    failures['/api/auth/passkey/login'] = () => response
    await openLogin()

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    // It needs typed credentials, which there are none of.
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  it('reports a browser failure', async () => {
    browser.get.mockRejectedValue(browserError('SecurityError'))
    await openLogin()

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not sign in with that passkey. Please try again or use your password.',
    )
  })

  it('says that it needs the internet', async () => {
    await openLogin()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    fireEvent.click(passkeyButton())

    expect(screen.getByRole('alert')).toHaveTextContent('Passkey login requires internet. Please connect to sign in.')
    expect(requests).toEqual(['/api/auth/me'])
  })

  it('says so too when the connection drops part way', async () => {
    await openLogin()
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    browser.get.mockImplementation(async () => {
      online.mockReturnValue(false)
      throw new TypeError('Failed to fetch')
    })

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('Passkey login requires internet.')
  })
})

describe('offer after a password login', () => {
  it('adds a passkey with the password just typed, then opens the app', async () => {
    await openLogin()
    logInWithPassword()
    expect(await screen.findByText(PROMPT)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add passkey' }))

    await inApp()
    expect(requests.slice(1)).toEqual([
      '/api/auth/login', '/api/auth/me', '/api/account/passkeys/options', '/api/account/passkeys',
    ])
    expect(Object.keys(localStorage).map((key) => localStorage.getItem(key)).join()).not.toContain('password123')
  })

  it('is not repeated after "Not now"', async () => {
    await openLogin()
    logInWithPassword()

    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))

    await inApp()
    expect(localStorage.getItem('passkeys:prompt_dismissed')).toBe('1')
  })

  it('is not made where a passkey has been used', async () => {
    localStorage.setItem('passkeys:used_here', '1')
    await openLogin()
    logInWithPassword()

    await inApp()
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
  })

  it('lets the student go on after a failure', async () => {
    failures['/api/account/passkeys/options'] = () => reply({ message: 'Too many password attempts.' }, 429)
    await openLogin()
    logInWithPassword()

    fireEvent.click(await screen.findByRole('button', { name: 'Add passkey' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many password attempts.')
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    await inApp()
  })

  it('lets the student go on while the passkey sheet is still open', async () => {
    let finish: (value: unknown) => void = () => {}
    browser.create.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await openLogin()
    logInWithPassword()
    fireEvent.click(await screen.findByRole('button', { name: 'Add passkey' }))
    await waitFor(() => expect(browser.create).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await inApp()
    finish({ type: 'public-key', rawId: new ArrayBuffer(1), response: { clientDataJSON: new ArrayBuffer(1), attestationObject: new ArrayBuffer(1) } })
    await waitFor(() => expect(requests).toContain('/api/account/passkeys'))
  })
  it('counts the student as signed in before they answer', async () => {
    await openLogin()
    logInWithPassword()

    expect(await screen.findByText(PROMPT)).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('nclex:saved_login')!)).toMatchObject({ userId: 'u1' })
  })

  it('does not show the login form on Back', async () => {
    function Back() {
      const navigate = useNavigate()
      return <button onClick={() => navigate(-1)}>Back</button>
    }
    render(<MemoryRouter initialEntries={['/forgot-password', '/login']} initialIndex={1}><App /><Back /></MemoryRouter>)
    await screen.findByPlaceholderText('Email')
    logInWithPassword()
    await screen.findByText(PROMPT)

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    expect(screen.getByText(PROMPT)).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })

  it('goes when the session ends, and does not return with a passkey sign-in', async () => {
    await openLogin()
    logInWithPassword()
    await screen.findByText(PROMPT)

    act(() => endSession())
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()

    fireEvent.click(passkeyButton())
    await inApp()
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
  })
})
