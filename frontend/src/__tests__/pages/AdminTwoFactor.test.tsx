import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import { UsersPanel } from '../../components/admin/UsersPanel'
import App from '../../App'
import { fakePasskeySupport } from '../../test/mocks/passkeys'
import { refusal, status, wrongCode } from '../../test/mocks/two-factor'

const account = (id: string, email: string, twoFactorSetUp: boolean) => ({
  id, email, role: 'USER', createdAt: '2027-01-02T12:00:00Z', updatedAt: '2027-01-02T12:00:00Z',
  deletionRequestedAt: null, deactivated: false, lastActiveAt: null, questionsAnswered: 0, readinessScore: null,
  twoFactorSetUp,
})

let reset = false
let listed = 0

beforeAll(() => server.listen())
afterAll(() => server.close())
afterEach(() => {
  server.resetHandlers()
  reset = false
  listed = 0
})

function open(...handlers: Parameters<typeof server.use>) {
  // The first handler that matches answers, so a test's own go first.
  server.use(
    ...handlers,
    http.get('/api/admin/two-factor', () => HttpResponse.json({ required: true })),
    http.get('/api/admin/signup', () => HttpResponse.json({ approvalRequired: false, waiting: [] })),
    http.get('/api/admin/users', () => {
      listed++
      return HttpResponse.json({
        users: [account('u1', 'maria@example.com', !reset), account('me', 'admin@example.com', true)],
        totalPages: 1,
      })
    }),
    http.post('/api/admin/users/u1/two-factor/reset', () => {
      reset = true
      return HttpResponse.json(account('u1', 'maria@example.com', false))
    }),
  )
  render(<MemoryRouter><UsersPanel userId="me" /></MemoryRouter>)
}

const select = async (email: string) => fireEvent.click(await screen.findByRole('button', { name: email }))
const RESET = 'Reset two-factor sign-in'

describe('admin two-factor', () => {
  it('shows whether it is set up, and resets it after asking', async () => {
    open()
    await select('maria@example.com')
    expect(screen.getByText('Set up')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: RESET }))
    const dialog = screen.getByRole('dialog', { name: 'Reset two-factor sign-in?' })
    expect(dialog).toHaveTextContent(
      'For maria@example.com, if they lost their phone and their recovery codes. They are signed out and their ' +
      'passkeys are deleted. Only their password is needed until they set it up again.')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }))
    expect(await screen.findByText('Not set up')).toBeInTheDocument()
  })

  it("is not offered for the admin's own account", async () => {
    open()
    await select('admin@example.com')
    expect(screen.queryByRole('button', { name: RESET })).not.toBeInTheDocument()
  })

  it.each([
    ['maria@example.com', true],
    ['new@example.com', false],
  ])('warns when deleting the passkeys of %s can leave only a password: %s', async (email, setUp) => {
    server.use(http.get('/api/admin/users/:id/passkeys', () => HttpResponse.json(
      [{ id: 'p1', label: 'Phone', createdAt: '2027-01-02T00:00:00Z', lastUsedAt: null }])))
    open(http.get('/api/admin/users', () => HttpResponse.json({ users: [account('u1', email, setUp)], totalPages: 1 })))
    await select(email)
    fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }))
    const warning = 'If they have no authenticator app, only their password is needed until they set up two-factor sign-in again.'
    expect(screen.getByRole('dialog').textContent!.includes(warning)).toBe(setUp)
  })

  it('reloads after deleting the passkeys, which can reset it', async () => {
    server.use(
      http.get('/api/admin/users/u1/passkeys', () => HttpResponse.json(
        [{ id: 'p1', label: 'Phone', createdAt: '2027-01-02T00:00:00Z', lastUsedAt: null }])),
      http.delete('/api/admin/users/u1/passkeys', () => HttpResponse.json({ message: 'ok' })),
    )
    open()
    await select('maria@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Passkeys' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all' }))
    const before = listed
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete all' }))
    await waitFor(() => expect(listed).toBeGreaterThan(before))
  })
})

