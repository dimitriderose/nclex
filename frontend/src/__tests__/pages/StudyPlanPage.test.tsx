import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { StudyPlan, StudyPlanItem } from '../../types'

const mockGetPlan = vi.fn()
const mockUpdate = vi.fn()

vi.mock('../../services/api', () => ({
  api: {
    getStudyPlan: () => mockGetPlan(),
    updateStudyPreferences: (...args: unknown[]) => mockUpdate(...args),
  },
}))

import { StudyPlanPage } from '../../pages/StudyPlanPage'

function makeItem(overrides: Partial<StudyPlanItem> = {}): StudyPlanItem {
  return {
    topic: 'Management of Care',
    level: 'PRIORITY',
    questionCount: 10,
    estimatedMinutes: 15,
    correct: 26,
    answered: 50,
    accuracyPercent: 52,
    focusAreas: [],
    ...overrides,
  }
}

function makePlan(overrides: Partial<StudyPlan> = {}): StudyPlan {
  return {
    examDate: '2027-01-01',
    examStatus: 'UPCOMING',
    daysToExam: 10,
    dailyStudyMinutes: 30,
    dailyQuestionGoal: 20,
    answeredToday: 5,
    enoughHistory: true,
    estimatedMinutes: 23,
    weakestStep: null,
    items: [makeItem()],
    ...overrides,
  }
}

async function renderPlan(overrides: Partial<StudyPlan> = {}) {
  mockGetPlan.mockResolvedValue(makePlan(overrides))
  render(<MemoryRouter><StudyPlanPage /></MemoryRouter>)
  await screen.findByRole('heading', { name: "Today's Plan" })
}

