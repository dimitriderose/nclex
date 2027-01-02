/** The one-time pop-up before a privacy policy change, inside the whole App. */
import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import App from '../../App'
import type { PrivacyChange } from '../../data/privacy-change'
import { usePlaceHold, type PlaceHold } from '../../hooks/usePlaceHold'
import { saveLogin } from '../../services/saved-login'
import { startViewing, stopViewing } from '../../services/session'
import { clearUserStudyData, setStudyDataUser } from '../../services/user-study-data'
import type { AuthUser, StudyPlan } from '../../types'

const CHANGE: PrivacyChange = {
  announcedOn: '2026-12-31',
  effectiveOn: '2027-02-01',
  before: "Starting February 1, we'll use ExampleMail to send account emails.",
  after: 'We use ExampleMail to send account emails.',
}

const mocks = vi.hoisted(() => ({
  change: null as unknown,
  getMe: vi.fn(),
  close: vi.fn(),
  plan: null as unknown,
  needsSetup: false,
  field: 'input',
}))

vi.mock('../../data/privacy-change', () => ({
  get PRIVACY_CHANGE() { return mocks.change },
}))
vi.mock('../../services/api', () => ({
  api: {
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
    getMe: () => mocks.getMe(),
    closePrivacyNotice: (date: string) => mocks.close(date),
    logout: () => Promise.resolve(),
  },
}))
vi.mock('../../services/content-setup', () => ({
  contentSetup: {
    needsSetup: () => mocks.needsSetup,
    runFullSetup: (report: (progress: object) => void) => {
      report({ phase: 'textbooks', message: 'Downloading', loaded: 0, total: 1 })
      return new Promise(() => {})
    },
  },
}))
vi.mock('../../components/OfflineBanner', () => ({ OfflineBanner: () => null, SyncStatusIndicator: () => null }))
vi.mock('../../hooks/useTodaySummary', () => ({
  useTodaySummary: () => ({ plan: mocks.plan, setPlan: vi.fn(), failed: false, today: 0, due: 0, dueCards: 0 }),
}))
vi.mock('../../pages/WelcomePage', () => ({
  WelcomePage: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>Skip the welcome</button>,
}))
vi.mock('../../pages/SettingsPage', () => ({ SettingsPage: () => <div>SettingsPage</div> }))
vi.mock('../../pages/PrivacyPage', () => ({ PrivacyPage: () => <div>PrivacyPage</div> }))
vi.mock('../../pages/LoginPage', () => ({
  LoginPage: ({ onLogin }: { onLogin: (user: AuthUser, password?: string) => void }) => (
    <button onClick={() => onLogin(student(), 'password123')}>Sign in</button>
  ),
}))
vi.mock('../../components/CreatePasskeyPrompt', () => ({
  CreatePasskeyPrompt: ({ onDone }: { onDone: () => void }) => <button onClick={onDone}>Not now</button>,
}))
vi.mock('../../pages/NewPasswordPage', () => ({ NewPasswordPage: () => <div>NewPasswordPage</div> }))
vi.mock('../../pages/AdminViewPage', () => ({ AdminViewPage: () => <div>AdminViewPage</div> }))
vi.mock('../../pages/ReviewPage', () => ({
  ReviewPage: () => {
    const [open, setOpen] = useState(true)
    return open ? <div role="dialog" aria-label="Another"><button onClick={() => setOpen(false)}>Shut it</button></div> : <div>ReviewPage</div>
  },
}))
// A page with a field that has the focus.
vi.mock('../../pages/ProgressPage', () => ({
  ProgressPage: () => {
    const focus = (el: HTMLElement | null) => el?.focus()
    const props = { ref: focus, 'data-testid': 'field', 'aria-label': 'Field' }
    if (mocks.field === 'textarea') return <textarea {...props} />
    if (mocks.field === 'select') return <select {...props} />
    if (mocks.field === 'editable') return <div {...props} contentEditable suppressContentEditableWarning tabIndex={0} />
    return <input {...props} />
  },
}))
// An exam or case study: a start screen, one under way, then its results at the same address.
function Holder({ hold }: { hold: PlaceHold }) {
  const [phase, setPhase] = useState<'start' | 'under-way' | 'results'>('start')
  usePlaceHold(hold, phase === 'under-way')
  return (
    <>
      <button onClick={() => setPhase('under-way')}>Begin</button>
      <button onClick={() => setPhase('results')}>Finish</button>
      <p>{phase}</p>
    </>
  )
}
vi.mock('../../pages/ExamPage', () => ({ ExamPage: () => <Holder hold="exam-in-progress" /> }))
vi.mock('../../pages/NGNCasePage', () => ({ NGNCasePage: () => <Holder hold="case-in-progress" /> }))

