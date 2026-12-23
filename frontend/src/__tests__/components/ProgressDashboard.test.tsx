import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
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
vi.mock('../../services/api', () => ({
  api: {
    getProgress: () => mockGetProgress(),
  },
}))

function makeProgress(overrides: Partial<Progress> = {}): Progress {
  return {
    readiness: { score: 63.4, band: 'Borderline', recommendation: 'Keep going.' },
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
    activity: [{ date: '2026-12-22', count: 7 }],
    ...overrides,
  }
}

async function renderProgress(progress: Progress) {
  mockGetProgress.mockResolvedValue(progress)
  render(<ProgressDashboard />)
  await screen.findByText('Progress Dashboard')
}

const texts = (selector: string) => [...document.querySelectorAll(selector)].map((e) => e.textContent)

describe('ProgressDashboard', () => {
  beforeEach(() => {
    mockGetProgress.mockReset()
  })

  it('shows loading state initially', () => {
    mockGetProgress.mockReturnValue(new Promise(() => {})) // never resolves
    render(<ProgressDashboard />)
    expect(screen.getByText(/loading progress/i)).toBeInTheDocument()
  })

  it('shows the empty state when nothing has been answered', async () => {
    mockGetProgress.mockResolvedValue(makeProgress({ readiness: null, questionsAnswered: 0 }))
    render(<ProgressDashboard />)
    expect(await screen.findByText(/no study data yet/i)).toBeInTheDocument()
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
    expect(screen.queryByText(/borderline/i)).not.toBeInTheDocument()
    expect(texts('.stat-value')).toEqual(['42', '3', '3'])
  })

  it('says when progress could not be loaded', async () => {
    mockGetProgress.mockRejectedValue(new Error('Network error'))
    render(<ProgressDashboard />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your progress. Please try again.')
    expect(screen.queryByText(/no study data yet/i)).not.toBeInTheDocument()
  })

  it('shows the readiness and quick stats from the server', async () => {
    await renderProgress(makeProgress())
    expect(texts('.readiness-score')).toEqual(['63%'])
    expect(screen.getByText('Borderline (60-74)')).toBeInTheDocument()
    expect(screen.getByText('Keep going.')).toBeInTheDocument()
    expect(texts('.stat-value')).toEqual(['42', '3', '3'])
  })

  it.each([
    [59.9, 'Low', '59%', 'Low (<60)'],
    [74.9, 'Borderline', '74%', 'Borderline (60-74)'],
    [89.5, 'High', '89%', 'High (75-89)'],
    [90, 'Very High', '90%', 'Very High (90+)'],
  ] as const)('rounds %s down so it stays within the %s band', async (score, band, shown, label) => {
    await renderProgress(makeProgress({ readiness: { score, band, recommendation: 'R' } }))
    expect(texts('.readiness-score')).toEqual([shown])
    expect(screen.getByText(label)).toBeInTheDocument()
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

  it('charts the daily activity', async () => {
    await renderProgress(makeProgress())
    expect(screen.getByTitle('2026-12-22: 7 questions')).toBeInTheDocument()
    expect(screen.getByText('12-22')).toBeInTheDocument()
  })
})
