import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import App from '../../App'
import { saveLogin } from '../../services/saved-login'

// Mock all page components to avoid deep rendering
vi.mock('../../pages/PracticePage', () => ({
  PracticePage: ({ planned, filter, initialType }: {
    planned?: { topic: string; count: number }
    filter?: { subtopic?: string; step?: string }
    initialType?: string
  }) => (
    <div data-testid="practice" data-type={initialType}>
      PracticePage{planned && ` planned ${planned.count} ${planned.topic}`}
      {filter?.subtopic && ` sub-topic ${filter.subtopic}`}{filter?.step && ` step ${filter.step}`}
    </div>
  ),
}))
vi.mock('../../pages/TodayPage', () => ({
  TodayPage: ({ greetingName }: { greetingName: string }) => <div data-testid="today" data-name={greetingName}>TodayPage</div>,
}))
vi.mock('../../pages/StudyPlanPage', () => ({ StudyPlanPage: () => <div>StudyPlanPage</div> }))
vi.mock('../../pages/NGNCasePage', () => ({ NGNCasePage: () => <div>NGNCasePage</div> }))
vi.mock('../../pages/ReviewPage', () => ({ ReviewPage: () => <div>ReviewPage</div> }))
vi.mock('../../pages/ProgressPage', () => ({ ProgressPage: () => <div>ProgressPage</div> }))
vi.mock('../../pages/VoicePage', () => ({ VoicePage: () => <div>VoicePage</div> }))
vi.mock('../../pages/AdminDashboard', () => ({ AdminDashboard: () => <div>AdminDashboard</div> }))
vi.mock('../../pages/ExamPage', () => ({ ExamPage: () => <div>ExamPage</div> }))
vi.mock('../../pages/LibraryPage', () => ({ LibraryPage: () => <div>LibraryPage</div> }))
vi.mock('../../pages/GuidesPage', () => ({ GuidesPage: () => <div>GuidesPage</div> }))
vi.mock('../../pages/GuidePage', () => ({ GuidePage: () => <div>GuidePage</div> }))
vi.mock('../../pages/SettingsPage', () => ({
  SettingsPage: ({ onUserChanged }: { onUserChanged: (changes: object) => void }) => (
    <button onClick={() => onUserChanged({ displayName: 'Sam', questionMode: 'NGN' })}>SettingsPage</button>
  ),
}))
vi.mock('../../components/OfflineBanner', () => ({
  OfflineBanner: () => <div>OfflineBanner</div>,
  SyncStatusIndicator: () => <div>SyncIndicator</div>,
}))
vi.mock('../../components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

const mockGetMe = vi.fn()
const mockLogin = vi.fn()
const mockRegister = vi.fn()
const mockLogout = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
    getMe: (...args: unknown[]) => mockGetMe(...args),
    login: (...args: unknown[]) => mockLogin(...args),
    register: (...args: unknown[]) => mockRegister(...args),
    logout: (...args: unknown[]) => mockLogout(...args),
  },
}))

vi.mock('../../services/content-setup', () => ({
  contentSetup: {
    needsSetup: vi.fn(() => false),
    runFullSetup: vi.fn(),
  },
}))

// The five places.
const places = () => within(document.querySelector<HTMLElement>('.nav-places')!)
const accountButton = () => screen.findByRole('button', { name: /^Account:/ })
const openAccount = async () => {
  const button = await accountButton()
  fireEvent.click(button)
  return button
}
const logOut = () => fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