describe('StudyPlanPage', () => {
  beforeEach(() => {
    mockGetPlan.mockReset()
    mockUpdate.mockReset()
  })

  it('links to the section to read for a topic, where there is one', async () => {
    const reading = { bookKey: 'management', bookTitle: 'Nursing Management', title: '3.4 Delegation', href: 'c.xhtml' }
    await renderPlan({ items: [makeItem({ reading }), makeItem({ topic: 'Safety', reading: null })] })

    const links = screen.getAllByRole('link', { name: /Read:/ })
    expect(links).toHaveLength(1)
    expect(links[0]).toHaveTextContent('📖 Read: 3.4 Delegation · Nursing Management')
    expect(links[0]).toHaveAttribute('href', '/library?book=management&chapter=c.xhtml')
  })

  it('shows the topics with counts, time and accuracy', async () => {
    await renderPlan({
      items: [
        makeItem(),
        makeItem({
          topic: 'Pharmacological Therapies',
          level: 'EXPLORE',
          questionCount: 5,
          estimatedMinutes: 8,
          answered: 4,
          accuracyPercent: null,
          focusAreas: [{ name: 'Beta-Blockers', correct: 1, answered: 5, percent: 20 }],
        }),
      ],
    })

    expect(screen.getByText('10 days to your NCLEX')).toBeInTheDocument()
    expect(screen.getByText(/5 of 20 questions answered today · about 23 min left/)).toBeInTheDocument()
    expect(screen.getByText('Priority')).toBeInTheDocument()
    expect(screen.getByText(/10 questions · about 15 min · 52% of your last 50 correct/)).toBeInTheDocument()
    expect(screen.getByText(/5 questions · about 8 min · 4 answered so far/)).toBeInTheDocument()
    expect(screen.getByText(/Beta-Blockers \(1 of 5 correct\)/)).toBeInTheDocument()
    expect(screen.queryByText(/haven't answered enough/)).not.toBeInTheDocument()
  })

  it('shows partial credit in a focus area with at most one decimal', async () => {
    await renderPlan({
      items: [makeItem({ focusAreas: [{ name: 'Sepsis', correct: 1.6666666666666667, answered: 4, percent: 42 }] })],
    })
    expect(screen.getByText(/Sepsis \(1\.7 of 4 correct\)/)).toBeInTheDocument()
  })

  it('links each topic to practice with its question count', async () => {
    await renderPlan()
    expect(screen.getByRole('link', { name: 'Start practice: Management of Care' }))
      .toHaveAttribute('href', '/?topic=Management+of+Care&count=10')
  })

  it('links each weakest area to practice for that sub-topic', async () => {
    await renderPlan({
      items: [makeItem({ focusAreas: [
        { name: 'Delegation', correct: 1, answered: 5, percent: 20 },
        { name: 'Triage', correct: 2, answered: 5, percent: 40 },
      ] })],
    })

    expect(screen.getByRole('link', { name: 'Delegation (1 of 5 correct)' }))
      .toHaveAttribute('href', '/?topic=Management+of+Care&subtopic=Delegation&count=10')
    expect(screen.getByRole('link', { name: 'Triage (2 of 5 correct)' })).toBeInTheDocument()
  })

  it.each([
    [{ examStatus: 'UPCOMING', daysToExam: 1 }, '1 day to your NCLEX'],
    [{ examStatus: 'TODAY', daysToExam: 0 }, 'Your NCLEX is today. Good luck!'],
    [{ examStatus: 'PAST', daysToExam: null }, /exam date has passed/],
    [{ examStatus: 'NOT_SET', examDate: null, daysToExam: null }, /Set your exam date/],
  ] as [Partial<StudyPlan>, string | RegExp][])('describes the exam date for %o', async (overrides, text) => {
    await renderPlan(overrides)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('explains a starter plan when there is too little history', async () => {
    await renderPlan({ enoughHistory: false })
    expect(screen.getByText(/haven't answered enough questions yet/)).toBeInTheDocument()
  })

  it('says when the daily goal is reached', async () => {
    await renderPlan({ items: [], estimatedMinutes: 0, answeredToday: 20 })
    expect(screen.getByText(/You've reached today's goal/)).toBeInTheDocument()
    expect(screen.queryByText(/min left/)).not.toBeInTheDocument()
  })

  it('names the weakest clinical judgment step', async () => {
    await renderPlan({ weakestStep: { name: 'prioritize_hypotheses', correct: 4, answered: 10, percent: 40 } })
    expect(screen.getByRole('link', { name: 'Prioritize Hypotheses' }))
      .toHaveAttribute('href', '/?step=prioritize_hypotheses')
  })

  it('saves the preferences and shows the new plan', async () => {
    await renderPlan({ examDate: null, examStatus: 'NOT_SET', daysToExam: null })
    mockUpdate.mockResolvedValue(makePlan({ daysToExam: 40, dailyStudyMinutes: 60 }))

    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2027-01-31' } })
    fireEvent.change(screen.getByLabelText('Daily study time'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('40 days to your NCLEX')).toBeInTheDocument()
    expect(mockUpdate).toHaveBeenCalledWith({ examDate: '2027-01-31', dailyStudyMinutes: 60 })
    expect(screen.getByText('Saved')).toBeInTheDocument()
  })

  it('sends null when the exam date is cleared', async () => {
    await renderPlan()
    mockUpdate.mockResolvedValue(makePlan({ examDate: null, examStatus: 'NOT_SET', daysToExam: null }))

    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ examDate: null, dailyStudyMinutes: 30 }))
  })

  it('shows why saving failed and keeps the plan', async () => {
    await renderPlan()
    mockUpdate.mockRejectedValue(new Error("Exam date can't be in the past"))

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('alert')).toHaveTextContent("Exam date can't be in the past")
    expect(screen.getByText('Management of Care')).toBeInTheDocument()
  })

  it('shows an error when the plan cannot be loaded', async () => {
    mockGetPlan.mockRejectedValue('offline')
    render(<MemoryRouter><StudyPlanPage /></MemoryRouter>)

    expect(screen.getByText('Loading your study plan...')).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your study plan.')
  })
})