let students = 0
let userId = ''
function student(changes: Partial<AuthUser> = {}): AuthUser {
  return {
    authenticated: true, userId, email: 'sam@example.com', role: 'USER',
    createdAt: '2026-06-01T12:00:00Z', privacyNoticeDate: null, ...changes,
  }
}

const established: Partial<StudyPlan> = {
  examDate: '2027-03-15', examStatus: 'UPCOMING', daysToExam: 74, firstAnsweredOn: '2026-06-02', items: [],
}

let go: (to: string) => void
let path = ''
function Probe() {
  go = useNavigate()
  path = useLocation().pathname
  return null
}
const open = (at = '/') => render(<MemoryRouter initialEntries={[at]}><App /><Probe /></MemoryRouter>)
const signedIn = (changes: Partial<AuthUser> = {}) => mocks.getMe.mockResolvedValue(student(changes))
const notice = () => screen.queryByRole('dialog', { name: /^Privacy change/ })
const shown = () => screen.findByRole('dialog', { name: /^Privacy change/ })
/** Lets the sign-in answer and the decision that follows it happen. */
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
const closeButton = () => screen.getByRole('button', { name: 'Close' })
const on = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00`))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  on('2027-01-10')
  localStorage.clear()
  sessionStorage.clear()
  // A student of their own, as closing is also remembered in memory.
  userId = `student-${++students}`
  mocks.change = CHANGE
  mocks.plan = established
  mocks.needsSetup = false
  mocks.field = 'input'
  mocks.getMe.mockReset()
  mocks.close.mockReset().mockImplementation((date: string) => Promise.resolve({ privacyNoticeDate: date }))
  signedIn()
})

afterEach(() => {
  stopViewing()
  setStudyDataUser(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the privacy change pop-up', () => {
  it('ships with nothing to announce', async () => {
    const actual = await vi.importActual<typeof import('../../data/privacy-change')>('../../data/privacy-change')
    expect(actual.PRIVACY_CHANGE).toBeNull()

    mocks.change = null
    open()
    await settle()
    expect(screen.getByRole('heading', { name: 'Hi, sam' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it('says what will change, with the ways to act on it', async () => {
    open()
    const dialog = await shown()

    expect(dialog).toHaveAccessibleName('Privacy change on February 1, 2027')
    expect(dialog).toHaveAccessibleDescription(CHANGE.before)
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('link', { name: 'Read the privacy policy' })).toHaveAttribute('href', '/privacy')
    for (const name of ['Download my data', 'Delete my account']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/settings')
    }
  })

  it('speaks of the past from the day the change takes effect, however late the student comes back', async () => {
    for (const day of ['2027-02-01', '2027-09-01']) {
      on(day)
      userId = `late-${day}`
      signedIn()
      const { unmount } = open()
      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveAccessibleName('Privacy changed on February 1, 2027')
      expect(dialog).toHaveAccessibleDescription(CHANGE.after)
      unmount()
      setStudyDataUser(null)
    }
  })

  it('takes the focus to its heading and keeps it, links included', async () => {
    open()
    await shown()
    const heading = screen.getByRole('heading', { name: /^Privacy change/ })
    const first = screen.getByRole('link', { name: 'Read the privacy policy' })
    expect(heading).toHaveFocus()
    expect(heading).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(document, { key: 'Tab' })
    expect(first).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(closeButton()).toHaveFocus()

    heading.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(closeButton()).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(first).toHaveFocus()
  })

  it('is not dismissed by a Space or Enter meant for the page', async () => {
    const user = userEvent.setup()
    open()
    await shown()

    await user.keyboard(' {Enter}')

    expect(notice()).toBeInTheDocument()
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it('stays on a click outside it, as the other dialogs do', async () => {
    open()
    const dialog = await shown()
    fireEvent.click(dialog.parentElement!)
    expect(notice()).toBeInTheDocument()
  })

  it.each([
    ['Close', () => fireEvent.click(closeButton())],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('is shown once: %s closes it, and the server is told', async (_, close) => {
    const { unmount } = open()
    await shown()

    close()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    expect(mocks.close.mock.calls).toEqual([['2027-02-01']])

    unmount()
    setStudyDataUser(null)
    open()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    // This device remembers, though this answer from /me is from before the closing.
    expect(screen.getByRole('heading', { name: 'Hi, sam' })).toBeInTheDocument()
  })

  it.each([
    ['Read the privacy policy', '/privacy'],
    ['Download my data', '/settings'],
    ['Delete my account', '/settings'],
  ])('closes when "%s" is followed', async (name, to) => {
    open()
    await shown()

    fireEvent.click(screen.getByRole('link', { name }))
    await settle()
    expect(path).toBe(to)
    expect(mocks.close).toHaveBeenCalledWith('2027-02-01')

    act(() => go('/'))
    await settle()
    expect(notice()).not.toBeInTheDocument()
  })

  it('is not shown to a student who closed it on another device', async () => {
    signedIn({ privacyNoticeDate: '2027-02-01' })
    open()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it('is shown to a student who closed only the change before this one', async () => {
    signedIn({ privacyNoticeDate: '2026-05-01' })
    open()
    expect(await shown()).toBeInTheDocument()
  })

  it('tells the server what was closed here when it has a later date', async () => {
    localStorage.setItem(`nclex:privacy_notice:user:${userId}`, '2027-02-01')
    signedIn({ privacyNoticeDate: '2027-06-01' })
    open()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    expect(mocks.close.mock.calls).toEqual([['2027-02-01']])
  })

  it('tells the server at a later open if it could not at first, without asking again', async () => {
    mocks.close.mockRejectedValueOnce(new TypeError('no network'))
    const { unmount } = open()
    await shown()
    fireEvent.click(closeButton())
    await settle()
    unmount()
    setStudyDataUser(null)

    open()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    expect(mocks.close.mock.calls).toEqual([['2027-02-01'], ['2027-02-01']])
    // The answer is saved with the login, so it is not sent a third time.
    expect(localStorage.getItem('nclex:saved_login')).toContain('"privacyNoticeDate":"2027-02-01"')
  })

  it('can be closed offline, and the server is told once it is back', async () => {
    saveLogin(student())
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    mocks.getMe.mockRejectedValue(new TypeError('no network'))
    open()
    await shown()
    fireEvent.click(closeButton())
    expect(mocks.close).not.toHaveBeenCalled()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    signedIn()
    // The recheck asks /api/auth/me itself, not through api.getMe.
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json(student()))))
    await act(async () => { window.dispatchEvent(new Event('online')) })
    await settle()
    expect(mocks.close.mock.calls).toEqual([['2027-02-01']])
    expect(notice()).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('tells the server what was closed here as soon as the login is confirmed', async () => {
    localStorage.setItem(`nclex:privacy_notice:user:${userId}`, '2027-02-01')
    open()
    await settle()
    expect(notice()).not.toBeInTheDocument()
    expect(mocks.close.mock.calls).toEqual([['2027-02-01']])
  })

  it('waits for the server before trusting a saved login, while online', async () => {
    saveLogin(student())
    vi.useRealTimers()
    vi.useFakeTimers()
    on('2027-01-10')
    mocks.getMe.mockReturnValue(new Promise(() => {}))
    open()
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })

    expect(screen.getByRole('heading', { name: 'Hi, sam' })).toBeInTheDocument()
    expect(notice()).not.toBeInTheDocument()
  })

  it('is remembered for each student, through sign-out, until their account goes', async () => {
    const first = userId
    const view = open()
    await shown()
    fireEvent.click(closeButton())
    await settle()
    view.unmount()
    setStudyDataUser(null)

    userId = `${first}-other`
    signedIn()
    const other = open()
    expect(await shown()).toBeInTheDocument()
    other.unmount()
    setStudyDataUser(null)

    expect(localStorage.getItem(`nclex:privacy_notice:user:${first}`)).toBe('2027-02-01')
    clearUserStudyData(first)
    expect(localStorage.getItem(`nclex:privacy_notice:user:${first}`)).toBeNull()
  })

  it('stays closed even where nothing can be stored', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    mocks.close.mockRejectedValue(new TypeError('no network'))
    open()
    await shown()

    // The policy page unmounts the app behind the pop-up.
    fireEvent.click(screen.getByRole('link', { name: 'Read the privacy policy' }))
    act(() => go('/'))
    await settle()
    expect(notice()).not.toBeInTheDocument()
  })
})

describe('where the pop-up is never shown', () => {
  const quiet = async (at = '/') => {
    open(at)
    await settle()
    expect(notice()).not.toBeInTheDocument()
  }

  it('signed out', async () => {
    mocks.getMe.mockResolvedValue({ authenticated: false })
    await quiet()
  })

  it('on the privacy page', async () => {
    await quiet('/privacy')
    act(() => go('/'))
    expect(await shown()).toBeInTheDocument()
  })

  it('on the passkey offer', async () => {
    mocks.getMe.mockResolvedValue({ authenticated: false })
    open('/login')
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }))
    await settle()
    expect(notice()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(await shown()).toBeInTheDocument()
  })

  it('on the new-password page', async () => {
    signedIn({ mustChangePassword: true })
    await quiet()
    expect(screen.getByText('NewPasswordPage')).toBeInTheDocument()
  })

  it('to an admin viewing a student', async () => {
    signedIn({ role: 'ADMIN' })
    await quiet('/admin/view/abc')
  })

  it('while the tab reads as a student', async () => {
    startViewing('token', () => {})
    await quiet()
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it('on the exam page, where an exam to resume may still be loading, or on its results', async () => {
    await quiet('/exam')
    fireEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(notice()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await settle()
    expect(notice()).not.toBeInTheDocument()

    act(() => go('/'))
    expect(await shown()).toBeInTheDocument()
  })

  it('during a case study, nor on its results until the student has left', async () => {
    open('/ngn')
    await shown()
    // Nothing can be started under the pop-up by hand, but a hold still takes it away.
    fireEvent.click(screen.getByRole('button', { name: 'Begin' }))
    expect(notice()).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await settle()
    expect(screen.getByText('results')).toBeInTheDocument()
    expect(notice()).not.toBeInTheDocument()

    act(() => go('/'))
    expect(await shown()).toBeInTheDocument()
    expect(mocks.close).not.toHaveBeenCalled()
  })

  it('before it is known whether the welcome questions are coming', async () => {
    mocks.plan = null
    await quiet()
  })

  it('over the welcome questions', async () => {
    mocks.plan = { examDate: null, examStatus: 'NOT_SET', firstAnsweredOn: null, items: [], dailyStudyMinutes: 30 }
    await quiet()

    fireEvent.click(screen.getByRole('button', { name: 'Skip the welcome' }))
    expect(await shown()).toBeInTheDocument()
  })

  it('together with another dialog', async () => {
    await quiet('/review')
    fireEvent.click(screen.getByRole('button', { name: 'Shut it' }))
    expect(await shown()).toBeInTheDocument()
  })

  it.each(['input', 'textarea', 'select', 'editable'])('while the student is typing in a field: %s', async (field) => {
    mocks.field = field
    await quiet('/progress')
    expect(screen.getByTestId('field')).toHaveFocus()
  })

  it('once the field being typed in loses the focus', async () => {
    await quiet('/progress')
    act(() => screen.getByTestId('field').blur())
    expect(await shown()).toBeInTheDocument()
  })

  it('once the page changes from the one being typed on', async () => {
    await quiet('/progress')
    act(() => go('/'))
    expect(await shown()).toBeInTheDocument()
  })

  it('over the content setup', async () => {
    mocks.needsSetup = true
    await quiet()
  })

  it.each([
    ['the day of the announcement', '2026-12-31T12:00:00'],
    ['later', '2027-01-05T12:00:00'],
  ])('to a student whose account was made on %s', async (_, createdAt) => {
    signedIn({ createdAt: new Date(createdAt).toISOString() })
    await quiet()
  })

  it('to a student whose account was made the day before the announcement, it is', async () => {
    signedIn({ createdAt: new Date('2026-12-30T12:00:00').toISOString() })
    open()
    expect(await shown()).toBeInTheDocument()
  })

  it('with a login saved before account dates were kept', async () => {
    saveLogin(student({ createdAt: undefined, privacyNoticeDate: undefined }))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await quiet()
    expect(screen.getByRole('heading', { name: 'Hi, sam' })).toBeInTheDocument()
  })
})
