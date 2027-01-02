import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ProgressDashboard } from '../../components/ProgressDashboard'
import { ExamSimulation } from '../../components/ExamSimulation'
import { LibrarySearch } from '../../components/LibrarySearch'
import { DownloadDataRow } from '../../components/DownloadDataRow'
import { StudyPlanPage } from '../../pages/StudyPlanPage'
import { SettingsPage } from '../../pages/SettingsPage'
import { TodayPage } from '../../pages/TodayPage'
import { PracticePage } from '../../pages/PracticePage'
import { ReportQuestion } from '../../components/ReportQuestion'
import { offlineBank } from '../../services/offline-bank'
import { syncQueue } from '../../services/sync-queue'
import type { Connection } from '../../services/connection'
import type { AuthUser } from '../../types'
import type { GeneratedQuestion } from '../../types/content'

// The connection as each test sets it. connection.test.ts covers how it is decided.
const fake = vi.hoisted(() => ({
  state: 'online' as Connection,
  changes: new Set<() => void>(),
  returns: new Set<() => void>(),
}))
vi.mock('../../services/connection', () => {
  const add = (set: Set<() => void>, listener: () => void) => {
    const entry = () => listener()
    set.add(entry)
    return () => { set.delete(entry) }
  }
  return {
    getConnection: () => fake.state,
    onConnectionChange: (l: () => void) => add(fake.changes, l),
    onReconnect: (l: () => void) => add(fake.returns, l),
    noteNoAnswer: () => {},
    noteAnswer: () => {},
    connectionLoss: (err: unknown) => (err instanceof TypeError ? (fake.state === 'offline' ? 'offline' : 'server-down') : null),
  }
})

const api = vi.hoisted(() => ({
  getProgress: vi.fn(), getFlags: vi.fn(), getStudyPlan: vi.fn(), searchTextbooks: vi.fn(),
  listPasskeys: vi.fn(), getTwoFactor: vi.fn(), submitReport: vi.fn(), appendHistory: vi.fn(), findTextbookChapters: vi.fn(), getQuestionFlag: vi.fn(),
}))
vi.mock('../../services/api', () => ({ api }))
const examApi = vi.hoisted(() => ({
  getCurrentExam: vi.fn(), startExam: vi.fn(), submitAnswer: vi.fn(), finishExam: vi.fn(),
  getExamState: vi.fn(), getExamHistory: vi.fn(),
}))
vi.mock('../../services/exam-api', () => ({ examApi }))
const questions = vi.hoisted(() => ({ generate: vi.fn(), generateBatch: vi.fn(), getSubtopics: vi.fn() }))
vi.mock('../../services/question-service', () => ({ questionService: questions }))
vi.mock('../../services/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
const go = async (state: Connection) => {
  await act(async () => {
    fake.state = state
    fake.changes.forEach((l) => l())
    if (state === 'online') fake.returns.forEach((l) => l())
  })
  await settle()
}
const show = async (ui: JSX.Element) => {
  render(ui, { wrapper: MemoryRouter })
  await settle()
}
const click = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
const noAnswer = () => new TypeError('Failed to fetch')
const text = () => document.body.textContent

beforeEach(() => {
  fake.state = 'online'
  localStorage.clear()
  vi.resetAllMocks()
  api.getFlags.mockResolvedValue([])
  api.listPasskeys.mockResolvedValue([])
  api.getTwoFactor.mockReturnValue(new Promise(() => {}))
  api.getQuestionFlag.mockReturnValue(new Promise(() => {}))
  api.findTextbookChapters.mockResolvedValue([])
  questions.getSubtopics.mockResolvedValue([])
  questions.generateBatch.mockResolvedValue([])
})

describe('a screen that could not load', () => {
  it.each([
    ['progress', <ProgressDashboard key="p" />, api.getProgress],
    ['plan', <StudyPlanPage key="s" />, api.getStudyPlan],
  ])('says so for %s and loads it when the connection returns', async (what, ui, load) => {
    load.mockRejectedValue(noAnswer())
    fake.state = 'server-down'
    await show(ui)
    expect(screen.getByRole('alert').textContent).toBe(`Can't reach the server. Your ${what} will show when it's back.`)

    await go('offline')
    expect(screen.getByRole('alert').textContent).toBe(`You're offline. Your ${what} will show when you reconnect.`)

    load.mockReturnValue(new Promise(() => {}))
    const calls = load.mock.calls.length
    await go('online')
    expect(load).toHaveBeenCalledTimes(calls + 1)
  })
})

describe('answers still being sent', () => {
  it.each([
    ['Progress', <ProgressDashboard key="p" />, api.getProgress],
    ['the study plan', <StudyPlanPage key="s" />, api.getStudyPlan],
  ])('hold %s up for a few seconds at most', async (_name, ui, load) => {
    vi.useFakeTimers()
    const settled = vi.spyOn(syncQueue, 'settled').mockReturnValue(new Promise(() => {}))
    load.mockReturnValue(new Promise(() => {}))
    render(ui, { wrapper: MemoryRouter })
    await act(() => vi.advanceTimersByTimeAsync(2_900))
    expect(load).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(200))
    expect(load).toHaveBeenCalledTimes(1)
    settled.mockRestore()
    vi.useRealTimers()
  })
})

