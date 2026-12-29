import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ProgressDashboard } from '../../components/ProgressDashboard'
import type { Progress } from '../../types'

// Mock CSS import
vi.mock('../../components/ProgressDashboard.css', () => ({}))

// Mock logger
vi.mock('../../services/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}))

// Mock api
const mockGetProgress = vi.fn()
const mockGetFlags = vi.fn()
vi.mock('../../services/api', () => ({
  api: {
    getProgress: () => mockGetProgress(),
    getFlags: () => mockGetFlags(),
  },
}))

function makeProgress(overrides: Partial<Progress> = {}): Progress {
  return {
    readiness: { score: 63.4 },
    readinessUnlock: null,
    questionsAnswered: 42,
    streak: 3,
    topics: [
      { topic: 'Management of Care', correct: 9, total: 10 },
      { topic: 'Pharmacological Therapies', correct: 6.5, total: 10 },
      { topic: 'Physiological Adaptation', correct: 2.6666666666666665, total: 7 },
    ],
    ncjmmSteps: [
      { step: 'recognize_cues', correct: 3, total: 4 },
      { step: 'analyze_cues', correct: 0, total: 0 },
    ],
    activity: [{ date: '2026-12-22', count: 7, correct: 5.5 }],
    today: '2026-12-22',
    examDate: null,
    readinessTrend: [],
    ...overrides,
  }
}

const renderDashboard = () => render(<ProgressDashboard />, { wrapper: MemoryRouter })

async function renderProgress(progress: Progress) {
  mockGetProgress.mockResolvedValue(progress)
  renderDashboard()
  await screen.findByText('Progress Dashboard')
}

const texts = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.textContent)

