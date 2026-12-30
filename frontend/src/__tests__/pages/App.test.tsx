import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import App from '../../App'
import { saveLogin } from '../../services/saved-login'

// Mock all page components to avoid deep rendering
vi.mock('../../pages/PracticePage', () => ({
  PracticePage: ({ planned, filter, initialType, greetingName }: {
    planned?: { topic: string; count: number }
    filter?: { subtopic?: string; step?: string }
    initialType?: string
    greetingName?: string
  }) => (
    <div data-testid="practice" data-type={initialType} data-name={greetingName}>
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

// The links in the bar and menu. The phone tab bar repeats some of them.
const menu = () => within(document.getElementById('nav-menu')!)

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
      expect(screen.getByText('NCLEX Trainer v5')).toBeInTheDocument()
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })
  })

  it('shows authenticated app when logged in', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('test@test.com')).toBeInTheDocument()
      expect(menu().getByText('Practice')).toBeInTheDocument()
    })
  })

  it('toggles between login and register', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByText(/need an account/i))
    expect(screen.getByRole('heading', { name: 'Register' })).toBeInTheDocument()
  })

  it('login form submits and logs in', async () => {
    mockGetMe
      .mockResolvedValueOnce({ authenticated: false })
      .mockResolvedValueOnce({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    mockLogin.mockResolvedValue({ message: 'ok' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'user@test.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'password123' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Login' }))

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
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })

    // Switch to register mode
    fireEvent.click(screen.getByText(/need an account/i))

    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'new@test.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'password123' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Register' }))

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith('new@test.com', 'password123')
    })
  })

  it('shows error on login failure', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    mockLogin.mockRejectedValue(new Error('Invalid credentials'))

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'bad@test.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'wrong' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Login' }))

    await waitFor(() => {
      expect(screen.getByText('Invalid credentials')).toBeInTheDocument()
    })
  })

  it('shows error for non-Error throw', async () => {
    mockGetMe.mockResolvedValue({ authenticated: false })
    mockLogin.mockRejectedValue('string error')

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByPlaceholderText('Email')).toBeInTheDocument()
    })

    fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'x@x.com' } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: '12345678' } })
    fireEvent.submit(screen.getByRole('button', { name: 'Login' }))

    await waitFor(() => {
      expect(screen.getByText('An error occurred')).toBeInTheDocument()
    })
  })

  it('logout button calls api.logout and shows login', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    mockLogout.mockResolvedValue({ message: 'ok' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('Logout')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Logout'))
    expect(mockLogout).toHaveBeenCalled()
  })

  it('signs out even when the logout cannot reach the server', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    mockLogout.mockRejectedValue(new TypeError('offline'))

    render(<MemoryRouter><App /></MemoryRouter>)
    fireEvent.click(await screen.findByText('Logout'))

    expect(await screen.findByPlaceholderText('Email')).toBeInTheDocument()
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

  it('opens the study plan from the nav', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter><App /></MemoryRouter>)

    fireEvent.click(await waitFor(() => menu().getByRole('link', { name: 'Study Plan' })))

    expect(screen.getByText('StudyPlanPage')).toBeInTheDocument()
  })

  it('opens the study guides from the nav', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter><App /></MemoryRouter>)

    fireEvent.click(await waitFor(() => menu().getByRole('link', { name: 'Guides' })))

    expect(screen.getByText('GuidesPage')).toBeInTheDocument()
  })

  it('opens one study guide, with the Guides link current', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'test@test.com', role: 'USER', userId: '123' })
    render(<MemoryRouter initialEntries={['/guides/labs']}><App /></MemoryRouter>)

    expect(await screen.findByText('GuidePage')).toBeInTheDocument()
    expect(menu().getByRole('link', { name: 'Guides' })).toHaveClass('active')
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

    fireEvent.click(await screen.findByRole('button', { name: 'Logout' }))

    expect(mockLogout).toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
  })

  it('shows admin nav for admin users', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'admin@test.com', role: 'ADMIN', userId: '99' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('Admin')).toBeInTheDocument()
    })
  })

  it('hides admin nav for regular users', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })

    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(menu().getByText('Practice')).toBeInTheDocument()
    })
    expect(screen.queryByText('Admin')).toBeNull()
  })

  it.each([
    ['/', 'Today'],
    ['/practice', 'Practice'],
    ['/?topic=Management+of+Care&count=10', 'Practice'],
    ['/?step=take_action', 'Practice'],
    ['/review', 'Review'],
    ['/progress', 'Progress'],
  ])('marks the current page at %s, in the bar and the tabs', async (url, name) => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })

    render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Logout' })

    for (const link of screen.getAllByRole('link', { name })) expect(link).toHaveClass('active')
    expect(menu().getAllByRole('link').filter((l) => l.classList.contains('active'))).toHaveLength(1)
    expect(document.querySelectorAll('.tab-bar .active')).toHaveLength(1)
  })

  it('offers Today, Practice, Review, Progress and More as tabs', async () => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    render(<MemoryRouter><App /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Logout' })
    const tabs = within(document.querySelector<HTMLElement>('.tab-bar')!)
    expect(tabs.getAllByRole('link').map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      ['Today', '/'], ['Practice', '/practice'], ['Review', '/review'], ['Progress', '/progress'],
    ])

    const more = tabs.getByRole('button', { name: 'More' })
    fireEvent.click(more)
    expect(more).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(more).toHaveFocus()

    fireEvent.click(tabs.getByRole('link', { name: 'Review' }))
    expect(screen.getByText('ReviewPage')).toBeInTheDocument()
  })

  it.each([
    ['/plan', true],
    ['/settings', true],
    ['/practice', false],
  ])('at %s, marks More as current: %s', async (url, current) => {
    mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
    render(<MemoryRouter initialEntries={[url]}><App /></MemoryRouter>)
    await screen.findByRole('button', { name: 'Logout' })

    expect(screen.getByRole('button', { name: 'More' }).classList.contains('active')).toBe(current)
    // The stylesheet leaves these out of the menu where the tabs show.
    expect([...document.querySelectorAll('.nav-menu .in-tabs')].map((l) => l.textContent))
      .toEqual(['Today', 'Practice', 'Review', 'Progress'])
  })

  // The stylesheet isn't applied here, so these read the button's state, not what is visible.
  describe('small screen menu', () => {
    const openMenu = async () => {
      mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
      render(<MemoryRouter><App /></MemoryRouter>)
      const toggle = await screen.findByRole('button', { name: 'Menu' })
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      fireEvent.click(toggle)
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      return toggle
    }

    it('controls the panel with the links, and closes on a second press', async () => {
      const toggle = await openMenu()
      const panel = document.getElementById(toggle.getAttribute('aria-controls')!)
      expect(panel).toContainElement(menu().getByRole('link', { name: 'Settings' }))

      fireEvent.click(toggle)

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it.each(['Study Plan', 'Practice', 'Settings'])('closes on choosing %s', async (name) => {
      const toggle = await openMenu()

      fireEvent.click(menu().getByRole('link', { name }))

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes on Escape and returns focus to the button', async () => {
      const toggle = await openMenu()
      menu().getByRole('link', { name: 'Review' }).focus()

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' })

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
      expect(toggle).toHaveFocus()
    })

    it('closes on a press outside the nav, not inside it', async () => {
      const toggle = await openMenu()

      fireEvent.pointerDown(screen.getByText('user@test.com'))
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.pointerDown(screen.getByText('TodayPage'))

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes when focus moves out of the nav, not within it', async () => {
      const toggle = await openMenu()

      fireEvent.blur(toggle, { relatedTarget: menu().getByRole('link', { name: 'Review' }) })
      expect(toggle).toHaveAttribute('aria-expanded', 'true')
      fireEvent.blur(screen.getByRole('button', { name: 'Logout' }), { relatedTarget: document.body })

      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('closes when the page changes without a click, as on Back', async () => {
      const BackButton = () => {
        const navigate = useNavigate()
        return <button onClick={() => navigate(-1)}>Back</button>
      }
      mockGetMe.mockResolvedValue({ authenticated: true, email: 'user@test.com', role: 'USER', userId: '1' })
      render(<MemoryRouter initialEntries={['/', '/review']}><App /><BackButton /></MemoryRouter>)
      const toggle = await screen.findByRole('button', { name: 'Menu' })
      fireEvent.click(toggle)

      fireEvent.click(screen.getByRole('button', { name: 'Back' }))

      expect(screen.getByText('TodayPage')).toBeInTheDocument()
      expect(toggle).toHaveAttribute('aria-expanded', 'false')
    })

    it('logs out from the menu', async () => {
      mockLogout.mockResolvedValue({ message: 'ok' })
      await openMenu()

      fireEvent.click(screen.getByRole('button', { name: 'Logout' }))

      expect(mockLogout).toHaveBeenCalled()
      expect(await screen.findByPlaceholderText('Email')).toBeInTheDocument()
    })
  })

  it('getMe failure shows login page', async () => {
    mockGetMe.mockRejectedValue(new Error('network'))
    render(<MemoryRouter><App /></MemoryRouter>)
    await waitFor(() => {
      expect(screen.getByText('NCLEX Trainer v5')).toBeInTheDocument()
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
    await screen.findByRole('button', { name: 'Logout' })
  }
  const practice = () => screen.getByTestId('practice')
  const clickPractice = () => fireEvent.click(menu().getByRole('link', { name: 'Practice' }))
  const today = () => screen.getByTestId('today')

  it.each([
    [undefined, 'mc'],
    ['MC', 'mc'],
    ['MIXED', 'mixed'],
  ])('opens practice for the mode %s on %s, greeting by the email prefix', async (questionMode, type) => {
    await open('/practice', { questionMode })
    expect(practice()).toHaveAttribute('data-type', type)
    expect(practice()).toHaveAttribute('data-name', 'pat')
    expect(screen.getByTitle('pat@test.com')).toHaveTextContent('pat@test.com')
  })

  it('shows the display name, with the email as its title', async () => {
    await open('/', { displayName: 'Pat Q' })
    expect(screen.getByTitle('pat@test.com')).toHaveTextContent('Pat Q')
    expect(today()).toHaveAttribute('data-name', 'Pat Q')
    clickPractice()
    expect(practice()).toHaveAttribute('data-name', 'Pat Q')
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
    fireEvent.change(await screen.findByPlaceholderText('Email'), { target: { value: me.email } })
    fireEvent.change(screen.getByPlaceholderText('Password'), { target: { value: 'password123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Login' }))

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

    expect(screen.getByTitle('pat@test.com')).toHaveTextContent('Sam')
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
      expect(menu().getByRole('link', { name: 'Admin' })).toBeInTheDocument()
      expect(screen.getByTitle('pat@test.com')).toHaveTextContent('Sam')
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
    expect(screen.getByTitle('new@test.com')).toHaveTextContent('Robin')
    expect(practice()).toHaveAttribute('data-type', 'mixed')
    // The one write is the other tab's.
    expect(save).toHaveBeenCalledTimes(1)
    save.mockRestore()

    otherTabSaves({ userId: 'someone-else', displayName: 'Intruder' })
    otherTabSaves(null)
    expect(screen.getByTitle('new@test.com')).toHaveTextContent('Robin')
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument()
  })
})
