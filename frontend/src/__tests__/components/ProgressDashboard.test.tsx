import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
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
    mockGetProgress.mockResolvedValue(makeProgress({ questionsAnswered: 0, topics: [] }))
    renderDashboard()
    expect(await screen.findByText(/no study data yet/i)).toBeInTheDocument()
    expect(screen.queryByText('Your practice so far')).not.toBeInTheDocument()
    expect(screen.queryByText(/your exam/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Practice by week')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('says when progress could not be loaded', async () => {
    mockGetProgress.mockRejectedValue(new Error('Network error'))
    renderDashboard()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your progress. Please try again.')
    expect(screen.queryByText(/no study data yet/i)).not.toBeInTheDocument()
  })

  const card = () => document.querySelector('.practice-summary') as HTMLElement
  const lines = () => texts('.practice-summary li')

  it('shows one card with the count right and the day streak', async () => {
    await renderProgress(makeProgress({
      topics: [
        { topic: 'Management of Care', correct: 40, total: 80 },
        { topic: 'Pharmacological Therapies', correct: 20, total: 40 },
      ],
    }))
    expect(screen.getByRole('heading', { name: 'Your practice so far' })).toBeInTheDocument()
    expect(texts('.practice-total')).toEqual(['60 of 120 right'])
    expect(card()).toHaveTextContent('3-day streak')
  })

  it('adds up partial credit, with at most one decimal', async () => {
    await renderProgress(makeProgress())
    expect(texts('.practice-total')).toEqual(['18.2 of 27 right'])
  })

  it('names up to 3 topics under 80%, lowest share first', async () => {
    await renderProgress(makeProgress({
      topics: [
        { topic: 'Management of Care', correct: 7, total: 10 },
        { topic: 'Pharmacological Therapies', correct: 9, total: 22 },
        { topic: 'Physiological Adaptation', correct: 9.666666666666666, total: 20 },
        { topic: 'Psychosocial Integrity', correct: 6, total: 10 },
      ],
    }))
    expect(card()).toHaveTextContent('Topics to work on:')
    expect(lines()).toEqual([
      'Pharmacological Therapies (9 of 22 right)',
      'Physiological Adaptation (9.7 of 20 right)',
      'Psychosocial Integrity (6 of 10 right)',
    ])
  })

  it('counts a topic from its 10th answer, and leaves out one at exactly 80%', async () => {
    await renderProgress(makeProgress({
      topics: [
        { topic: 'Nine', correct: 0, total: 9 },
        { topic: 'Ten', correct: 0, total: 10 },
        { topic: 'Eighty', correct: 8, total: 10 },
      ],
    }))
    expect(lines()).toEqual(['Ten (0 of 10 right)'])
  })

  it.each([
    ['there are not enough questions with 9 answers', [{ topic: 'Nine', correct: 0, total: 9 }], 'Not enough questions yet'],
    ['none stand out at 80% or more', [{ topic: 'Eighty', correct: 8, total: 10 }, { topic: 'Nine', correct: 0, total: 9 }], 'none stand out right now'],
  ])('says %s', async (_, topics, words) => {
    await renderProgress(makeProgress({ topics }))
    expect(within(card()).getByText(`Topics to work on: ${words}`)).toBeInTheDocument()
    expect(lines()).toEqual([])
  })

  it('links a topic to work on to practice, unless it cannot be practiced', async () => {
    await renderProgress(makeProgress({
      topics: [{ topic: 'Management of Care', correct: 5, total: 10 }, { topic: 'Old Topic', correct: 1, total: 10 }],
    }))
    expect(lines()).toEqual(['Old Topic (1 of 10 right)', 'Management of Care (5 of 10 right)'])
    expect(within(card()).getAllByRole('link')).toHaveLength(1)
    expect(within(card()).getByRole('link', { name: 'Practice Management of Care (5 of 10 right)' }))
      .toHaveAttribute('href', '/?topic=Management+of+Care')
  })

  it('says nothing about a streak of none', async () => {
    await renderProgress(makeProgress({ streak: 0 }))
    expect(card()).not.toHaveTextContent('streak')
  })

  it.each([
    ['2027-01-31', 'Your exam is on Jan 31, 2027 (in 40 days)'],
    ['2026-12-23', 'Your exam is on Dec 23, 2026 (in 1 day)'],
    ['2026-12-22', 'Your exam is today'],
    ['2026-12-01', 'Your exam was on Dec 1, 2026'],
  ])('captions an exam on %s', async (examDate, caption) => {
    await renderProgress(makeProgress({ examDate }))
    expect(within(card()).getByText(caption)).toBeInTheDocument()
  })

  it('captions the exam before any question is answered', async () => {
    mockGetProgress.mockResolvedValue(makeProgress({ questionsAnswered: 0, topics: [], examDate: '2027-01-31' }))
    renderDashboard()
    expect(await screen.findByText('Your exam is on Jan 31, 2027 (in 40 days)')).toBeInTheDocument()
  })

  it.each([0, 42])('says nothing about readiness with %i answers', async (questionsAnswered) => {
    mockGetProgress.mockResolvedValue(makeProgress({ questionsAnswered, examDate: '2027-01-31' }))
    renderDashboard()
    await screen.findByText('Flagged questions')
    expect(document.body.textContent).not.toMatch(/readiness/i)
  })

  const fills = () => [...document.querySelectorAll<HTMLElement>('.topic-bar-fill')].map((e) => e.style.background)
  const region = (title: string) => screen.getByText(title, { selector: 'summary h3' }).closest('details') as HTMLElement
  const names = (within_: HTMLElement) => [...within_.querySelectorAll('.topic-name')].map((e) => e.textContent)
  const counts = (within_: HTMLElement) => [...within_.querySelectorAll('.topic-count')].map((e) => e.textContent)
  const topicList = () => screen.getByRole('region', { name: 'Your topics' })

  it('lists topics weakest first in counts, unpracticed last', async () => {
    await renderProgress(makeProgress({
      topics: [{ topic: 'New', correct: 0, total: 0 }, ...makeProgress().topics, { topic: 'Newer', correct: 0, total: 0 }],
    }))
    expect(names(topicList())).toEqual([
      'Physiological Adaptation', 'Pharmacological Therapies', 'Management of Care', 'New', 'Newer',
    ])
    expect(counts(topicList())).toEqual([
      '2.7 of 7 right', '6.5 of 10 right', '9 of 10 right', 'Not practiced yet', 'Not practiced yet',
    ])
    expect(document.body.textContent).not.toContain('%')
  })

  it('colours a bar only from the 10th answer', async () => {
    await renderProgress(makeProgress({
      topics: [
        { topic: 'Few', correct: 0, total: 9 },
        { topic: 'Low', correct: 5, total: 10 },
        { topic: 'Middle', correct: 7, total: 10 },
        { topic: 'High', correct: 9, total: 10 },
      ],
      ncjmmSteps: [],
    }))
    expect(fills()).toEqual(['rgb(100, 116, 139)', 'rgb(220, 38, 38)', 'rgb(217, 119, 6)', 'rgb(22, 163, 74)'])
  })

  it('shows each clinical judgment step in a closed section', async () => {
    await renderProgress(makeProgress())
    const steps = region('Clinical judgment steps')
    expect(steps).not.toHaveAttribute('open')
    expect(names(steps)).toEqual(['Recognize Cues', 'Analyze Cues'])
    expect(counts(steps)).toEqual(['3 of 4 right', 'Not practiced yet'])
  })

  it('links each topic and step to practice, described by its count', async () => {
    await renderProgress(makeProgress({
      topics: [{ topic: 'Management of Care', correct: 9, total: 10 }, { topic: 'Old Topic', correct: 1, total: 2 }],
    }))
    const topic = screen.getByRole('link', { name: 'Practice Management of Care' })
    expect(topic).toHaveAttribute('href', '/?topic=Management+of+Care')
    expect(topic).toHaveAccessibleDescription('9 of 10 right')
    expect(screen.queryByRole('link', { name: 'Practice Old Topic' })).not.toBeInTheDocument()
    const step = screen.getByRole('link', { name: 'Practice Recognize Cues' })
    expect(step).toHaveAttribute('href', '/?step=recognize_cues')
    expect(step).toHaveAccessibleDescription('3 of 4 right')
  })

  it('shows a step it does not know without a link', async () => {
    await renderProgress(makeProgress({ ncjmmSteps: [{ step: 'old_step', correct: 1, total: 2 }] as unknown as Progress['ncjmmSteps'] }))
    expect(names(region('Clinical judgment steps'))).toEqual(['old_step'])
    expect(screen.queryByRole('link', { name: 'Practice old_step' })).not.toBeInTheDocument()
  })

  it('points out the weakest step with enough answers', async () => {
    await renderProgress(makeProgress({
      ncjmmSteps: [
        { step: 'recognize_cues', correct: 0, total: 9 },
        { step: 'analyze_cues', correct: 7, total: 10 },
        { step: 'prioritize_hypotheses', correct: 41, total: 100 },
      ],
    }))
    expect(texts('.focus-callout')).toEqual(['Focus area: Prioritize Hypotheses (41 of 100 right) Practice this step'])
    expect(region('Clinical judgment steps').querySelector('summary')).toHaveTextContent('Focus: Prioritize Hypotheses')
    expect(screen.getByRole('link', { name: 'Practice this step' }))
      .toHaveAttribute('href', '/?step=prioritize_hypotheses')
  })

  it('has no focus area when every step with enough answers is at 80% or more', async () => {
    await renderProgress(makeProgress({ ncjmmSteps: [{ step: 'analyze_cues', correct: 8, total: 10 }] }))
    expect(texts('.focus-callout')).toEqual([])
  })

  it('keeps everything after the topic list folded, with a line in the closed row', async () => {
    await renderProgress(makeProgress({
      questionsAnswered: 100,
      sessions: 4,
      questionTypes: [],
    }))
    await screen.findByText('Flagged questions')
    expect(texts('summary h3')).toEqual([
      'Practice by week', 'Question volume', 'Clinical judgment steps', 'Flagged questions', 'Study calendar',
    ])
    expect(texts('.fold-line')).toEqual([
      '7 answered this week', '25 per session on average', 'None yet', '1 day practiced this month',
    ])
    expect(document.querySelectorAll('details[open]')).toHaveLength(0)
    expect(screen.getByText('December 22: 7 questions, part of your current streak')).toBeInTheDocument()
  })

  describe('question volume', () => {
    const volume = () => region('Question volume')
    const types = [
      { type: 'mc' as const, correct: 52, total: 80 },
      { type: 'sata' as const, correct: 6.5, total: 20 },
      { type: 'ngn' as const, correct: 0, total: 0 },
      { type: 'dosage' as const, correct: 0, total: 0 },
    ]
    // 2026-12-22 is a Tuesday, so the week so far is the 20th to the 22nd.
    const days = (...entries: [string, number][]) => entries.map(([date, count]) => ({ date, count, correct: 0 }))

    it('compares this week with the same days of last week', async () => {
      await renderProgress(makeProgress({
        questionsAnswered: 101,
        questionTypes: types,
        sessions: 4,
        // The 16th is after "this day" last week, so it doesn't count.
        activity: days(['2026-12-12', 9], ['2026-12-13', 3], ['2026-12-15', 2], ['2026-12-16', 50], ['2026-12-20', 10], ['2026-12-22', 7]),
      }))

      expect(within(volume()).getByText('17')).toBeInTheDocument()
      expect(volume()).toHaveTextContent('▲ 12 more than by this day last week')
      expect(within(volume()).getByText('25')).toBeInTheDocument()
      expect(volume()).toHaveTextContent('4 sessions. A 30-minute break starts a new one.')
      expect(volume()).toHaveTextContent('Multiple choice80 answered, 52 right')
      expect(volume()).toHaveTextContent('Select all that apply20 answered, 6.5 right')
      expect(volume()).toHaveTextContent('Case study (NGN)None yet')
      expect(volume()).toHaveTextContent('Dosage calculationNone yet')
      expect(volume()).toHaveTextContent('1 earlier question has no type recorded.')
    })

    it.each([
      [days(['2026-12-15', 5], ['2026-12-22', 2]), '▼ 3 fewer than by this day last week'],
      [days(['2026-12-15', 2], ['2026-12-22', 2]), 'Same as by this day last week'],
    ])('says how the week is going', async (activity, line) => {
      await renderProgress(makeProgress({ activity, questionTypes: types, sessions: 1, questionsAnswered: 100 }))

      expect(volume()).toHaveTextContent(line)
      expect(volume()).toHaveTextContent('1 session.')
      expect(volume()).not.toHaveTextContent('no type recorded')
    })

    it('is left out when an older backend does not send the fields', async () => {
      await renderProgress(makeProgress())

      expect(screen.queryByText('Question volume')).not.toBeInTheDocument()
    })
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
    return progress as Progress
  }

  const expectNoWeeksOrCalendar = () => {
    expect(screen.queryByText('Practice by week')).not.toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  }

  it('leaves out practice by week and the calendar and keeps the rest of the page', async () => {
    await renderProgress(older())
    expectNoWeeksOrCalendar()
    expect(screen.getByText('18.2 of 27 right')).toBeInTheDocument()
    expect(screen.getByText('Your topics')).toBeInTheDocument()
    expect(await screen.findByText('Flagged questions')).toBeInTheDocument()
  })

  it('leaves out only practice by week when activity has no credit', async () => {
    const activity = [{ date: '2026-12-22', count: 7 }] as Progress['activity']
    await renderProgress(makeProgress({ activity }))
    expect(screen.queryByText('Practice by week')).not.toBeInTheDocument()
    expect(screen.getByText('Study calendar')).toBeInTheDocument()
  })

  it('does the same before any question is answered', async () => {
    mockGetProgress.mockResolvedValue(older({ questionsAnswered: 0 }))
    renderDashboard()
    expect(await screen.findByText(/no study data yet/i)).toBeInTheDocument()
    expectNoWeeksOrCalendar()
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
    expect(screen.getByText('3 due')).toBeInTheDocument()
  })

  it('has an empty state, also before any question is answered', async () => {
    mockGetProgress.mockResolvedValue(makeProgress({ questionsAnswered: 0 }))
    mockGetFlags.mockResolvedValue([])
    renderDashboard()

    expect(await screen.findByText(/No flagged questions yet\./)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('keeps the rest of the page when flags cannot be loaded', async () => {
    mockGetFlags.mockRejectedValue(new Error('boom'))
    renderDashboard()

    // Seen without opening the section.
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load')
    expect(screen.getByRole('alert').closest('summary')).not.toBeNull()
    expect(screen.getByText('Could not load your flagged questions.')).toBeInTheDocument()
    expect(screen.getByText('Progress Dashboard')).toBeInTheDocument()
  })

})
