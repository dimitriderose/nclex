import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { SettingsPage } from '../../pages/SettingsPage'
import { fakePasskeySupport, browserError, creationOptions } from '../../test/mocks/passkeys'
import { onSessionEnded } from '../../services/session'
import { PrivacyPage } from '../../pages/PrivacyPage'
import {
  authenticatorSetup, CODES, refusal, status, twoFactorStatus, wrongCode,
} from '../../test/mocks/two-factor'

const user = { authenticated: true as const, userId: 'u1', email: 's@test.com', role: 'USER' }

beforeAll(() => server.listen())
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  localStorage.clear()
  vi.restoreAllMocks()
})

function open(...handlers: Parameters<typeof server.use>) {
  // The first handler that matches answers, so a test's own go first.
  server.use(
    ...handlers,
    twoFactorStatus({ setUp: true, appSetUpAt: '2027-01-02T12:00:00Z', recoveryCodesLeft: 8 }),
    http.get('/api/study-plan', () => HttpResponse.json({ examDate: null, dailyStudyMinutes: 30 })),
    http.get('/api/account/passkeys', () => HttpResponse.json([])),
  )
  render(
    <MemoryRouter>
      <SettingsPage user={user} onUserChanged={() => {}} onAccountDeleted={() => {}} />
    </MemoryRouter>
  )
}

const button = (name: string) => screen.getByRole('button', { name })
const findButton = (name: string) => screen.findByRole('button', { name })
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const PASSWORD = "Password, to confirm it's you"

