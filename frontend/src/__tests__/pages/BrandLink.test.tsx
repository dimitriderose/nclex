import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import type { NGNCaseStudy } from '../../types/content'

vi.mock('../../pages/TodayPage', () => ({
  TodayPage: () => <label>Note<input /></label>,
}))
vi.mock('../../pages/ReviewPage', () => ({ ReviewPage: () => <div>ReviewPage</div> }))

const caseStudy: NGNCaseStudy = {
  id: 'cs1',
  title: 'Heart Failure Case',
  scenario: 'A patient has shortness of breath.',
  tabs: [{ id: 't', label: 'Nurses Notes', content: 'Anxious.', type: 'nurses_notes' }],
  questions: [{
    id: 'q1',
    type: 'matrix_multiple_choice',
    prompt: 'Expected or not?',
    data: { rows: ['Elevated BNP'], columns: ['Expected', 'Unexpected'], correctSelections: { 'Elevated BNP': 'Expected' } },
    correctAnswer: null,
    rationale: 'Expected in heart failure.',
    ncjmmStep: 'recognize_cues',
    maxScore: 1,
  }],
  topic: 'Cardiovascular',
  source: 'OpenStax',
  safetyValidated: true,
  createdAt: '2026-01-01T00:00:00Z',
}
vi.mock('../../pages/NGNCasePage', async () => {
  const { NGNCaseStudyComponent } = await import('../../components/NGNCaseStudy')
  return { NGNCasePage: () => <NGNCaseStudyComponent caseStudy={caseStudy} onAnswer={() => {}} /> }
})
vi.mock('../../components/OfflineBanner', () => ({ OfflineBanner: () => null, SyncStatusIndicator: () => null }))
vi.mock('../../pages/PracticePage', () => ({ PracticePage: () => <div>PracticePage</div> }))
vi.mock('../../services/api', () => ({
  api: {
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
    getMe: () => Promise.resolve({ authenticated: true, userId: 'u1', email: 'sam@example.com', role: 'STUDENT' }),
  },
}))
vi.mock('../../services/content-setup', () => ({ contentSetup: { needsSetup: () => false } }))

const question = {
  questionId: 'e1',
  questionNumber: 1,
  topic: 'Pharmacological Therapies',
  difficulty: 0.5,
  difficultyLabel: 'Medium',
  stem: 'Which drug?',
  options: [{ id: 'A', text: 'Digoxin' }, { id: 'B', text: 'Aspirin' }],
  type: 'MC',
}
vi.mock('../../services/exam-api', () => ({
  examApi: {
    getCurrentExam: () => Promise.resolve(null),
    startExam: () => Promise.resolve({
      sessionId: 's1', timeLimitMinutes: 300, elapsedSeconds: 0,
      currentQuestion: question, currentDifficulty: 0.5, questionCount: null,
    }),
    finishExam: () => Promise.resolve({ sessionId: 's1', status: 'COMPLETED', totalQuestions: 0, correctCount: 0 }),
  },
}))

const NAME = 'NCLEX Trainer, home'
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const open = (path: string) => act(async () => {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
})
const dialog = () => screen.queryByRole('alertdialog')
const places = () => document.querySelector('.nav-places')
// Both history.back() and the popstate it causes are asynchronous.
const browserBack = () => act(async () => {
  window.history.back()
  await new Promise((resolve) => setTimeout(resolve, 50))
})
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })

const CASE_WORDS = ['Leave this case study?', 'Your answers in it will be lost.']
const EXAM_WORDS = ['Leave the exam?', 'Your answers are saved, but the clock keeps running.']

const expectAsking = ([title, body]: string[]) => {
  expect(screen.getByRole('alertdialog', { name: title })).toHaveAccessibleDescription(body)
  expect(screen.getByRole('button', { name: 'Stay' })).toHaveFocus()
}

const startExam = async () => {
  await open('/exam')
  await press('Begin Exam')
}

describe('the app name in the bar', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '')
    window.scrollTo = vi.fn()
  })

  it('opens the home screen', async () => {
    await open('/review')
    const link = screen.getByRole('link', { name: NAME })
    expect(link).toHaveTextContent('NCLEX Trainer')

    await act(async () => { fireEvent.click(link) })
    expect(screen.getByLabelText('Note')).toBeInTheDocument()
    expect(screen.queryByText('ReviewPage')).not.toBeInTheDocument()
  })

  it('keeps what is on the home screen when pressed there', async () => {
    await open('/')
    const note = screen.getByLabelText('Note')
    fireEvent.change(note, { target: { value: 'half written' } })

    await act(async () => { fireEvent.click(screen.getByRole('link', { name: NAME })) })
    expect(screen.getByLabelText('Note')).toBe(note)
    expect(note).toHaveValue('half written')
  })
})

