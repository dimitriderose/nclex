import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { http, HttpResponse } from 'msw'
import { server } from '../../test/mocks/server'
import App from '../../App'
import { saveLogin } from '../../services/saved-login'
import { setStudyDataUser } from '../../services/user-study-data'
import type { AuthUser } from '../../types'

vi.mock('../../pages/TodayPage', () => ({ TodayPage: () => <div>TodayPage</div> }))
vi.mock('../../components/OfflineBanner', () => ({ OfflineBanner: () => null, SyncStatusIndicator: () => null }))
vi.mock('../../services/content-setup', () => ({ contentSetup: { needsSetup: () => false, runFullSetup: vi.fn() } }))

const AGE_REQUIRED = 'Confirm that you are 18 or older to create an account.'
const me: AuthUser = { authenticated: true, userId: 'u1', email: 'a@b.com', role: 'USER' }

let registered: unknown[]
let signedIn: boolean

const answerAs = (user: object) => server.use(http.get('/api/auth/me', () => HttpResponse.json(user)))

beforeAll(() => server.listen())
afterAll(() => server.close())
beforeEach(() => {
  localStorage.clear()
  registered = []
  signedIn = false
  server.use(
    http.get('/api/auth/me', () => HttpResponse.json(signedIn ? me : { authenticated: false })),
    http.post('/api/auth/register', async ({ request }) => {
      registered.push(await request.json())
      signedIn = true
      return HttpResponse.json({})
    }),
  )
})
afterEach(() => {
  server.resetHandlers()
  setStudyDataUser(null)
})

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
const title = () => screen.getByRole('heading', { level: 1, name: 'NCLEX Trainer privacy policy' })