describe('ProgressDashboard', () => {
  beforeEach(() => {
    mockGetProgress.mockReset()
    mockGetFlags.mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('shows loading state initially', () => {
    mockGetProgress.mockReturnValue(new Promise(() => {})) // never resolves
    renderDashboard()
    expect(screen.getByText(/loading progress/i)).toBeInTheDocument()
  })

  it('shows the empty state when nothing has been answered', async () => {
    mockGetProgress.mockResolvedValue(makeProgress({ readiness: null, questionsAnswered: 0 }))
    renderDashboard()
    expect(await screen.findByText(/no study data yet/i)).toBeInTheDocument()
    expect(screen.getByText(/to unlock your readiness trend/)).toBeInTheDocument()
    expect(screen.getByText('Your practice by week')).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'December 2026' })).toBeInTheDocument()
  })

  it.each([
    [24, 2, '24 of 50 questions, 2 of 3 topics'],
    [80, 1, '50 of 50 questions, 1 of 3 topics'],
    [12, 5, '12 of 50 questions, 3 of 3 topics'],
  ])('shows how to unlock the score after %i answers in %i topics', async (answered, covered, line) => {
    await renderProgress(makeProgress({
      readiness: null,
      readinessUnlock: { questionsAnswered: answered, questionsNeeded: 50, topicsCovered: covered, topicsNeeded: 3 },
    }))
    expect(screen.getByText('Answer 50 questions across 3 topics to unlock your Readiness Score.')).toBeInTheDocument()
    expect(texts('.readiness-rec')).toEqual([line])
    expect(texts('.readiness-score')).toEqual([])
    expect(screen.queryByText(/pass the NCLEX|work on next/i)).not.toBeInTheDocument()
    expect(texts('.stat-value')).toEqual(['42', '3', '3'])
  })

  it('says when progress could not be loaded', async () => {
    mockGetProgress.mockRejectedValue(new Error('Network error'))
    renderDashboard()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your progress. Please try again.')
    expect(screen.queryByText(/no study data yet/i)).not.toBeInTheDocument()
  })

  it('shows the readiness and quick stats from the server', async () => {
    await renderProgress(makeProgress())
    expect(texts('.readiness-score')).toEqual(['63%'])
    expect(texts('.stat-value')).toEqual(['42', '3', '3'])
  })

  it('shows the score under its heading, without a band or a pass prediction', async () => {
    await renderProgress(makeProgress({ readiness: { score: 89.9 } }))
    expect([...document.querySelector('.readiness-card')!.children].map((e) => e.textContent)).toEqual([
      'Readiness score',
      '89%',
      'This does not tell you if you will pass the NCLEX.',
      'Work on next: Pharmacological Therapies (6.5 of 10 right)',
    ])
    expect(screen.getByRole('heading', { name: 'Readiness score' })).toBeInTheDocument()
  })

  it.each([
    [
      'the lowest share among topics with 10 or more answers',
      [
        { topic: 'Nine', correct: 0, total: 9 },
        { topic: 'Strong', correct: 30, total: 40 },
        { topic: 'Weak', correct: 9.666666666666666, total: 22 },
      ],
      'Work on next: Weak (9.7 of 22 right)',
    ],
    ['nothing without 10 answers in a topic', [{ topic: 'Nine', correct: 0, total: 9 }], 'Work on next: Not enough questions yet'],
  ])('names %s to work on next', async (_, topics, line) => {
    await renderProgress(makeProgress({ topics }))
    expect(texts('.readiness-rec')).toContain(line)
  })

  it('lists topics weakest first, with at most one decimal of credit', async () => {
    await renderProgress(makeProgress())
    expect(texts('.topic-name')).toEqual(['Physiological Adaptation', 'Pharmacological Therapies', 'Management of Care'])
    expect(texts('.topic-count')).toEqual(['(2.7/7)', '(6.5/10)', '(9/10)'])
    expect(texts('.topic-pct')).toEqual(['38%', '65%', '90%'])
  })

  it('shows each clinical judgment step, and a dash for one with no answers', async () => {
    await renderProgress(makeProgress())
    expect(texts('.ncjmm-label')).toEqual(['Recognize Cues', 'Analyze Cues'])
    expect(texts('.ncjmm-pct')).toEqual(['75%', '--'])
    expect(texts('.ncjmm-count')).toEqual(['3/4', '0/0'])
  })

  it('links each topic and step to practice', async () => {
    await renderProgress(makeProgress({
      topics: [{ topic: 'Management of Care', correct: 9, total: 10 }, { topic: 'Old Topic', correct: 1, total: 2 }],
    }))
    expect(screen.getByRole('link', { name: 'Practice Management of Care' }))
      .toHaveAttribute('href', '/?topic=Management+of+Care')
    expect(screen.queryByRole('link', { name: 'Practice Old Topic' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Practice Recognize Cues' }))
      .toHaveAttribute('href', '/?step=recognize_cues')
  })

  it('points out the weakest step with enough answers', async () => {
    await renderProgress(makeProgress({
      ncjmmSteps: [
        { step: 'recognize_cues', correct: 0, total: 9 },
        { step: 'analyze_cues', correct: 7, total: 10 },
        { step: 'prioritize_hypotheses', correct: 41, total: 100 },
      ],
    }))
    expect(texts('.focus-callout')).toEqual(['Focus area: Prioritize Hypotheses (41%) Practice this step'])
    expect(screen.getByRole('link', { name: 'Practice this step' }))
      .toHaveAttribute('href', '/?step=prioritize_hypotheses')
  })

  it('has no focus area when every step with enough answers is at 80% or more', async () => {
    await renderProgress(makeProgress({ ncjmmSteps: [{ step: 'analyze_cues', correct: 8, total: 10 }] }))
    expect(texts('.focus-callout')).toEqual([])
  })

  it('has the readiness trend after the score, then practice by week, and the study calendar last', async () => {
    await renderProgress(makeProgress({ examDate: '2027-01-31', readinessTrend: [{ date: '2026-10-01', score: 50 }] }))
    expect(texts('.progress-dashboard > *:nth-child(2) + section h3')).toEqual(['Readiness Trend'])
    expect(texts('.readiness-trend + section h3')).toEqual(['Your practice by week'])
    expect(screen.getByText('Your exam is on Jan 31, 2027 (in 40 days)')).toBeInTheDocument()
    expect(screen.getByText('December 22: 7 questions, part of your current streak')).toBeInTheDocument()
    expect(texts('.progress-dashboard > section:last-child h3')).toEqual(['Study Calendar'])
  })
})

describe('ProgressDashboard with an older backend', () => {
  beforeEach(() => {
    mockGetProgress.mockReset()
    mockGetFlags.mockReset().mockResolvedValue([])
  })

  const older = (overrides: Partial<Progress> = {}) => {
    const progress: Partial<Progress> = makeProgress(overrides)
    delete progress.today
    delete progress.examDate
    delete progress.readinessTrend
    return progress as Progress
  }

  const expectNoTrendOrCalendar = () => {
    expect(screen.queryByText('Readiness Trend')).not.toBeInTheDocument()
    expect(screen.queryByText('Your practice by week')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  }

  it('leaves out the trend and calendar and keeps the rest of the page', async () => {
    await renderProgress(older())
    expectNoTrendOrCalendar()
    expect(screen.getByText('63%')).toBeInTheDocument()
    expect(screen.getByText('Topic Accuracy')).toBeInTheDocument()
    expect(await screen.findByText('Flagged Questions')).toBeInTheDocument()
  })

  it('leaves out only practice by week when activity has no credit', async () => {
    const activity = [{ date: '2026-12-22', count: 7 }] as Progress['activity']
    await renderProgress(makeProgress({ activity }))
    expect(screen.queryByText('Your practice by week')).not.toBeInTheDocument()
    expect(screen.getByText('Readiness Trend')).toBeInTheDocument()
    expect(screen.getByText('Study Calendar')).toBeInTheDocument()
  })

  it('does the same before any question is answered', async () => {
    mockGetProgress.mockResolvedValue(older({ readiness: null, questionsAnswered: 0 }))
    renderDashboard()
    expect(await screen.findByText(/no study data yet/i)).toBeInTheDocument()
    expectNoTrendOrCalendar()
  })
})

describe('ProgressDashboard flagged questions', () => {
  const flag = (id: string, category: string, nextReviewDate = '2020-01-01T00:00:00Z', repetitionCount = 0) => ({
    id, userId: 'u1', topic: 'T', question: {}, category, notes: null, questionId: id,
    nextReviewDate, repetitionCount, createdAt: '', updatedAt: '',
  })
  const later = '2099-01-01T00:00:00Z'

  beforeEach(() => {
    localStorage.clear()
    mockGetProgress.mockReset().mockResolvedValue(makeProgress())
    mockGetFlags.mockReset()
  })

  it('counts active flags and what is due, with a link to review', async () => {
    mockGetFlags.mockResolvedValue([
      flag('a', 'CONFUSED'), flag('b', 'CONFUSED', later), flag('c', 'GUESSED'),
      flag('d', 'REVIEW', later), flag('e', 'REVIEW', undefined, 3),
      flag('f', 'FLASHCARD'), flag('g', 'FLASHCARD', later),
    ])
    renderDashboard()

    expect(await screen.findByText('Confused: 2 (1 due for review)')).toBeInTheDocument()
    expect(screen.getByText('Guessed: 1 (1 due for review)')).toBeInTheDocument()
    expect(screen.getByText('Review later: 1 (0 due for review)')).toBeInTheDocument()
    expect(screen.getByText('Flashcards due: 1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start review session' })).toHaveAttribute('href', '/review')
  })

  it('has an empty state, also before any question is answered', async () => {
    mockGetProgress.mockResolvedValue(makeProgress({ readiness: null, questionsAnswered: 0 }))
    mockGetFlags.mockResolvedValue([])
    renderDashboard()

    expect(await screen.findByText(/No flagged questions yet\./)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('keeps the rest of the page when flags cannot be loaded', async () => {
    mockGetFlags.mockRejectedValue(new Error('boom'))
    renderDashboard()

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your flagged questions.')
    expect(screen.getByText('Progress Dashboard')).toBeInTheDocument()
  })
})
