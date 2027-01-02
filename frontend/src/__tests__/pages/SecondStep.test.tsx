import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import App from '../../App'
import { contentSetup } from '../../services/content-setup'
import { setStudyDataUser } from '../../services/user-study-data'
import { browserError, fakePasskeySupport } from '../../test/mocks/passkeys'
import { refusal, twoFactorStatus, wrongCode } from '../../test/mocks/two-factor'

vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))

let browser: ReturnType<typeof fakePasskeySupport> | undefined
let sent: unknown[]
let signedIn: boolean
let gated: boolean

const challenge = (methods: string[]) => http.post('/api/auth/login', () => HttpResponse.json(
  { message: 'One more step', email: 's@test.com', secondStep: { ticket: 't1', methods } }, { status: 202 }))

const accept = (path: string) => http.post(path, async ({ request }) => {
  sent.push(await request.json().catch(() => null))
  signedIn = true
  return HttpResponse.json({ message: 'ok' })
})

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  sent = []
  signedIn = false
  gated = false
  browser = undefined
  vi.spyOn(contentSetup, 'needsSetup').mockReturnValue(false)
  server.use(
    challenge(['APP']),
    http.get('/api/auth/me', () => HttpResponse.json(signedIn
      ? { authenticated: true, userId: 'u1', email: 's@test.com', role: 'USER', twoFactorSetupRequired: gated }
      : { authenticated: false })),
    accept('/api/auth/second-step'),
    accept('/api/auth/second-step/recovery'),
  )
})
afterEach(() => {
  server.resetHandlers()
  localStorage.clear()
  setStudyDataUser(null)
  browser?.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const button = (name: string) => screen.getByRole('button', { name })
const heading = (name: string) => screen.findByRole('heading', { name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

async function signIn() {
  render(<MemoryRouter initialEntries={['/login']}><App /></MemoryRouter>)
  await screen.findByLabelText('Email')
  type('Email', 's@test.com')
  type('Password', 'password123')
  fireEvent.click(button('Sign in'))
}

const inApp = () => screen.findByText('TodayPage')

describe('the code screen', () => {
  it('sends the code by itself once six digits are in, and opens the app', async () => {
    await signIn()
    await heading('Enter your code')
    const input = screen.getByLabelText('Code')
    expect(input).toHaveFocus()
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(screen.queryByRole('button', { name: 'Use my passkey' })).not.toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()
    type('Code', '418 206')
    await inApp()
    expect(sent).toEqual([{ ticket: 't1', code: '418206' }])
  })

  it('says a code is wrong, and does not send a short one', async () => {
    server.use(http.post('/api/auth/second-step', () => wrongCode()))
    await signIn()
    await heading('Enter your code')
    type('Code', '12')
    fireEvent.click(button('Sign in'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the 6-digit code.')
    type('Code', '123456')
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("That code isn't right."))
    expect(screen.getByLabelText('Code')).toHaveValue('')
  })

  it('goes back to the sign-in form when the step has expired', async () => {
    server.use(http.post('/api/auth/second-step', () =>
      refusal('SecondStepExpiredException', 'That took too long. Sign in again.')))
    await signIn()
    await heading('Enter your code')
    type('Code', '123456')
    await heading('Sign in')
    expect(screen.getByRole('alert')).toHaveTextContent('That took too long. Sign in again.')
    expect(screen.getByLabelText('Password')).toHaveValue('')
  })

  it('goes back to sign in on request', async () => {
    await signIn()
    await heading('Enter your code')
    fireEvent.click(button('Back to sign in'))
    expect(await heading('Sign in')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not send the code again when only the app could not be opened', async () => {
    await signIn()
    await heading('Enter your code')
    server.use(http.get('/api/auth/me', () => refusal('Broken', 'Something broke.', 500)))
    type('Code', '123456')
    expect(await screen.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent('Something broke.')
    server.use(http.get('/api/auth/me', () => HttpResponse.json(
      { authenticated: true, userId: 'u1', email: 's@test.com', role: 'USER' })))
    fireEvent.click(button('Sign in'))
    await inApp()
    expect(sent).toHaveLength(1)
  }, 15_000)

  it('says when the session did not take', async () => {
    server.use(http.post('/api/auth/second-step', () => HttpResponse.json({ message: 'ok' })))
    await signIn()
    await heading('Enter your code')
    type('Code', '123456')
    await heading('Sign in')
    expect(screen.getByRole('alert')).toHaveTextContent('Could not sign you in.')
  })

  it('comes after cancelling a deletion too', async () => {
    server.use(
      http.post('/api/auth/login', () => refusal('AccountPendingDeletionException', 'Scheduled for deletion.', 403)),
      http.post('/api/account/cancel-deletion', () => {
        server.use(challenge(['APP']))
        return HttpResponse.json({ message: 'ok' })
      }),
    )
    await signIn()
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel deletion' }))
    expect(await heading('Enter your code')).toBeInTheDocument()
  })
})

describe('recovery codes at sign-in', () => {
  it('signs in with one, and from there back to the app code', async () => {
    await signIn()
    await heading('Enter your code')
    fireEvent.click(button('Use a recovery code'))
    await heading('Use a recovery code')
    expect(screen.getByText(/No codes left\?/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Back to sign in' })).not.toBeInTheDocument()
    fireEvent.click(button('Use my authenticator app'))
    fireEvent.click(button('Use a recovery code'))
    type('Recovery code', 'r9wd hn3c')
    fireEvent.click(button('Sign in'))
    await inApp()
    expect(sent).toEqual([{ ticket: 't1', code: 'r9wd hn3c' }])
  })

  it('is the only way with no method left, and then sets up again with the password', async () => {
    server.use(challenge([]), twoFactorStatus())
    gated = true
    await signIn()
    await heading('Use a recovery code')
    expect(button('Back to sign in')).toBeInTheDocument()
    server.use(http.post('/api/auth/second-step/recovery', () =>
      refusal('WrongCodeException', "That recovery code isn't right, or has been used.")))
    type('Recovery code', 'AAAA-BBBB')
    fireEvent.click(button('Sign in'))
    expect(await screen.findByRole('alert')).toHaveTextContent('has been used')
    server.use(accept('/api/auth/second-step/recovery'))
    fireEvent.click(button('Sign in'))
    await heading('Set up two-factor sign-in')
    await screen.findByRole('button', { name: 'Use an authenticator app' })
    expect(screen.queryByLabelText("Password, to confirm it's you")).not.toBeInTheDocument()
  })
})

describe('the passkey as second step', () => {
  beforeEach(() => {
    browser = fakePasskeySupport()
    // Nothing is offered afterwards, which other tests cover.
    localStorage.setItem('passkeys:used_here', '1')
    server.use(
      challenge(['PASSKEY']),
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: { challenge: 'AQID' } })),
      accept('/api/auth/passkey/login'),
    )
  })

  it('signs in with it', async () => {
    await signIn()
    await heading('Now use your passkey')
    fireEvent.click(button('Use my passkey'))
    await inApp()
  })

  it('notes a closed prompt, and says why one failed', async () => {
    browser!.get.mockRejectedValueOnce(browserError('NotAllowedError'))
    await signIn()
    await heading('Now use your passkey')
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByRole('status')).toHaveTextContent('No passkey was used.')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    browser!.get.mockRejectedValueOnce(browserError('SecurityError'))
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Passkeys don't work at this address.")
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    fireEvent.click(button('Use my passkey'))
    expect(screen.getByRole('alert')).toHaveTextContent('requires internet')
  })

  it('goes to a recovery code and back', async () => {
    await signIn()
    await heading('Now use your passkey')
    fireEvent.click(button('Use a recovery code'))
    fireEvent.click(button('Use my passkey'))
    expect(await heading('Now use your passkey')).toBeInTheDocument()
  })

  it('is a link on the code screen when there is an app too', async () => {
    server.use(challenge(['APP', 'PASSKEY']))
    await signIn()
    await heading('Enter your code')
    fireEvent.click(button('Use my passkey'))
    await inApp()
  })

  it('offers recovery where this browser has no passkeys', async () => {
    browser!.remove()
    await signIn()
    await heading('Now use your passkey')
    expect(screen.getByText(/this browser can't use passkeys/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Use my passkey' })).not.toBeInTheDocument()
    expect(button('Use a recovery code')).toBeInTheDocument()
  })
})
