import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest'
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import App from '../../App'
import { api } from '../../services/api'
import { contentSetup } from '../../services/content-setup'
import { setStudyDataUser } from '../../services/user-study-data'
import { attestation, browserError, creationOptions, fakePasskeySupport } from '../../test/mocks/passkeys'
import {
  authenticatorSetup, CODES, refusal, status, twoFactorStatus, wrongCode,
} from '../../test/mocks/two-factor'
import type { TwoFactorStatus } from '../../types'

vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))

let browser: ReturnType<typeof fakePasskeySupport> | undefined
let sent: Record<string, unknown[]>

const record = async (name: string, request: Request) => {
  (sent[name] ??= []).push(await request.json().catch(() => null))
}

const me = (changes: object = {}) => http.get('/api/auth/me', () => HttpResponse.json({
  authenticated: true, userId: 'u1', email: 's@test.com', role: 'USER', twoFactorSetupRequired: true, ...changes,
}))

const codesReply = http.post('/api/account/two-factor/recovery-codes', async ({ request }) => {
  await record('codes', request)
  return HttpResponse.json({ codes: CODES })
})

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  sent = {}
  browser = undefined
  vi.spyOn(contentSetup, 'needsSetup').mockReturnValue(true)
  vi.spyOn(contentSetup, 'runFullSetup').mockResolvedValue()
  server.use(
    me(),
    twoFactorStatus(),
    codesReply,
    http.get('/api/account/passkeys', () => HttpResponse.json([])),
    http.post('/api/account/two-factor/app', async ({ request }) => {
      await record('app', request)
      return HttpResponse.json(authenticatorSetup)
    }),
    http.post('/api/account/two-factor/app/confirm', async ({ request }) => {
      await record('confirm', request)
      server.use(twoFactorStatus({ appSetUpAt: '2027-01-02T10:00:00Z' }))
      return HttpResponse.json(status({ appSetUpAt: '2027-01-02T10:00:00Z' }))
    }),
    http.post('/api/account/two-factor/complete', async ({ request }) => {
      await record('complete', request)
      return HttpResponse.json(status({ setUp: true, recoveryCodesLeft: 10 }))
    }),
  )
})
afterEach(() => {
  server.resetHandlers()
  localStorage.clear()
  setStudyDataUser(null)
  browser?.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
})

const open = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
const button = (name: string) => screen.getByRole('button', { name })
const findButton = (name: string) => screen.findByRole('button', { name })
const heading = (name: string) => screen.findByRole('heading', { name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const PASSWORD = "Password, to confirm it's you"
const SETUP = 'Set up two-factor sign-in'

async function openApp() {
  open()
  await findButton('Use an authenticator app')
  type(PASSWORD, 'password123')
  fireEvent.click(button('Use an authenticator app'))
  await screen.findByLabelText('Code')
}

async function signInFromForm() {
  server.use(http.get('/api/auth/me', () => HttpResponse.json({ authenticated: false })))
  open('/login')
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 's@test.com' } })
  type('Password', 'password123')
  server.use(me())
  fireEvent.click(button('Sign in'))
  await heading(SETUP)
}

const finishCodes = async () => {
  await screen.findByText('7KQM-4XTP')
  expect(button('Continue')).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: "I've saved these codes" }))
  fireEvent.click(button('Continue'))
}

