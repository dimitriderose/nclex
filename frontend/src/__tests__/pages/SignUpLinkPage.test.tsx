import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { StrictMode } from 'react'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LoginPage } from '../../pages/LoginPage'
import { isLogoutPending, setLogoutPending } from '../../services/session'
import { assertion, fakePasskeySupport } from '../../test/mocks/passkeys'

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const LINK_LINE = 'New accounts need a sign-up link from whoever runs this app.'
const WAITING = 'Your account is waiting for approval'
const refused = (error: string, message: string) => () => reply({ error, message }, 403)

let linkRequired: boolean
let bodies: Record<string, unknown>
let replies: Record<string, () => Response>
const onLogin = vi.fn()

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  onLogin.mockReset()
  linkRequired = true
  bodies = {}
  replies = {
    '/api/auth/register': () => reply({ message: 'waiting', waitingForApproval: true }, 202),
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.body) bodies[url] = JSON.parse(init.body as string)
    if (url === '/api/auth/signup') return reply({ linkRequired })
    return replies[url]?.() ?? reply({ authenticated: false })
  }))
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
})

const open = (hash = '') => {
  window.history.replaceState(null, '', `/login${hash}`)
  return render(
    <StrictMode><MemoryRouter><LoginPage onLogin={onLogin} sessionEnded={false} /></MemoryRouter></StrictMode>,
  )
}
const heading = (name: string) => screen.findByRole('heading', { level: 2, name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const fill = () => {
  type('Email', 'new@test.com')
  type('Password', 'password123')
}
const createAccount = () => {
  fill()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
}
const signIn = () => {
  fill()
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('signing up with a private link', () => {
  it('offers no account creation without the link, and says why', async () => {
    open()
    expect(await screen.findByText(LINK_LINE)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create an account' })).not.toBeInTheDocument()
  })

  it('offers it as before where no link is needed', async () => {
    linkRequired = false
    open()
    expect(await screen.findByRole('button', { name: 'Create an account' })).toBeInTheDocument()
    expect(screen.queryByText(LINK_LINE)).not.toBeInTheDocument()
  })

  it('leaves the choice to the server when it cannot ask', async () => {
    replies['/api/auth/signup'] = () => reply({}, 404)
    vi.mocked(fetch).mockImplementation(async (url) => replies[url as string]?.() ?? reply({}))
    open()
    expect(await screen.findByRole('button', { name: 'Create an account' })).toBeInTheDocument()
  })

  it('opens on the create form, keeps the code over a reload, and sends it', async () => {
    const first = open('#signup=s3cret')
    await heading('Create your account')
    // Out of the address bar, and not shown.
    expect(window.location.hash).toBe('')
    expect(screen.queryByDisplayValue('s3cret')).not.toBeInTheDocument()
    first.unmount()

    open()
    await heading('Create your account')
    createAccount()

    const waiting = await heading(WAITING)
    await waitFor(() => expect(waiting).toHaveFocus())
    expect(bodies['/api/auth/register']).toMatchObject({ email: 'new@test.com', signUpCode: 's3cret' })
    expect(onLogin).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('nclex:signup_code')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }))
    await heading('Sign in')
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(await screen.findByText(LINK_LINE)).toBeInTheDocument()
  })

  it('takes a link opened while the page is up, and can switch between the forms', async () => {
    open()
    await screen.findByText(LINK_LINE)
    window.history.replaceState(null, '', '/login#signup=abc')
    act(() => { window.dispatchEvent(new HashChangeEvent('hashchange')) })
    await heading('Create your account')

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    await heading('Create your account')
  })

  it('keeps the code in the address where storage is blocked', async () => {
    const blocked = () => { throw new Error('blocked') }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked)
    open('#signup=abc')
    await heading('Create your account')
    expect(window.location.hash).toBe('#signup=abc')

    createAccount()
    await heading(WAITING)
    expect(window.location.hash).toBe('')
  })

  it('says that an old link no longer works, and forgets it', async () => {
    const message = 'This sign-up link no longer works. Ask whoever runs the app for a new one.'
    replies['/api/auth/register'] = refused('SignUpLinkException', message)
    open('#signup=old')
    await heading('Create your account')
    createAccount()

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    await heading('Sign in')
    expect(screen.getByText(LINK_LINE)).toBeInTheDocument()
    expect(sessionStorage.getItem('nclex:signup_code')).toBeNull()
  })

  // A 202 signs nobody in, so a logout that has yet to reach the server must still be sent.
  it('leaves an unsent logout pending after a sign-up that waits', async () => {
    open('#signup=abc')
    await heading('Create your account')
    setLogoutPending(true)
    createAccount()
    await heading(WAITING)
    expect(isLogoutPending()).toBe(true)
  })

  it('forgets the code once an existing account signs in with its password', async () => {
    replies['/api/auth/login'] = () => reply({ message: 'ok' })
    replies['/api/auth/me'] = () => reply({ authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' })
    open('#signup=abc')
    await heading('Create your account')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    signIn()
    await waitFor(() => expect(onLogin).toHaveBeenCalled())
    expect(sessionStorage.getItem('nclex:signup_code')).toBeNull()
  })

  it('and with a passkey', async () => {
    const browser = fakePasskeySupport()
    browser.get.mockResolvedValue(assertion)
    replies['/api/auth/passkey/options'] = () => reply({ ceremonyId: 'c1', publicKey: { challenge: 'AQID', rpId: 'localhost' } })
    replies['/api/auth/passkey/login'] = () => reply({ message: 'ok' })
    replies['/api/auth/me'] = () => reply({ authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' })
    open('#signup=abc')
    await heading('Create your account')
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }))
    await waitFor(() => expect(onLogin).toHaveBeenCalled())
    expect(sessionStorage.getItem('nclex:signup_code')).toBeNull()
    browser.remove()
  })

  it('shows the waiting screen to a waiting account that signs in', async () => {
    replies['/api/auth/login'] = refused('AccountAwaitingApprovalException', 'Your account is waiting for approval.')
    open()
    await screen.findByText(LINK_LINE)
    signIn()
    await heading(WAITING)
    expect(onLogin).not.toHaveBeenCalled()
  })

  it('shows it for a passkey too', async () => {
    const browser = fakePasskeySupport()
    browser.get.mockResolvedValue(assertion)
    replies['/api/auth/passkey/options'] = () => reply({ ceremonyId: 'c1', publicKey: { challenge: 'AQID', rpId: 'localhost' } })
    replies['/api/auth/passkey/login'] = refused('AccountAwaitingApprovalException', 'Your account is waiting for approval.')
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }))
    await heading(WAITING)
    expect(onLogin).not.toHaveBeenCalled()
    browser.remove()
  })
})
