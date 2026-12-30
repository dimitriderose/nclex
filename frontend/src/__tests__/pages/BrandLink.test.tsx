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
vi.mock('../../services/api', () => ({
  api: {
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

const NAME = 'NCLEX Trainer v5, home'
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const open = (path: string) => act(async () => {
  render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
})
const brand = () => document.querySelector('.nav-brand')!

describe('the app name in the bar', () => {
  beforeEach(() => {
    localStorage.clear()
    window.scrollTo = vi.fn()
  })

  it('opens the home screen', async () => {
    await open('/review')
    const link = screen.getByRole('link', { name: NAME })
    expect(link).toHaveTextContent('NCLEX Trainer v5')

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

  it('does nothing while a case study is in progress', async () => {
    await open('/ngn')
    expect(document.documentElement).toHaveClass('case-in-progress')
    expect(screen.queryByRole('link', { name: NAME })).not.toBeInTheDocument()

    fireEvent.click(brand())
    expect(screen.getByText('Expected or not?')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('radio')[0])
    await press('Submit Answer')
    // Its only question, so this shows the results.
    expect(screen.getByRole('link', { name: NAME })).toBeInTheDocument()
  })

  it('does nothing while an exam is running', async () => {
    await open('/exam')
    expect(screen.getByRole('link', { name: NAME })).toBeInTheDocument()

    await press('Begin Exam')
    expect(document.documentElement).toHaveClass('exam-in-progress')
    expect(document.documentElement).not.toHaveClass('case-in-progress')
    expect(screen.queryByRole('link', { name: NAME })).not.toBeInTheDocument()
    fireEvent.click(brand())
    expect(screen.getByText('Which drug?')).toBeInTheDocument()

    await press('End Exam')
    await press('End Exam')
    expect(document.documentElement).not.toHaveClass('exam-in-progress')
    expect(screen.getByRole('link', { name: NAME })).toBeInTheDocument()
  })
})