describe('two-factor setup gate', () => {
  it.each(['/', '/login', '/settings', '/admin', '/progress'])('opens nothing else at %s', async (path) => {
    localStorage.setItem('nclex:saved_login', JSON.stringify({
      userId: 'u1', email: 's@test.com', role: 'USER', confirmedAt: new Date(0).toISOString(),
    }))
    open(path)
    expect(await heading(SETUP)).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    expect(contentSetup.runFullSetup).not.toHaveBeenCalled()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()
  })

  it('comes after a temporary password, which gives it the new password', async () => {
    server.use(me({ mustChangePassword: true }), http.put('/api/account/password', () => HttpResponse.json({ message: 'ok' })))
    open()
    await heading('Choose a new password')
    type('Temporary password', 'temp-pass-123')
    type('New password', 'brand-new-pass')
    type('Confirm new password', 'brand-new-pass')
    fireEvent.click(button('Change password'))
    await findButton('Use an authenticator app')
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()
    fireEvent.click(button('Use an authenticator app'))
    await screen.findByLabelText('Code')
    expect(sent.app).toEqual([{ currentPassword: 'brand-new-pass' }])
  })

  it('takes over a running session that the server refuses', async () => {
    server.use(me({ twoFactorSetupRequired: false }), http.get('/api/stats', () =>
      refusal('TwoFactorSetupRequired', 'Set up two-factor sign-in to continue.', 403)))
    open('/guides')
    await screen.findByRole('navigation', { name: 'Main' })
    await expect(api.getStats()).rejects.toMatchObject({ status: 403 })
    expect(await heading(SETUP)).toBeInTheDocument()
    expect(localStorage.getItem('nclex:saved_login')).toBeNull()
  })

  it('can be left by logging out', async () => {
    open()
    await findButton('Use an authenticator app')
    fireEvent.click(button('Logout'))
    expect(await heading('Sign in')).toBeInTheDocument()
  })
})

