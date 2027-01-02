import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import App from '../../App'
import { endSession } from '../../services/session'
import { browserError, creationOptions, fakeExtension, fakePasskeySupport } from '../../test/mocks/passkeys'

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
    // The sign-in page's question about sign-up links, not counted here.
    if (url === '/api/auth/signup') return reply({ linkRequired: false })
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
  await screen.findByLabelText('Email')
}

function logInWithPassword() {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

const passkeyButton = () => screen.getByRole('button', { name: 'Sign in with a passkey' })
const inApp = () => screen.findByText('TodayPage')
const PROMPT = 'Create a passkey for faster sign-in?'
const createButton = () => screen.getByRole('button', { name: 'Create a passkey' })

describe('passkey button', () => {
  it('opens no other prompt once the page has gone, when an extension is then cancelled', async () => {
    const extension = fakeExtension(browser)
    let cancel: (err: Error) => void = () => {}
    extension.get.mockReturnValue(new Promise((_, reject) => { cancel = reject }))
    await openLogin()
    fireEvent.click(passkeyButton())
    await waitFor(() => expect(extension.get).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('link', { name: 'Forgot password?' }))
    await act(async () => cancel(new Error('Something went wrong.')))

    expect(browser.get).not.toHaveBeenCalled()
  })

  it('is hidden where passkeys are not supported, and no offer follows', async () => {
    browser.remove()
    vi.stubGlobal('fetch', vi.fn(async (url: string) => reply(url === '/api/auth/me' && signedIn ? student : {})))
    await openLogin()

    expect(screen.queryByRole('button', { name: 'Sign in with a passkey' })).not.toBeInTheDocument()
    expect(screen.queryByText('or')).not.toBeInTheDocument()
    signedIn = true
    logInWithPassword()
    await inApp()
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
  })

  it.each([false, true])('has the same place and look, with a passkey used here (%s) or not', async (used) => {
    if (used) localStorage.setItem('passkeys:used_here', '1')
    await openLogin()

    const forgot = screen.getByRole('link', { name: 'Forgot password?' })
    expect(forgot.compareDocumentPosition(passkeyButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(passkeyButton()).toHaveClass('outline')
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toHaveClass('outline')
  })

  it('signs in without a password and without an offer', async () => {
    await openLogin()

    fireEvent.click(passkeyButton())

    await inApp()
    expect(requests.slice(1)).toEqual(['/api/auth/passkey/options', '/api/auth/passkey/login', '/api/auth/me'])
    expect(localStorage.getItem('passkeys:used_here')).toBe('1')
  })

  it.each(['NotAllowedError', 'AbortError'])('notes a cancelled prompt (%s) without calling it an error', async (name) => {
    browser.get.mockRejectedValueOnce(browserError(name))
    await openLogin()

    fireEvent.click(passkeyButton())

    const note = await screen.findByRole('status')
    expect(note).toHaveTextContent('No passkey was used. Try again, or sign in with your password.')
    expect(note).toHaveClass('auth-note')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it.each([
    [reply({ message: 'x' }, 401), 'Could not sign in with that passkey.'],
    [reply({ error: 'RateLimitException', message: 'Try again later.' }, 429), 'Try again later.'],
    [reply({ error: 'AccountDeactivatedException', message: 'Deactivated.' }, 403), 'Deactivated.'],
    [
      reply({ error: 'AccountPendingDeletionException', message: 'Scheduled.' }, 403),
      'Scheduled. To cancel the deletion, sign in with your email and password.',
    ],
    [reply({ error: 'UnknownPasskeyException', message: 'That passkey is no longer on your account.' }, 401), 'no longer on your account'],
  ])('reports a refusal (%#)', async (response, message) => {
    failures['/api/auth/passkey/login'] = () => response
    await openLogin()

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    // It needs typed credentials, which there are none of.
    expect(screen.queryByRole('button', { name: 'Cancel deletion' })).not.toBeInTheDocument()
  })

  it.each([
    [browserError('SecurityError'), "Passkeys don't work at this address. Open the app at its usual address and try again."],
    [browserError('NotReadableError'), 'Could not sign in with that passkey (NotReadableError). Please try again or use your password.'],
    [new TypeError('Failed to fetch'), 'Could not sign in with that passkey. Please try again or use your password.'],
  ])('reports a browser failure and logs why (%s)', async (error, message) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    browser.get.mockRejectedValue(error)
    await openLogin()

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(logged).toHaveBeenCalledWith('Passkey sign-in failed:', error.name, error.message)
  })

  it('blames a password manager that stopped the sign-in', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    browser.get.mockRejectedValue(new Error('Something went wrong.'))
    await openLogin()

    fireEvent.click(passkeyButton())

    expect(await screen.findByRole('alert')).toHaveTextContent('A password manager extension, such as Bitwarden, stopped the passkey.')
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
  it('creates a passkey with the password just typed, says so, then opens the app', async () => {
    await openLogin()
    logInWithPassword()
    expect(await screen.findByText(PROMPT)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create a passkey' }))

    const heading = await screen.findByRole('heading', { name: 'Passkey created' })
    expect(heading).toHaveFocus()
    expect(screen.getByText(/choose "Sign in with a passkey"\. You can manage your passkeys in Settings/)).toBeInTheDocument()
    expect(browser.create.mock.calls[0][0].publicKey.authenticatorSelection).toEqual({ authenticatorAttachment: 'platform' })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await inApp()
    expect(requests.slice(1)).toEqual([
      '/api/auth/login', '/api/auth/me', '/api/account/passkeys', '/api/account/passkeys/options', '/api/account/passkeys',
    ])
    expect(Object.keys(localStorage).map((key) => localStorage.getItem(key)).join()).not.toContain('password123')
  })

  it.each([
    ['says no', () => browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable!.mockResolvedValue(false)],
    ['fails', () => browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable!.mockRejectedValue(new Error('no'))],
    ['is missing', () => delete browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable],
  ])('is not made where the check for a built-in authenticator %s', async (_, arrange) => {
    arrange()
    await openLogin()
    logInWithPassword()

    await inApp()
    expect(screen.queryByText(PROMPT)).not.toBeInTheDocument()
  })

  it('does not show the app while the device is still being checked', async () => {
    let answer: (value: boolean) => void = () => {}
    browser.publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable!
      .mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve }))
    await openLogin()
    logInWithPassword()
    await waitFor(() => expect(requests).toContain('/api/auth/me'))
    await act(async () => {})
    expect(screen.queryByText('TodayPage')).not.toBeInTheDocument()

    answer(true)
    expect(await screen.findByText(PROMPT)).toBeInTheDocument()
  })

  it('does not wait long for the list of names', async () => {
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((url, init) =>
      url === '/api/account/passkeys' && !init?.method ? new Promise(() => {}) : answer(url, init))
    await openLogin()
    logInWithPassword()

    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))

    expect(await screen.findByRole('heading', { name: 'Passkey created' }, { timeout: 3000 })).toBeInTheDocument()
  })

  it('says when a prompt was cancelled, and can be tried again', async () => {
    browser.create.mockRejectedValueOnce(browserError('NotAllowedError'))
    await openLogin()
    logInWithPassword()

    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'No passkey was created. Try again, or create one later in Settings.',
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.click(createButton())
    expect(await screen.findByRole('heading', { name: 'Passkey created' })).toBeInTheDocument()
  })

  it('offers only to continue when the device already has one', async () => {
    browser.create.mockRejectedValue(browserError('InvalidStateError'))
    await openLogin()
    logInWithPassword()

    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))

    expect(await screen.findByText('This device already has a passkey for your account.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'You already have a passkey' })).toHaveFocus()
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Continue'])
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await inApp()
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

    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many password attempts.')
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    await inApp()
  })

  it('lets the student go on while the passkey sheet is still open', async () => {
    let finish: (value: unknown) => void = () => {}
    browser.create.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    await openLogin()
    logInWithPassword()
    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))
    await waitFor(() => expect(browser.create).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await inApp()
    finish({ type: 'public-key', rawId: new ArrayBuffer(1), response: { clientDataJSON: new ArrayBuffer(1), attestationObject: new ArrayBuffer(1) } })
    await waitFor(() => expect(requests.filter((url) => url === '/api/account/passkeys')).toHaveLength(2))
    await act(async () => {})
    expect(screen.queryByText('Passkey created')).not.toBeInTheDocument()
    expect(screen.getByText('TodayPage')).toBeInTheDocument()
  })

  it('opens no other prompt after "Not now", when an extension is then cancelled', async () => {
    const extension = fakeExtension(browser)
    let cancel: (err: Error) => void = () => {}
    extension.create.mockReturnValue(new Promise((_, reject) => { cancel = reject }))
    await openLogin()
    logInWithPassword()
    fireEvent.click(await screen.findByRole('button', { name: 'Create a passkey' }))
    await waitFor(() => expect(extension.create).toHaveBeenCalled())

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    await inApp()
    await act(async () => cancel(new Error('Something went wrong.')))

    expect(browser.create).not.toHaveBeenCalled()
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
    await screen.findByLabelText('Email')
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