describe('two-factor settings', () => {
  it('shows what is set up', async () => {
    open()
    expect(await screen.findByText('Set up Jan 2, 2027')).toBeInTheDocument()
    expect(screen.getByText('8 of 10 left')).toBeInTheDocument()
    expect(screen.getByText(/enter a code from your authenticator app/)).toBeInTheDocument()
  })

  it('changes the phone after the password and a code from the new app', async () => {
    const sent: unknown[] = []
    open(
      http.post('/api/account/two-factor/app', async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json(authenticatorSetup)
      }),
      http.post('/api/account/two-factor/app/confirm', () => wrongCode()),
    )
    fireEvent.click(await findButton('Change phone'))
    type(PASSWORD, 'password123')
    fireEvent.click(button('Continue'))
    await screen.findByLabelText('Code')
    expect(sent).toEqual([{ currentPassword: 'password123' }])
    type('Code', '000000')
    expect(await screen.findByRole('alert')).toHaveTextContent("That code isn't right.")

    server.use(http.post('/api/account/two-factor/app/confirm', () => HttpResponse.json(
      status({ setUp: true, appSetUpAt: '2027-01-05T12:00:00Z', recoveryCodesLeft: 8 }))))
    type('Code', '111111')
    expect(await screen.findByText('Set up Jan 5, 2027')).toBeInTheDocument()
    expect(screen.getByText(/Authenticator app set up\./)).toBeInTheDocument()
  })

  it('says why the password is refused, and can be cancelled at either step', async () => {
    open(http.post('/api/account/two-factor/app', () => refusal('BadRequest', 'Current password is incorrect')))
    fireEvent.click(await findButton('Change phone'))
    type(PASSWORD, 'wrong-pass')
    fireEvent.click(button('Continue'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect')
    server.use(http.post('/api/account/two-factor/app', () => HttpResponse.json(authenticatorSetup)))
    fireEvent.click(button('Continue'))
    await screen.findByLabelText('Code')
    fireEvent.click(button('Cancel'))
    expect(button('Change phone')).toBeInTheDocument()
  })

  it('says when only recovery codes are left', async () => {
    open(twoFactorStatus({ setUp: true, recoveryCodesLeft: 4 }))
    expect(await screen.findByText(/You only have recovery codes left\. Set up an authenticator app or create a passkey\./))
      .toBeInTheDocument()
  })

  it('offers to set up an app for a student with only a passkey', async () => {
    open(twoFactorStatus({ setUp: true, passkeyReady: true, recoveryCodesLeft: 10 }))
    expect(await findButton('Set up')).toBeInTheDocument()
    expect(screen.getByText('Not set up')).toBeInTheDocument()
  })

  it('shows new codes once, keeping other rows shut until they are saved', async () => {
    const sent: unknown[] = []
    open(http.post('/api/account/two-factor/recovery-codes', async ({ request }) => {
      sent.push(await request.json())
      return HttpResponse.json({ codes: CODES })
    }))
    fireEvent.click(await findButton('Get new codes'))
    type(PASSWORD, 'password123')
    fireEvent.click(button('Continue'))
    expect(await screen.findByText('7KQM-4XTP')).toBeInTheDocument()
    expect(sent).toEqual([{ currentPassword: 'password123' }])
    await waitFor(() => expect(button('Change phone')).toBeDisabled())
    fireEvent.click(screen.getByRole('checkbox', { name: "I've saved these codes" }))
    fireEvent.click(button('Done'))
    expect(await screen.findByText('10 of 10 left')).toBeInTheDocument()
    expect(screen.getByText(/The old ones no longer work/)).toBeInTheDocument()
    expect(button('Change phone')).toBeEnabled()
  })

  it('says the old codes may be gone when making new ones gets no answer, and reads the status again', async () => {
    open(http.post('/api/account/two-factor/recovery-codes', () => HttpResponse.error()))
    fireEvent.click(await findButton('Get new codes'))
    server.use(twoFactorStatus({ setUp: true, appSetUpAt: '2027-01-02T12:00:00Z', recoveryCodesLeft: 10 }))
    type(PASSWORD, 'password123')
    fireEvent.click(button('Continue'))
    expect(await screen.findByText(/We couldn't tell whether your new codes were made\./)).toHaveTextContent(
      'Your old codes may have stopped working, so get new ones.')
    server.use(http.post('/api/account/two-factor/recovery-codes', () => refusal('Broken', 'Not now.', 409)))
    fireEvent.click(button('Cancel'))
    expect(await screen.findByText('10 of 10 left')).toBeInTheDocument()
  })

  it('says when it could not be loaded', async () => {
    open(http.get('/api/account/two-factor', () => refusal('Broken', 'Something broke.', 409)))
    expect(await screen.findByText('Something broke.')).toBeInTheDocument()
  })

  it("keeps the last passkey that is the only second step, with the server's reason", async () => {
    const message = 'This is your only second step. Set up an authenticator app or create another passkey first.'
    open(
      http.get('/api/account/passkeys', () => HttpResponse.json(
        [{ id: 'p1', label: 'Phone', createdAt: '2027-01-02T00:00:00Z', lastUsedAt: null }])),
      http.delete('/api/account/passkeys/p1', () => refusal('Conflict', message, 409)),
    )
    fireEvent.click(await findButton('Delete Phone'))
    fireEvent.click(button('Delete passkey'))
    expect(await screen.findByText(message)).toBeInTheDocument()
  })
})

describe('turning it off', () => {
  const optional = { setUp: true, required: false, appSetUpAt: '2027-01-02T12:00:00Z', recoveryCodesLeft: 8 }

  it('is not offered where it is required', async () => {
    open()
    expect(await screen.findByText(/Required by whoever runs this app\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Turn off' })).not.toBeInTheDocument()
  })

  it('takes the second step, here a recovery code', async () => {
    const sent: unknown[] = []
    open(
      twoFactorStatus(optional),
      http.post('/api/account/two-factor/turn-off', () =>
        refusal('WrongCodeException', "That recovery code isn't right, or has been used.")),
    )
    fireEvent.click(await findButton('Turn off'))
    expect(screen.getByText(/only your password is needed to sign in/)).toBeInTheDocument()
    fireEvent.click(button('Cancel'))
    fireEvent.click(button('Turn off'))
    fireEvent.click(button('Turn off'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the 6-digit code.')
    fireEvent.click(button('Use a recovery code'))
    fireEvent.click(button('Use my authenticator app'))
    fireEvent.click(button('Use a recovery code'))
    type('Recovery code', 'R9WD-HN3C')
    fireEvent.click(button('Turn off'))
    expect(await screen.findByRole('alert')).toHaveTextContent('has been used')

    server.use(http.post('/api/account/two-factor/turn-off', async ({ request }) => {
      sent.push(await request.json())
      return HttpResponse.json(status({ required: false }))
    }))
    fireEvent.click(button('Turn off'))
    expect(await screen.findByText('Two-factor sign-in is off.')).toBeInTheDocument()
    expect(sent).toEqual([{ recoveryCode: 'R9WD-HN3C' }])
    expect(button('Turn on')).toBeInTheDocument()
    expect(screen.getByText(/so a stolen password isn't enough/)).toBeInTheDocument()
  })

  it('notes a closed passkey prompt, and says why one failed', async () => {
    const browser = fakePasskeySupport()
    browser.get.mockRejectedValueOnce(browserError('NotAllowedError'))
    open(
      twoFactorStatus({ setUp: true, required: false, passkeyReady: true }),
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: { challenge: 'AQID' } })),
      http.post('/api/account/two-factor/turn-off', () => refusal('WrongCodeException', "That passkey didn't work. Try again.")),
    )
    fireEvent.click(await findButton('Turn off'))
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument()
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByText('No passkey was used. Try again.')).toBeInTheDocument()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    browser.get.mockRejectedValueOnce(browserError('SecurityError'))
    fireEvent.click(button('Use my passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent("Passkeys don't work at this address.")
    fireEvent.click(button('Use my passkey'))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("That passkey didn't work."))
    fireEvent.click(button('Use a recovery code'))
    fireEvent.click(button('Use my passkey instead'))
    browser.remove()
  })
})

describe('turning it on', () => {
  const off = twoFactorStatus({ required: false })
  const app = http.post('/api/account/two-factor/app', () => HttpResponse.json(authenticatorSetup))

  async function turnOn() {
    fireEvent.click(await findButton('Turn on'))
    expect(await screen.findByRole('heading', { name: 'Set up two-factor sign-in' })).toBeInTheDocument()
  }

  it('can be cancelled', async () => {
    open(off)
    expect(await screen.findByText(/so a stolen password isn't enough/)).toBeInTheDocument()
    await turnOn()
    await findButton('Use an authenticator app')
    expect(screen.queryByText(/Everyone needs this/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Logout' })).not.toBeInTheDocument()
    fireEvent.click(button('Cancel'))
    expect(await findButton('Turn on')).toBeInTheDocument()
  })

  it('goes through the app to the codes, sending the password for them', async () => {
    const codes: unknown[] = []
    open(
      off, app,
      http.post('/api/account/two-factor/app/confirm', () => {
        const ready = { required: false, appSetUpAt: '2027-01-02T12:00:00Z' }
        server.use(twoFactorStatus(ready))
        return HttpResponse.json(status(ready))
      }),
      http.post('/api/account/two-factor/recovery-codes', async ({ request }) => {
        codes.push(await request.json())
        return HttpResponse.json({ codes: CODES })
      }),
      http.post('/api/account/two-factor/complete', () => {
        const done = { required: false, setUp: true, appSetUpAt: '2027-01-02T12:00:00Z', recoveryCodesLeft: 10 }
        server.use(twoFactorStatus(done))
        return HttpResponse.json(status(done))
      }),
    )
    await turnOn()
    await findButton('Use an authenticator app')
    type(PASSWORD, 'password123')
    fireEvent.click(button('Use an authenticator app'))
    await screen.findByLabelText('Code')
    expect(screen.queryByText(/Everyone needs this/)).not.toBeInTheDocument()
    type('Code', '418206')
    await screen.findByText('7KQM-4XTP')
    expect(codes).toEqual([{ currentPassword: 'password123' }])
    expect(button('Cancel')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox', { name: "I've saved these codes" }))
    fireEvent.click(button('Continue'))
    expect(await screen.findByText('10 of 10 left')).toBeInTheDocument()
    expect(button('Turn off')).toBeInTheDocument()
  })

  it('shows other refusals as they are, keeping the password field closed', async () => {
    const browser = fakePasskeySupport()
    open(off, http.post('/api/account/passkeys/options', () =>
      refusal('ValidationException', 'You have too many passkeys. Delete one first.')))
    await turnOn()
    await findButton('Create a passkey')
    type(PASSWORD, 'password123')
    fireEvent.click(button('Create a passkey'))
    expect(await screen.findByRole('alert')).toHaveTextContent('You have too many passkeys.')
    expect(screen.getByLabelText(PASSWORD)).toHaveValue('password123')
    browser.remove()
  })

  it("ends the session when another account's passkey was picked", async () => {
    const browser = fakePasskeySupport()
    browser.create.mockRejectedValue(browserError('InvalidStateError'))
    const ended = vi.fn()
    const stop = onSessionEnded(ended)
    open(
      off,
      http.post('/api/account/passkeys/options', () => HttpResponse.json({ ceremonyId: 'c1', publicKey: creationOptions })),
      http.post('/api/auth/passkey/options', () => HttpResponse.json({ ceremonyId: 'c2', publicKey: { challenge: 'AQID' } })),
      http.post('/api/auth/passkey/login', () => HttpResponse.json({ message: 'ok' })),
      http.get('/api/auth/me', () => HttpResponse.json({ authenticated: true, userId: 'u2', email: 'o@t.com', role: 'USER' })),
    )
    await turnOn()
    await findButton('Create a passkey')
    type(PASSWORD, 'password123')
    fireEvent.click(button('Create a passkey'))
    await waitFor(() => expect(ended).toHaveBeenCalled())
    stop()
    browser.remove()
  })
})

describe('privacy policy', () => {
  it('says what two-factor sign-in stores', () => {
    render(<MemoryRouter><PrivacyPage /></MemoryRouter>)
    expect(screen.getByText(/authenticator app’s key, stored encrypted/)).toBeInTheDocument()
  })
})