describe('during a case study', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '')
    window.scrollTo = vi.fn()
  })

  it('has only the logo, its name and Leave in the bar, and starts at the top', async () => {
    document.documentElement.scrollTop = 300
    await open('/ngn')

    expect(document.documentElement).toHaveClass('case-in-progress')
    expect(screen.getByText('Case study')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Leave' })).toBeInTheDocument()
    expect(places()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Account:/ })).not.toBeInTheDocument()
    expect(document.documentElement.scrollTop).toBe(0)
  })

  it.each(['Leave', NAME])('asks before %s, and Stay keeps the answers', async (name) => {
    await open('/ngn')
    fireEvent.click(screen.getAllByRole('radio')[0])
    const button = screen.getByRole('button', { name })
    button.focus()

    await press(name)
    expectAsking(CASE_WORDS)
    await press('Stay')

    expect(dialog()).not.toBeInTheDocument()
    expect(button).toHaveFocus()
    expect(screen.getAllByRole('radio')[0]).toBeChecked()
  })

  it('stays on Escape', async () => {
    await open('/ngn')
    await press('Leave')

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByText('Expected or not?')).toBeInTheDocument()
  })

  it('starts afresh after Leave', async () => {
    await open('/ngn')
    fireEvent.click(screen.getAllByRole('radio')[0])

    await press('Leave')
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Leave' })[1]) })
    await settle()

    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getAllByRole('radio')[0]).not.toBeChecked()
  })

  it('goes to Today after the logo and Leave', async () => {
    await open('/ngn')

    await press(NAME)
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Leave' })[1]) })
    await settle()

    expect(screen.getByLabelText('Note')).toBeInTheDocument()
    expect(places()).toBeInTheDocument()
  })

  it('has the usual bar again once finished, and nothing asks', async () => {
    await open('/ngn')
    fireEvent.click(screen.getAllByRole('radio')[0])
    await press('Submit Answer')
    await settle()

    expect(places()).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: NAME })) })
    expect(dialog()).not.toBeInTheDocument()
    expect(screen.getByLabelText('Note')).toBeInTheDocument()
  })

  it('asks on Back, and stays on the case', async () => {
    await open('/ngn')
    fireEvent.click(screen.getAllByRole('radio')[0])

    await browserBack()
    expectAsking(CASE_WORDS)
    expect(window.history.state.leaveGuard).toBe(true)
    await press('Stay')
    expect(screen.getAllByRole('radio')[0]).toBeChecked()

    // And again, every time.
    await browserBack()
    expectAsking(CASE_WORDS)
  })

  it('goes back after Back and Leave, to Today when the app has nowhere earlier', async () => {
    await open('/ngn')

    await browserBack()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Leave' })[1]) })
    await settle()

    expect(screen.getByLabelText('Note')).toBeInTheDocument()
  })

  it('goes where Back was going when there is an earlier page', async () => {
    window.history.replaceState({ idx: 3 }, '')
    const go = vi.spyOn(window.history, 'go')
    await open('/ngn')

    await browserBack()
    go.mockClear()
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Leave' })[1]) })
    await settle()

    expect(go).toHaveBeenCalledWith(-1)
    go.mockRestore()
  })
})

describe('during an exam', () => {
  beforeEach(() => {
    localStorage.clear()
    window.history.replaceState(null, '')
    window.scrollTo = vi.fn()
  })

  it('asks with its own words, and the exam carries on', async () => {
    await open('/exam')
    expect(places()).toBeInTheDocument()

    await press('Begin Exam')
    expect(screen.getByText('Practice exam', { selector: '.nav-held-title' })).toBeInTheDocument()
    expect(places()).not.toBeInTheDocument()
    await press('Leave')
    expectAsking(EXAM_WORDS)
    await press('Stay')
    await browserBack()
    expectAsking(EXAM_WORDS)
    await press('Stay')

    expect(screen.getByText('Which drug?')).toBeInTheDocument()
  })

  it('returns to the start screen after Leave', async () => {
    await startExam()

    await press('Leave')
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Leave' })[1]) })
    await settle()

    expect(screen.getByRole('button', { name: 'Begin Exam' })).toBeInTheDocument()
    expect(places()).toBeInTheDocument()
  })

  it('has the usual bar again once ended, and nothing asks', async () => {
    await startExam()

    await press('End Exam')
    await press('End Exam')
    await settle()

    expect(document.documentElement).not.toHaveClass('exam-in-progress')
    expect(window.history.state?.leaveGuard).toBeUndefined()
    expect(places()).toBeInTheDocument()
  })
})