describe('the exam, disconnected', () => {
  const question = (id: string) => ({ questionId: id, stem: `Stem ${id}`, type: 'MC', options: [{ id: 'A', text: 'Option A' }] })
  const begin = async () => {
    examApi.getCurrentExam.mockResolvedValue(null)
    examApi.startExam.mockResolvedValue({ sessionId: 'e1', currentQuestion: question('q1'), timeLimitMinutes: 300, elapsedSeconds: 0, questionCount: null })
    await show(<ExamSimulation />)
    await click('Begin Exam')
    fireEvent.click(screen.getByText('Option A'))
  }
  const saved = { examContinues: true, nextQuestion: question('q2'), questionsAnswered: 1, elapsedSeconds: 9 }

  it('cannot start, says the clock may be running, and hides View History', async () => {
    examApi.getCurrentExam.mockRejectedValue(noAnswer())
    fake.state = 'server-down'
    await show(<ExamSimulation />)
    expect(text()).toContain("Can't reach the server. Exams can't start until it's back.")
    expect(text()).toContain('If you already started one, its clock is still running.')
    expect(screen.queryByRole('button', { name: 'View History' })).not.toBeInTheDocument()

    await go('offline')
    expect(text()).toContain("You're offline. Exams need a connection.")

    examApi.getCurrentExam.mockResolvedValue(null)
    await go('online')
    expect(screen.getByRole('button', { name: 'Begin Exam' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'View History' })).toBeInTheDocument()
  })

  it('sends a pressed Next once when the connection returns', async () => {
    await begin()
    examApi.submitAnswer.mockRejectedValueOnce(noAnswer()).mockResolvedValue(saved)
    await click('Next')
    expect(screen.getByRole('alert').textContent).toBe(
      "Can't reach the server. Your answer is still here, and the clock is still running.",
    )
    await go('server-down')
    await go('online')
    expect(examApi.submitAnswer).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Stem q2')).toBeInTheDocument()
    await go('server-down')
    await go('online')
    expect(examApi.submitAnswer).toHaveBeenCalledTimes(2)
  })

  it('does not end an exam the student chose to keep going with', async () => {
    await begin()
    examApi.finishExam.mockRejectedValue(noAnswer())
    await click('End Exam')
    await click('End Exam')
    await click('Keep Going')
    await go('server-down')
    await go('online')
    expect(examApi.finishExam).toHaveBeenCalledTimes(1)
  })

  it('finishes a pressed End Exam when the connection returns', async () => {
    await begin()
    examApi.finishExam.mockRejectedValueOnce(noAnswer()).mockResolvedValue({ status: 'COMPLETED', correctCount: 1, totalQuestions: 1, startedAt: '2027-01-01T00:00:00Z' })
    await click('End Exam')
    await click('End Exam')
    await go('server-down')
    await go('online')
    expect(screen.getByRole('heading', { name: '1 of 1 right' })).toBeInTheDocument()
  })
})

describe('library search', () => {
  it('says the server cannot be reached and searches again on return', async () => {
    api.searchTextbooks.mockRejectedValueOnce(noAnswer()).mockResolvedValue({ results: [], notFound: [] })
    fake.state = 'server-down'
    render(<LibrarySearch />, { wrapper: ({ children }) => <MemoryRouter initialEntries={['/?q=heart']}>{children}</MemoryRouter> })
    await settle()
    expect(screen.getByRole('alert').textContent).toBe("Can't reach the server. Search will work when it's back.")
    await go('online')
    expect(text()).toContain('Nothing found for "heart".')
  })
})