describe('setting up an authenticator app', () => {
  it('goes from the QR code to the recovery codes and into the app', async () => {
    await openApp()
    expect(await screen.findByRole('img', { name: 'QR code for your authenticator app' }))
      .toHaveAttribute('src', expect.stringMatching(/^data:image\/svg\+xml/))

    server.use(http.post('/api/account/two-factor/app/confirm', () => wrongCode()))
    type('Code', '111 111')
    expect(await screen.findByRole('alert')).toHaveTextContent("That code isn't right.")
    expect(screen.getByLabelText('Code')).toHaveValue('')

    server.use(http.post('/api/account/two-factor/app/confirm', async ({ request }) => {
      await record('confirm', request)
      server.use(twoFactorStatus({ appSetUpAt: '2027-01-02T10:00:00Z' }))
      return HttpResponse.json(status({ appSetUpAt: '2027-01-02T10:00:00Z' }))
    }))
    type('Code', '418 206')
    await heading('Save your recovery codes')
    expect(sent.confirm).toEqual([{ setupId: 'setup-1', code: '418206' }])
    expect(await screen.findByText(/If you lose your phone/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Logout' })).not.toBeInTheDocument()
    expect(sent.codes).toEqual([{ currentPassword: 'password123' }])

    await finishCodes()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
    expect(sent.complete).toEqual([{ recoveryCode: '7KQM-4XTP' }])
    await waitFor(() => expect(contentSetup.runFullSetup).toHaveBeenCalled())
    expect(localStorage.getItem('nclex:saved_login')).toContain('s@test.com')
  })

  it('refuses a short code without sending it', async () => {
    await openApp()
    type('Code', '123')
    fireEvent.click(button('Continue'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the 6-digit code.')
    expect(sent.confirm).toBeUndefined()
  })

  it('offers the key in place of the QR code, and back', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await openApp()
    fireEvent.click(button("Can't scan it?"))
    expect(screen.getByRole('link', { name: 'Open my authenticator app' })).toHaveAttribute('href', authenticatorSetup.uri)
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument()
    fireEvent.click(button('Copy key'))
    expect(await screen.findByText('Key copied.')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(authenticatorSetup.secret)
    fireEvent.click(button('Copy key'))
    expect(await screen.findByText(/Couldn't copy it/)).toBeInTheDocument()
    fireEvent.click(button('Show a QR code instead'))
    expect(await screen.findByRole('img')).toBeInTheDocument()
    fireEvent.click(button('Back'))
    expect(button('Use an authenticator app')).toBeInTheDocument()
  })

  it('starts with the key on a phone', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await openApp()
    expect(screen.getByRole('link', { name: 'Open my authenticator app' })).toBeInTheDocument()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('asks again for a password that is refused', async () => {
    server.use(http.post('/api/account/two-factor/app', () => refusal('ValidationException', 'Current password is incorrect')))
    await signInFromForm()
    await findButton('Use an authenticator app')
    expect(screen.queryByLabelText(PASSWORD)).not.toBeInTheDocument()
    fireEvent.click(button('Use an authenticator app'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect')
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')
    fireEvent.click(button('Use an authenticator app'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your password first.')
  })

  it('offers no passkey after setting up right after signing in', async () => {
    browser = fakePasskeySupport()
    await signInFromForm()
    fireEvent.click(await findButton('Use an authenticator app'))
    await screen.findByLabelText('Code')
    type('Code', '418206')
    await finishCodes()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
    expect(screen.queryByText('Create a passkey for faster sign-in?')).not.toBeInTheDocument()
    expect(sent.app).toEqual([{ currentPassword: 'password123' }])
  })
})

describe('a gate that has been lifted', () => {
  it('opens the app when the site no longer requires it', async () => {
    server.use(twoFactorStatus({ required: false }))
    open()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
  })
})

describe('setting up with a passkey', () => {
  const READY: Partial<TwoFactorStatus> = { passkeyReady: true }

  beforeEach(() => {
    browser = fakePasskeySupport()
    server.use(
      http.post('/api/account/passkeys/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: creationOptions })),
      http.post('/api/account/passkeys', () => {
        server.use(twoFactorStatus(READY))
        return HttpResponse.json({ id: 'p1', label: 'Linux PC', createdAt: '2027-01-02T00:00:00Z' })
      }),
    )
  })

  const create = async () => {
    open()
    await findButton('Create a passkey')
    type(PASSWORD, 'password123')
    fireEvent.click(button('Create a passkey'))
  }

  it('goes to the recovery codes once the passkey is made', async () => {
    await create()
    expect(await screen.findByText(/If you lose your device/)).toBeInTheDocument()
    expect(sent.codes).toEqual([{ currentPassword: 'password123' }])
    await finishCodes()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
  })

  it('asks for a password first', async () => {
    open()
    fireEvent.click(await findButton('Create a passkey'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your password first.')
    expect(browser!.create).not.toHaveBeenCalled()
  })

  it('says when the prompt was closed, and why when it failed', async () => {
    browser!.create.mockRejectedValueOnce(browserError('NotAllowedError'))
    await create()
    expect(await screen.findByRole('status')).toHaveTextContent('No passkey was created.')
    browser!.create.mockRejectedValueOnce(browserError('SecurityError'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(button('Create a passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Passkeys don't work at this address.")
  })

  it('says so when the server cannot be reached', async () => {
    server.use(http.post('/api/account/passkeys/options', () => HttpResponse.error()))
    await create()
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toHaveTextContent("Can't reach the server")
  })

  it('signs in with the passkey the device already has, so that it counts', async () => {
    browser!.create.mockRejectedValue(browserError('InvalidStateError'))
    server.use(
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c2', publicKey: { challenge: 'AQID' } })),
      http.post('/api/auth/passkey/login', () => {
        server.use(twoFactorStatus(READY))
        return HttpResponse.json({ message: 'ok' })
      }),
    )
    browser!.get.mockRejectedValueOnce(browserError('NotAllowedError'))
    await create()
    expect(await screen.findByRole('status')).toHaveTextContent('No passkey was used.')
    browser!.get.mockRejectedValueOnce(browserError('SecurityError'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fireEvent.click(button('Create a passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Passkeys don't work at this address.")
    fireEvent.click(button('Create a passkey'))
    expect(await heading('Save your recovery codes')).toBeInTheDocument()
  })

  it('follows a passkey of another account to that account', async () => {
    browser!.create.mockRejectedValue(browserError('InvalidStateError'))
    server.use(
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c2', publicKey: { challenge: 'AQID' } })),
      http.post('/api/auth/passkey/login', () => {
        server.use(me({ userId: 'u2', email: 'other@test.com', twoFactorSetupRequired: false }))
        return HttpResponse.json({ message: 'ok' })
      }),
    )
    await create()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
  })

  it('shows only the app where passkeys are not supported', async () => {
    browser!.remove()
    open()
    expect(await findButton('Use an authenticator app')).not.toHaveClass('outline')
    expect(screen.queryByRole('button', { name: 'Create a passkey' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Pick one/)).not.toBeInTheDocument()
  })

  it('closes the prompt on logging out', async () => {
    let signal: AbortSignal | undefined
    browser!.create.mockImplementation((options: CredentialCreationOptions) => {
      signal = options.signal
      return new Promise(() => attestation)
    })
    await create()
    await waitFor(() => expect(signal).toBeDefined())
    fireEvent.click(button('Logout'))
    await heading('Sign in')
    expect(signal!.aborted).toBe(true)
  })
})

describe('a factor set up in an earlier visit', () => {
  beforeEach(() => {
    browser = fakePasskeySupport()
    server.use(
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c2', publicKey: { challenge: 'AQID' } })),
      http.post('/api/auth/passkey/login', () => HttpResponse.json({ message: 'ok' })),
    )
  })

  it('is not taken on trust: the choice comes first, and no codes are made', async () => {
    server.use(twoFactorStatus({ appSetUpAt: '2027-01-02T10:00:00Z' }))
    open()
    expect(await findButton('Use an authenticator app')).toBeInTheDocument()
    expect(button('Create a passkey')).toBeInTheDocument()
    expect(sent.codes).toBeUndefined()
  })

  it('is proved with the passkey, which needs the password for the codes', async () => {
    server.use(twoFactorStatus({ passkeyReady: true }))
    open()
    fireEvent.click(await findButton('Use my passkey'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your password first.')
    expect(browser!.get).not.toHaveBeenCalled()
    type(PASSWORD, 'password123')
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByText(/If you lose your device/)).toBeInTheDocument()
    expect(sent.codes).toEqual([{ currentPassword: 'password123' }])
  })

  it('can be passed over for another passkey', async () => {
    server.use(
      twoFactorStatus({ passkeyReady: true }),
      http.post('/api/account/passkeys/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: creationOptions })),
      http.post('/api/account/passkeys', () => HttpResponse.json({ id: 'p2', label: 'Linux PC', createdAt: '2027-01-02T00:00:00Z' })),
    )
    open()
    await findButton('Use my passkey')
    type(PASSWORD, 'password123')
    fireEvent.click(button('Create another passkey'))
    expect(await heading('Save your recovery codes')).toBeInTheDocument()
    expect(browser!.create).toHaveBeenCalled()
  })

  it('asks again for a password that the codes refuse', async () => {
    server.use(
      twoFactorStatus({ passkeyReady: true }),
      http.post('/api/account/two-factor/recovery-codes', () => refusal('ValidationException', 'Current password is incorrect')),
    )
    open()
    await findButton('Use my passkey')
    type(PASSWORD, 'wrong-pass')
    fireEvent.click(button('Use my passkey'))
    await screen.findByText(/then save your recovery codes/)
    expect(screen.getByRole('alert')).toHaveTextContent('Current password is incorrect')
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('')
    server.use(codesReply)
    type(PASSWORD, 'password123')
    fireEvent.click(button('Continue'))
    expect(await screen.findByText('7KQM-4XTP')).toBeInTheDocument()
    expect(sent.codes).toEqual([{ currentPassword: 'password123' }])
  })

  it('carries on after the passkey when who signed in could not be asked', async () => {
    server.use(twoFactorStatus({ passkeyReady: true }))
    open()
    await findButton('Use my passkey')
    server.use(http.get('/api/auth/me', () => refusal('Broken', 'Something broke.', 409)))
    type(PASSWORD, 'password123')
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Something broke.')
    server.use(me())
    fireEvent.click(button('Try again'))
    expect(await screen.findByText('7KQM-4XTP')).toBeInTheDocument()
  })
})

describe('recovery codes while setting up', () => {
  const reachCodes = async () => {
    await openApp()
    type('Code', '418206')
    await screen.findByText('9GXC-TM6P')
  }

  it('are made once', async () => {
    await reachCodes()
    expect(sent.codes).toHaveLength(1)
  })

  it('can be copied and downloaded', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const blobs: Blob[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => { blobs.push(blob); return 'blob:codes' })
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    await reachCodes()

    fireEvent.click(button('Copy'))
    expect(await screen.findByText('Codes copied.')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'))
    fireEvent.click(button('Copy'))
    expect(await screen.findByText(/Couldn't copy them/)).toBeInTheDocument()

    vi.useFakeTimers()
    try {
      fireEvent.click(button('Download'))
      act(() => { vi.advanceTimersByTime(1000) })
    } finally {
      vi.useRealTimers()
    }
    expect(click).toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:codes')
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as string)
      reader.readAsText(blobs[0])
    })
    expect(text).toContain(`Site: ${window.location.origin}`)
    expect(text).toMatch(/Saved: \w+ \d+, \d{4}/)
    expect(text).toContain('9GXC-TM6P')
  })

  it('stay on screen when finishing fails, and finish once for a double click', async () => {
    server.use(http.post('/api/account/two-factor/complete', () => refusal('Broken', 'Try later.', 429)))
    await reachCodes()
    await finishCodes()
    expect(await screen.findByRole('alert')).toHaveTextContent('Try later.')
    expect(screen.getByText('7KQM-4XTP')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Make new codes' })).not.toBeInTheDocument()
    server.use(http.post('/api/account/two-factor/complete', async ({ request }) => {
      await record('complete', request)
      return HttpResponse.json(status({ setUp: true }))
    }))
    fireEvent.click(button('Continue'))
    fireEvent.click(button('Continue'))
    await screen.findByText('TodayPage')
    expect(sent.complete).toHaveLength(1)
  })

  it('can be made anew when they have been replaced', async () => {
    const message = 'These recovery codes have been replaced. Make new ones and save those.'
    server.use(http.post('/api/account/two-factor/complete', () => refusal('ConflictException', message, 409)))
    await reachCodes()
    await finishCodes()
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    server.use(http.post('/api/account/two-factor/recovery-codes', () =>
      HttpResponse.json({ codes: ['NEW2-CODE', ...CODES.slice(1)] })))
    fireEvent.click(button('Make new codes'))
    expect(await screen.findByText('NEW2-CODE')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
  })

  it.each([
    ['making them', '/api/account/two-factor/recovery-codes', http.post],
    ['reading the status', '/api/account/two-factor', http.get],
  ])('can be tried again after %s failed, from the app step', async (_, path, method) => {
    await openApp()
    server.use(method(path, () => refusal('Broken', 'Not now.', 409), { once: true }))
    // The app code's answer changes the status handler, which would hide the failing one.
    server.use(http.post('/api/account/two-factor/app/confirm', () =>
      HttpResponse.json(status({ appSetUpAt: '2027-01-02T10:00:00Z' }))))
    type('Code', '418206')
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now.')
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument()
    expect(button('Logout')).toBeInTheDocument()
    fireEvent.click(button('Try again'))
    expect(await screen.findByText('7KQM-4XTP')).toBeInTheDocument()
  })

  it('open the app when setup was finished elsewhere', async () => {
    server.use(twoFactorStatus({ setUp: true }))
    open()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
  })

  it('wait for the server, with a way to try again', async () => {
    server.use(http.get('/api/account/two-factor', () => refusal('Broken', 'Something broke.', 500)))
    open()
    expect(await screen.findByRole('alert', {}, { timeout: 8000 })).toHaveTextContent('Something broke.')
    server.use(twoFactorStatus())
    fireEvent.click(button('Try again'))
    expect(await findButton('Use an authenticator app')).toBeInTheDocument()
  }, 15_000)
})

describe('the password after a temporary one', () => {
  it('is not kept when no setup follows', async () => {
    server.use(
      me({ mustChangePassword: true, twoFactorSetupRequired: false }),
      http.put('/api/account/password', () => HttpResponse.json({ message: 'ok' })),
      http.get('/api/stats', () => refusal('TwoFactorSetupRequired', 'Set up two-factor sign-in to continue.', 403)),
    )
    open('/guides')
    await heading('Choose a new password')
    type('Temporary password', 'temp-pass-123')
    type('New password', 'brand-new-pass')
    type('Confirm new password', 'brand-new-pass')
    fireEvent.click(button('Change password'))
    await screen.findByRole('navigation', { name: 'Main' })
    // Required later: by then the password has to be asked for.
    await expect(api.getStats()).rejects.toMatchObject({ status: 403 })
    await findButton('Use an authenticator app')
    expect(screen.getByLabelText(PASSWORD)).toBeInTheDocument()
  })
})