describe('the Admin switch', () => {
  let required: boolean
  let puts: unknown[]
  let browser: ReturnType<typeof fakePasskeySupport> | undefined

  beforeEach(() => {
    required = true
    puts = []
  })
  afterEach(() => {
    browser?.remove()
    browser = undefined
  })

  function openSwitch(
    own = status({ setUp: true, required: true, appSetUpAt: '2027-01-02T00:00:00Z' }),
    ...first: Parameters<typeof server.use>
  ) {
    open(
      ...first,
      http.get('/api/admin/two-factor', () => HttpResponse.json({ required })),
      http.put('/api/admin/two-factor', async ({ request }) => {
        const body = await request.json() as { required: boolean }
        puts.push(body)
        required = body.required
        return HttpResponse.json({ required })
      }),
      http.get('/api/account/two-factor', () => HttpResponse.json(own)),
    )
  }

  const toggle = () => screen.findByRole('switch', { name: 'Require it for everyone' })
  const dialog = () => screen.findByRole('dialog', { name: 'Make two-factor sign-in optional?' })

  it('turns off after the code, saying what was wrong with a bad one', async () => {
    openSwitch()
    const control = await toggle()
    expect(control).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText("Everyone sets up two-factor sign-in and can't turn it off.")).toBeInTheDocument()
    fireEvent.click(control)
    const asked = await dialog()
    server.use(http.put('/api/admin/two-factor', () => wrongCode()))
    fireEvent.change(within(asked).getByLabelText('Code'), { target: { value: '000000' } })
    // Typing the last digit sends nothing by itself.
    expect(puts).toEqual([])
    fireEvent.click(within(asked).getByRole('button', { name: 'Make it optional' }))
    expect(await within(asked).findByRole('alert')).toHaveTextContent("That code isn't right.")
    expect(within(asked).getByLabelText('Code')).toHaveValue('')

    server.use(http.put('/api/admin/two-factor', async ({ request }) => {
      puts.push(await request.json())
      required = false
      return HttpResponse.json({ required })
    }))
    fireEvent.change(within(asked).getByLabelText('Code'), { target: { value: '418 206' } })
    fireEvent.click(within(asked).getByRole('button', { name: 'Make it optional' }))
    expect(await screen.findByText('It is now optional.')).toBeInTheDocument()
    expect(puts).toEqual([{ required: false, confirm: { code: '418206' } }])
    expect(control).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText(/Each person decides in Settings/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('can be confirmed with a passkey, without signing in', async () => {
    browser = fakePasskeySupport()
    openSwitch(status({ setUp: true, passkeyReady: true }))
    server.use(http.post('/api/auth/passkey/options', () =>
      HttpResponse.json({ ceremonyId: 'c9', publicKey: { challenge: 'AQID' } })))
    fireEvent.click(await toggle())
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Use my passkey' }))
    expect(await screen.findByText('It is now optional.')).toBeInTheDocument()
    expect(puts).toEqual([{ required: false, confirm: { ceremonyId: 'c9', credential: expect.anything() } }])
  })

  it('can be cancelled, and says when the admin has to set up first', async () => {
    openSwitch()
    fireEvent.click(await toggle())
    fireEvent.click(within(await dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    server.use(http.get('/api/account/two-factor', () => HttpResponse.json(status())))
    fireEvent.click(await toggle())
    expect(await screen.findByRole('alert')).toHaveTextContent('Set up two-factor sign-in for your own account first.')
    server.use(http.get('/api/account/two-factor', () => refusal('Broken', 'Something broke.', 409)))
    fireEvent.click(await toggle())
    expect(await screen.findByText('Something broke.')).toBeInTheDocument()
    expect(puts).toEqual([])
  })

  it('turns on after a plain confirm, which can fail', async () => {
    required = false
    openSwitch()
    const control = await toggle()
    expect(control).toHaveAttribute('aria-checked', 'false')
    server.use(http.put('/api/admin/two-factor', () => refusal('Conflict', 'Try later.', 409)))
    const confirm = async () => {
      fireEvent.click(control)
      const asked = screen.getByRole('dialog', { name: 'Require two-factor sign-in?' })
      expect(asked).toHaveTextContent("People who haven't set it up will have to do it before they can carry on.")
      fireEvent.click(within(asked).getByRole('button', { name: 'Require it' }))
    }
    await confirm()
    expect(await screen.findByRole('alert')).toHaveTextContent('Try later.')
    server.use(http.put('/api/admin/two-factor', async ({ request }) => {
      puts.push(await request.json())
      required = true
      return HttpResponse.json({ required })
    }))
    await confirm()
    expect(await screen.findByText('Everyone now has to use it.')).toBeInTheDocument()
    expect(puts).toEqual([{ required: true }])
  })

  it('offers to load the setting again', async () => {
    openSwitch(undefined, http.get('/api/admin/two-factor', () => refusal('Broken', 'Something broke.', 409), { once: true }))
    expect(await screen.findByText("Couldn't load this setting.")).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await toggle()).toHaveAttribute('aria-checked', 'true')
  })
})

describe('requiring it while the admin has not set up', () => {
  it('brings up the setup screen', async () => {
    let required = false
    server.use(
      http.get('/api/auth/me', () => HttpResponse.json(
        { authenticated: true, userId: 'me', email: 'admin@example.com', role: 'ADMIN' })),
      http.get('/api/admin/two-factor', () => required
        ? refusal('TwoFactorSetupRequired', 'Set up two-factor sign-in to continue.', 403)
        : HttpResponse.json({ required })),
      http.put('/api/admin/two-factor', () => {
        required = true
        return HttpResponse.json({ required })
      }),
      http.get('/api/admin/users', () => HttpResponse.json({ users: [], totalPages: 0 })),
      http.get('/api/admin/signup', () => HttpResponse.json({ approvalRequired: false, waiting: [] })),
      http.get('/api/account/two-factor', () => HttpResponse.json(status())),
    )
    render(<MemoryRouter initialEntries={['/admin']}><App /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('switch'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Require it' }))
    expect(await screen.findByRole('heading', { name: 'Set up two-factor sign-in' })).toBeInTheDocument()
  })
})