describe('settings, disconnected', () => {
  const user = { email: 'a@b.com', displayName: 'Marcus' } as AuthUser
  const page = <SettingsPage user={user} onUserChanged={() => {}} onAccountDeleted={() => {}} />

  it('says it once, and turns off what needs the server but not the links', async () => {
    api.getStudyPlan.mockRejectedValue(noAnswer())
    fake.state = 'server-down'
    await show(page)
    expect(text()).toContain("Can't reach the server. You can make changes when it's back.")
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    for (const name of ['Change name', 'Change email', 'Change password', 'Change question type', 'Download my data', 'Delete my account']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    expect(screen.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy')

    await go('offline')
    expect(text()).toContain("You're offline. You can make changes when you reconnect.")

    api.getStudyPlan.mockResolvedValue({ examDate: null, dailyStudyMinutes: 30 })
    await go('online')
    expect(screen.getByRole('button', { name: 'Change exam date' })).toBeEnabled()
    expect(text()).not.toContain('You can make changes')
  })

  it('keeps what was typed in an open form', async () => {
    api.getStudyPlan.mockResolvedValue({ examDate: null, dailyStudyMinutes: 30 })
    await show(page)
    await click('Change name')
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Sam' } })
    await go('server-down')
    expect(screen.getByLabelText('Display name')).toHaveValue('Sam')
    expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('keeps the warning that a change may have been made', async () => {
    const unconfirmed = 'The server took too long to answer. Reload the page to check whether the change was made.'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'offline', message: unconfirmed }), { status: 503 })))
    await show(<DownloadDataRow />)
    await click('Download my data')
    await go('server-down')
    expect(screen.getByRole('alert').textContent).toBe(unconfirmed)
    vi.unstubAllGlobals()
  })

  it('drops a download failure for want of a connection once the sign says it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(noAnswer()))
    await show(<DownloadDataRow />)
    await click('Download my data')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await go('server-down')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe("Today's last line", () => {
  it.each([
    [2, "Can't reach the server. You can still practice 2 questions."],
    [0, "Can't reach the server, and nothing is saved on this device yet."],
  ])('says what still works with %i saved', async (n, line) => {
    offlineBank.setBank(Array.from({ length: n }, (_, i) => ({ id: `q${i}`, stem: `s${i}`, topic: 't', type: 'mc', options: [{ id: 'a' }, { id: 'b' }] })) as unknown as GeneratedQuestion[])
    api.getStudyPlan.mockRejectedValue(noAnswer())
    fake.state = 'server-down'
    await show(<TodayPage greetingName="Sam" />)
    expect(document.querySelector('.today-offline')!.textContent).toBe(line)
  })
})

describe('new questions when only the AI is down', () => {
  const down = Object.assign(new Error('Could not generate a question.'), { status: 502, fromServer: true })

  it('says so, and offers saved questions and Review', async () => {
    questions.generate.mockRejectedValue(down)
    await show(<PracticePage />)
    // Saved after the topic's own search came up empty, and of another topic.
    await click('New Question')
    expect(text()).toContain("New questions can't be written right now.")
    expect(screen.getByRole('link', { name: 'Go to Review' })).toHaveAttribute('href', '/review')
    expect(screen.queryByRole('button', { name: 'Practice saved questions' })).not.toBeInTheDocument()

    offlineBank.setBank([{ id: 'x', type: 'mc', stem: 'A saved stem', topic: 'Elsewhere', options: [{ id: 'A', text: 'a', isCorrect: true }, { id: 'B', text: 'b', isCorrect: false }], rationale: '' }] as unknown as GeneratedQuestion[])
    await click('New Question')
    await click('Practice saved questions')
    expect(screen.getByText('A saved stem')).toBeInTheDocument()
  })
})

describe('reporting a question', () => {
  const report = async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true }
    HTMLDialogElement.prototype.close = function () { this.open = false }
    await show(<ReportQuestion topic="t" questionData={{ id: 'q' }} />)
    fireEvent.click(screen.getByRole('button', { name: /Report question/ }))
    fireEvent.click(screen.getAllByRole('radio')[0])
    await click('Submit Report')
  }

  it.each([
    ['nothing answers', new TypeError('Failed to fetch')],
    ['a gateway answers', Object.assign(new TypeError('Bad gateway'), { status: 502 })],
  ])('saves it and says the server cannot be reached when %s', async (_name, error) => {
    api.submitReport.mockRejectedValue(error)
    await report()
    expect(screen.getByRole('status').textContent).toBe(
      "Can't reach the server. Your report is saved and will be sent when it's back.",
    )
    expect(syncQueue.getQueue().map((item) => item.type)).toEqual(['report_create'])
  })
})

describe('no saved question and no connection', () => {
  it.each([
    ['server-down', "Can't reach the server, and no saved question fits these choices. Try another topic."],
    ['offline', "You're offline, and no saved question fits these choices. Try another topic."],
  ] as const)('says so when %s', async (state, words) => {
    questions.generate.mockRejectedValue(noAnswer())
    fake.state = state
    await show(<PracticePage />)
    await click('New Question')
    expect(text()).toContain(words)
  })

  it('keeps Try again for a plan question the AI could not write', async () => {
    questions.generate.mockRejectedValue(Object.assign(new Error('no'), { status: 502, fromServer: true }))
    await show(<PracticePage planned={{ topic: 'Pharmacological Therapies', count: 5 }} />)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to Review' })).toBeInTheDocument()
  })
})