describe('the privacy page', () => {
  it('shows the whole policy, with no blank left in it', () => {
    open('/privacy')
    expect(title()).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'Information we collect', 'How we use it', 'Who receives it', 'Voice and your microphone',
      'Cookies and information kept on your device', 'How long we keep it', 'Deleting your account',
      'Your choices and rights', 'Where your information is processed', 'Security', 'Age limit',
      'Changes to this policy',
    ])
    const text = screen.getByRole('main').textContent
    expect(text).toContain('Last updated: January 2, 2027')
    expect(text).toContain('This policy covers only the copy of the app that Dimitri DeRose runs.')
    expect(text).toContain('are kept on Amazon Web Services’ servers. See')
    expect(text).toContain('Backup copies of the database30 days.')
    expect(text).toContain('still hold them, until those copies are 30 days old.')
    expect(text).not.toContain('Railway')
    expect(text).toContain('Anything you post there is public, and GitHub’s own policy applies.')
    expect(text).not.toMatch(/[[\]]/)
    expect(document.title).toBe('NCLEX Trainer privacy policy')
  })

  it('has its tables headed by column', () => {
    open('/privacy')
    const [use, kept] = screen.getAllByRole('table')
    expect(within(use).getAllByRole('columnheader')).toHaveLength(3)
    expect(within(use).getAllByRole('row')).toHaveLength(6)
    expect(within(kept).getAllByRole('columnheader')).toHaveLength(2)
    expect(within(kept).getAllByRole('row')).toHaveLength(8)
    for (const header of screen.getAllByRole('columnheader')) expect(header).toHaveAttribute('scope', 'col')
  })

  it('links to the contact address, the other policies and back', () => {
    open('/privacy')
    const mail = screen.getAllByRole('link', { name: 'dimitri.derose@gmail.com' })
    expect(mail).toHaveLength(2)
    for (const link of mail) expect(link).toHaveAttribute('href', 'mailto:dimitri.derose@gmail.com')
    expect(screen.getByRole('link', { name: 'Anthropic’s retention policy' })).toHaveAttribute(
      'href', 'https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-commercial-api-data')
    expect(screen.getByRole('link', { name: 'AWS privacy notice' }))
      .toHaveAttribute('href', 'https://aws.amazon.com/privacy/')
    expect(screen.getByRole('link', { name: 'Back to NCLEX Trainer' })).toHaveAttribute('href', '/')
  })

  it('opens signed out, and leads back to sign-in', async () => {
    open('/privacy')
    fireEvent.click(screen.getByRole('link', { name: 'Back to NCLEX Trainer' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument()
    expect(document.title).toBe('NCLEX Trainer')
  })

  it.each([
    ['signed in', false],
    ['with a temporary password', true],
  ])('stays open %s', async (_name, mustChangePassword) => {
    let asked = false
    server.use(http.get('/api/auth/me', () => {
      asked = true
      return HttpResponse.json({ ...me, mustChangePassword })
    }))
    open('/privacy')
    await waitFor(() => expect(asked).toBe(true))
    // Time for the answer to be applied.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(title()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Back to NCLEX Trainer' }))
    expect(await screen.findByText(mustChangePassword ? 'Choose a new password' : 'TodayPage')).toBeInTheDocument()
  })

  it('does not wait for the server', () => {
    server.use(http.all('/api/*', () => HttpResponse.error()))
    open('/privacy')
    expect(title()).toBeInTheDocument()
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
  })

  it('is linked from Settings', async () => {
    saveLogin(me)
    signedIn = true
    server.use(http.get('/api/study-plan', () => HttpResponse.json({ examDate: null, dailyStudyMinutes: 30 })),
      http.get('/api/account/passkeys', () => HttpResponse.json([])))
    open('/settings')
    const link = await screen.findByRole('link', { name: 'Privacy policy' })
    expect(link).toHaveAttribute('href', '/privacy')
    fireEvent.click(link)
    expect(title()).toBeInTheDocument()
    fireEvent.click(screen.getByRole('link', { name: 'Back to Settings' }))
    expect(await screen.findByRole('link', { name: 'Privacy policy' })).toBeInTheDocument()
  })
})

describe('the age check at sign-up', () => {
  const box = () => screen.queryByRole('checkbox', { name: "I'm 18 or older" })
  const create = async () => {
    open('/login')
    fireEvent.click(await screen.findByRole('button', { name: 'Create an account' }))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
  }
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Create account' }))

  it('is an unticked, required box above a link to the policy', async () => {
    await create()
    expect(box()).not.toBeChecked()
    expect(box()).toHaveAttribute('aria-required', 'true')
    const link = screen.getByRole('link', { name: 'privacy policy (opens in a new tab)' })
    expect(link).toHaveAttribute('href', '/privacy')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener')
    expect(link.closest('p')).toHaveTextContent(
      'Our privacy policy (opens in a new tab) explains what we collect and why.')
  })

  it('creates no account until it is ticked', async () => {
    await create()
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(AGE_REQUIRED)
    expect(screen.getByLabelText('Email')).toHaveValue('a@b.com')
    expect(registered).toEqual([])

    fireEvent.click(box()!)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    submit()
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
    expect(registered).toEqual([{ email: 'a@b.com', password: 'password123', ageConfirmed: true }])
  })

  it('is not part of sign-in, and is unticked again after switching', async () => {
    await create()
    fireEvent.click(box()!)
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(box()).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /privacy policy/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(box()).not.toBeChecked()
  })

  it('takes its message with it on switching to sign-in', async () => {
    await create()
    submit()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it("shows the server's refusal", async () => {
    await create()
    server.use(http.post('/api/auth/register', () =>
      HttpResponse.json({ error: 'ValidationException', message: AGE_REQUIRED }, { status: 400 })))
    fireEvent.click(box()!)
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(AGE_REQUIRED)
  })

  it('is not asked of a student already signed in', async () => {
    answerAs(me)
    open('/login')
    expect(await screen.findByText('TodayPage')).toBeInTheDocument()
    expect(box()).not.toBeInTheDocument()
  })
})