describe('App', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('shows loading initially', () => {
    mockGetMe.mockReturnValue(new Promise(() => {}))
    render(<MemoryRouter><App /></MemoryRouter>)
    expect(screen.getByText('Loading...')).toBeInTheDocument()
  })

  it('shows login page when not authenticated', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'NCLEX Trainer' })).toBeInTheDocument()
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })
  })

  it('shows authenticated app when logged in', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account: test@test.com' })).toBeInTheDocument()
      expect(places().getByText('Practice')).toBeInTheDocument()
    })
  })

  it('toggles between login and register', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument()
  })

  it('login form submits and logs in', async () => {
    mockGetMe
      .mockResolvedValueOnce({ authenticated: false })
      .mockResolvedValueOnce({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    mockLogin.mockResolvedValue({ message: 'ok' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@test.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith('user@test.com', 'password123')
    })
  })

  it('register form submits and registers', async () => {
    mockGetMe
      .mockResolvedValueOnce({ authenticated: false })
      .mockResolvedValueOnce({ authenticated: true, email: 'new@test.com', role: 'USER', userId: '2' })
    mockRegister.mockResolvedValue({ message: 'ok' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })

    // Switch to register mode
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }))

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@test.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByLabelText("I'm 18 or older"))
    fireEvent.submit(screen.getByRole('button', { name: 'Create account' }))

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith('new@test.com', 'password123')
    })
  })

  it('shows error on login failure', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    mockLogin.mockRejectedValue(new Error('Invalid credentials'))

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'bad@test.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => {
      expect(screen.getByText('Invalid credentials')).toBeInTheDocument()
    })
  })

  it('shows error for non-Error throw', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    mockLogin.mockRejectedValue('string error')

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByLabelText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'x@x.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: '12345678' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }))

    await waitFor(() => {
      expect(screen.getByText('An error occurred')).toBeInTheDocument()
    })
  })

  it('logout button calls api.logout and shows login', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    mockLogout.mockResolvedValue({ message: 'ok' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await openAccount()

    logOut()
    expect(mockLogout).toHaveBeenCalled()
  })

  it('signs out even when the logout cannot reach the server', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    mockLogout.mockRejectedValue(new TypeError('offline'))

    render(<MemoryRouter><App /></MemoryRouter>)
    await openAccount()
    logOut()

    expect(await screen.findByLabelText('Email')).toBeInTheDocument()
  })

  it('shows setup progress overlay when setup is in progress', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })

    // Make contentSetup.needsSetup return true
    const { contentSetup } = await import('../../services/content-setup')
    vi.mocked(contentSetup.needsSetup).mockReturnValue(true)
    vi.mocked(contentSetup.runFullSetup).mockImplementation(async (cb: any) => {
      cb({ phase: 'phase1', loaded: 5, total: 10, message: 'Loading modules...' })
    })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('Setting up content...')).toBeInTheDocument()
      expect(screen.getByText('Loading modules...')).toBeInTheDocument()
    })

    // Reset for other tests
    vi.mocked(contentSetup.needsSetup).mockReturnValue(false)
  })

  it('opens the textbooks from Study, and practice from Practice', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter><App /></MemoryRouter>)

    fireEvent.click(await waitFor(() => places().getByRole('link', { name: 'Study' })))
    expect(screen.getByText('LibraryPage')).toBeInTheDocument()
    fireEvent.click(places().getByRole('link', { name: 'Practice' }))
    expect(screen.getByTestId('practice')).toBeInTheDocument()
  })

  it.each([
    ['/?topic=Management+of+Care&count=10', 'PracticePage planned 10 Management of Care'],
    ['/?topic=Management+of+Care', 'PracticePage'],
    ['/?topic=Management+of+Care&count=abc', 'PracticePage'],
    ['/?count=10', 'TodayPage'],
    ['/', 'TodayPage'],
    ['/practice', 'PracticePage'],
    ['/?topic=Management+of+Care&subtopic=Delegation&count=5', 'PracticePage planned 5 Management of Care sub-topic Delegation'],
    ['/?step=take_action', 'PracticePage step take_action'],
  ])('opens practice for %s', async (url, text) => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>)

    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('forgets study plan practice counts at logout', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    sessionStorage.setItem('nclex:planned:entry:Management of Care:10', '6')
    render(<MemoryRouter><App /></MemoryRouter>)

    await openAccount()
    logOut()

    expect(mockLogout).toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('offers Admin in the account menu to admins', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'admin@test.com', role: 'ADMIN', userId: '99' })
    render(<MemoryRouter><App /></MemoryRouter>)

    await openAccount()
    fireEvent.click(screen.getByRole('link', { name: 'Admin' }))

    expect(screen.getByText('AdminDashboard')).toBeInTheDocument()
    // No place is current on Settings or Admin.
    expect(document.querySelectorAll('.nav-places .active')).toHaveLength(0)
  })

  it('hides Admin from students', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    render(<MemoryRouter><App /></MemoryRouter>)

    await openAccount()

    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument()
    expect(screen.queryByText('Admin')).not.toBeInTheDocument()
  })

  it('offers Today, Practice, Study, Review and Progress', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    render(<MemoryRouter><App /></MemoryRouter>)
    await accountButton()

    expect(places().getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Today', '/'], ['Practice', '/practice'], ['Study', '/library'], ['Review', '/review'], ['Progress', '/progress'],
    ])
    expect(screen.getByRole('link', { name: 'NCLEX Trainer, home' })).toHaveAttribute('href', '/')
  })

  it.each([
    ['/', 'Today'],
    ['/practice', 'Practice'],
    ['/ngn', 'Practice'],
    ['/exam', 'Practice'],
    ['/voice', 'Practice'],
    ['/?topic=Management+of+Care&count=10', 'Practice'],
    ['/?step=take_action', 'Practice'],
    ['/library', 'Study'],
    ['/guides', 'Study'],
    ['/guides/labs', 'Study'],
    ['/plan', 'Study'],
    ['/review', 'Review'],
    ['/progress', 'Progress'],
  ])('at %s, marks %s as current', async (url, name) => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>)
    await accountButton()

    const current = document.querySelectorAll('.nav-places [aria-current="page"]')
    expect([...current].map((l) => l.textContent)).toEqual([name])
    expect(current[0]).toHaveClass('active')
  })

  describe('account menu', () => {
    const signedIn = async (entries = ['/']) => {
      mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', displayName: 'Dana Lee', role: 'USER', userId: '1' })
      const BackButton = () => {
        const navigate = useNavigate()
        return <button onClick={() => navigate(-1)}>Go back</button>
      }
      render(<MemoryRouter initialEntries={entries}><App /><BackButton /></MemoryRouter>)
      const toggle = await openAccount()
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      return toggle
    }

    it('shows the name and email, and closes on a second press', async () => {
      const toggle = await signedIn()
      const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
      expect(panel).toHaveTextContent('Dana Lee')
      expect(panel).toHaveTextContent('user@test.com')
      expect(toggle).toHaveTextContent('D')

      fireEvent.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes on choosing Settings, and focus returns', async () => {
      const toggle = await signedIn()
      const link = screen.getByRole('link', { name: 'Settings' })
      link.focus()

      fireEvent.click(link)

      expect(screen.getByText('SettingsPage')).toBeInTheDocument()
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveFocus()
    })

    it('closes on Escape and returns focus to the button', async () => {
      const toggle = await signedIn()
      screen.getByRole('link', { name: 'Settings' }).focus()

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveFocus()
    })

    it('closes on a press outside it, not inside', async () => {
      const toggle = await signedIn()

      fireEvent.pointerDown(screen.getByText('user@test.com'))
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.pointerDown(screen.getByText('TodayPage'))

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes when focus moves out of it', async () => {
      const toggle = await signedIn()

      fireEvent.blur(toggle, { relatedTarget: screen.getByRole('link', { name: 'Settings' }) })
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.blur(toggle, { relatedTarget: document.body })

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes when the page changes without a click, as on Back', async () => {
      const toggle = await signedIn(['/', '/review'])

      fireEvent.click(screen.getByRole('button', { name: 'Go back' }))

      expect(screen.getByText('TodayPage')).toBeInTheDocument()
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('logs out', async () => {
      mockLogout.mockResolvedValue({ message: 'ok' })
      await signedIn()

      logOut()

      expect(mockLogout).toHaveBeenCalled()
      expect(await screen.findByLabelText('Email')).toBeInTheDocument()
    })
  })

  it('getMe failure shows login page', async () => {
    mockGetMe.mockRejectedValue(new Error('network'))
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'NCLEX Trainer' })).toBeInTheDocument()
    })
  })
})

describe('account settings in the app', () => {
  const me = { authenticated: true, userId: '123', email: 'pat@test.com', role: 'USER' }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
  })

  const open = async (path: string, changes: object = {}) => {
    mockGetMe.mockResolvedValue({ ...me, ...changes })
    render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
    await accountButton()
  }
  const account = (name: string) => screen.getByRole('button', { name: `Account: ${name}` })
  const practice = () => screen.getByTestId('practice')
  const clickPractice = () => fireEvent.click(places().getByRole('link', { name: 'Practice' }))
  const today = () => screen.getByTestId('today')

  it.each([
    [undefined, 'mc'],
    ['MC', 'mc'],
    ['MIXED', 'mixed'],
  ])('opens practice for the mode %s on %s, naming the account', async (questionMode, type) => {
    await open('/practice', { questionMode })
    expect(practice()).toHaveAttribute('data-type', type)
    expect(account('pat@test.com')).toBeInTheDocument()
  })

  it('goes by the display name', async () => {
    await open('/', { displayName: 'Pat Q' })
    expect(account('Pat Q')).toBeInTheDocument()
    expect(today()).toHaveAttribute('data-name', 'Pat Q')
  })

  it('starts an NGN student on the case studies only once', async () => {
    await open('/', { questionMode: 'NGN' })
    expect(await screen.findByText('NGNCasePage')).toBeInTheDocument()

    clickPractice()
    expect(practice()).toHaveAttribute('data-type', 'mc')
    expect(screen.queryByText('NGNCasePage')).not.toBeInTheDocument()
  })

  it('does so after signing in too', async () => {
    mockGetMe.mockResolvedValueOnce({ authenticated: false }).mockResolvedValue({ ...me, questionMode: 'NGN' })
    mockLogin.mockResolvedValue({})
    render(<MemoryRouter><App /></MemoryRouter>)
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: me.email } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('NGNCasePage')).toBeInTheDocument()
  })

  it('opens a judgment step link on practice, on multiple choice', async () => {
    await open('/?step=recognize_cues', { questionMode: 'NGN' })
    expect(practice()).toHaveTextContent('step recognize_cues')
    expect(practice()).toHaveAttribute('data-type', 'mc')
  })

  it.each(['NGN', 'MIXED'])('opens a study plan link on multiple choice in %s mode', async (questionMode) => {
    await open('/?topic=Management+of+Care&count=5', { questionMode })
    expect(practice()).toHaveTextContent('planned 5 Management of Care')
    expect(practice()).toHaveAttribute('data-type', 'mc')
  })

  it('leaves an NGN student on another page, and Practice then opens practice', async () => {
    await open('/settings', { questionMode: 'NGN' })
    expect(screen.getByText('SettingsPage')).toBeInTheDocument()

    clickPractice()
    expect(practice()).toBeInTheDocument()
  })

  it('applies a change from Settings at once, and to the saved login', async () => {
    await open('/settings')

    fireEvent.click(screen.getByText('SettingsPage'))

    expect(account('Sam')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('nclex:saved_login')!)).toMatchObject({ displayName: 'Sam', questionMode: 'NGN' })
    // No redirect: the app was already open.
    clickPractice()
    expect(practice()).toBeInTheDocument()
  })
  it('keeps a Settings change when an answer sent before it arrives late', async () => {
    vi.useFakeTimers()
    try {
      saveLogin({ ...me, authenticated: true })
      let answer: (value: unknown) => void = () => {}
      mockGetMe.mockReturnValue(new Promise((resolve) => { answer = resolve }))
      render(<MemoryRouter initialEntries={['/settings']}><App /></MemoryRouter>)
      await act(() => vi.advanceTimersByTimeAsync(5_000))
      fireEvent.click(screen.getByText('SettingsPage'))

      await act(async () => answer({ ...me, displayName: null, questionMode: 'MC', role: 'ADMIN' }))

      // The answer was applied, apart from what has changed since.
      fireEvent.click(account('Sam'))
      expect(screen.getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      expect(account('Sam')).toBeInTheDocument()
      expect(JSON.parse(localStorage.getItem('nclex:saved_login')!)).toMatchObject({
        displayName: 'Sam', questionMode: 'NGN', role: 'ADMIN',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes over what another tab saved, without saving it back or signing out', async () => {
    await open('/practice')
    const otherTabSaves = (login: object | null) => {
      if (login) localStorage.setItem('nclex:saved_login', JSON.stringify({ ...me, confirmedAt: new Date().toISOString(), ...login }))
      else localStorage.removeItem('nclex:saved_login')
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'nclex:saved_login' })) })
    }
    const save = vi.spyOn(Storage.prototype, 'setItem')

    otherTabSaves({ email: 'new@test.com', displayName: 'Robin', questionMode: 'MIXED' })
    expect(account('Robin')).toBeInTheDocument()
    expect(practice()).toHaveAttribute('data-type', 'mixed')
    // The one write is the other tab's.
    expect(save).toHaveBeenCalledTimes(1)
    save.mockRestore()

    otherTabSaves({ userId: 'someone-else', displayName: 'Intruder' })
    otherTabSaves(null)
    expect(account('Robin')).toBeInTheDocument()
    expect(account('Robin')).toBeInTheDocument()
  })
})
