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
  await screen.findByRole('heading', { name: "Today's plan" })
}

const openForm = () => fireEvent.click(screen.getByRole('button', { name: /^(Change|Set date)$/ }))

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
    expect(links[0]).toHaveTextContent('Read: 3.4 DelegationNursing Management')
    expect(links[0]).toHaveAttribute('href', '/library?book=management&chapter=c.xhtml')
  })

  it('shows the topics with counts and time, and no percentages', async () => {
    await renderPlan({
      items: [
        makeItem(),
        makeItem({
          topic: 'Pharmacological Therapies',
          level: 'EXPLORE',
          questionCount: 1,
          estimatedMinutes: 2,
          answered: 4,
          accuracyPercent: null,
          focusAreas: [{ name: 'Beta-Blockers', correct: 1, answered: 5, percent: 20 }],
        }),
        makeItem({ topic: 'Safety', level: 'REINFORCE' }),
        makeItem({ topic: 'Comfort', level: 'REVIEW' }),
      ],
    })

    expect(screen.getByText('10 days to your NCLEX')).toBeInTheDocument()
    expect(screen.getByText('30 minutes a day')).toBeInTheDocument()
    expect(screen.getByText(/5 of 20 questions done · about 23 min left/)).toBeInTheDocument()
    for (const label of ['Needs work', 'Get started', 'Keep going', 'Review']) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
    expect(screen.getAllByText('26 of 50 right')).toHaveLength(3)
    expect(screen.getByText('1 question · about 2 min')).toBeInTheDocument()
    expect(screen.getByText('4 answered so far')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Beta-Blockers\s+1 of 5 right/ })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('%')
    expect(screen.queryByText(/haven't answered enough/)).not.toBeInTheDocument()
  })

  it('shows partial credit with at most one decimal', async () => {
    await renderPlan({
      items: [makeItem({ correct: 7.25, focusAreas: [{ name: 'Sepsis', correct: 1.6666666666666667, answered: 4, percent: 42 }] })],
    })
    expect(screen.getByText('7.3 of 50 right')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Sepsis\s+1\.7 of 4 right/ })).toBeInTheDocument()
  })

  it('links each topic to practice with its question count', async () => {
    await renderPlan()
    expect(screen.getByRole('link', { name: 'Start: Management of Care' }))
      .toHaveAttribute('href', '/?topic=Management+of+Care&count=10')
  })

  it('links each weakest area to practice for that sub-topic', async () => {
    await renderPlan({
      items: [makeItem({ focusAreas: [
        { name: 'Delegation', correct: 1, answered: 5, percent: 20 },
        { name: 'Triage', correct: 2, answered: 5, percent: 40 },
      ] })],
    })

    expect(screen.getByRole('link', { name: /Delegation\s+1 of 5 right/ }))
      .toHaveAttribute('href', '/?topic=Management+of+Care&subtopic=Delegation&count=10')
    expect(screen.getByRole('link', { name: /Triage\s+2 of 5 right/ })).toBeInTheDocument()
  })

  it.each([
    [{ examStatus: 'UPCOMING', daysToExam: 1 }, '1 day to your NCLEX'],
    [{ examStatus: 'TODAY', daysToExam: 0 }, 'Your NCLEX is today. Good luck!'],
    [{ examStatus: 'PAST', daysToExam: null }, /exam date has passed/],
    [{ examStatus: 'NOT_SET', examDate: null, daysToExam: null }, 'No exam date yet'],
  ] as [Partial<StudyPlan>, string | RegExp][])('describes the exam date for %o', async (overrides, text) => {
    await renderPlan(overrides)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it.each([
    ['UPCOMING', 'Change'],
    ['TODAY', 'Change'],
    ['NOT_SET', 'Set date'],
    ['PAST', 'Set date'],
  ] as const)('offers the form for %s as %s', async (examStatus, label) => {
    await renderPlan({ examStatus })
    const button = screen.getByRole('button', { name: label })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Exam date')).not.toBeInTheDocument()

    fireEvent.click(button)
    expect(screen.getByLabelText('Exam date')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '30 min' })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByLabelText('Exam date')).not.toBeInTheDocument()
  })

  it('explains a starter plan when there is too little history', async () => {
    await renderPlan({ enoughHistory: false })
    expect(screen.getByText(/haven't answered enough questions yet/)).toBeInTheDocument()
  })

  it('says when the daily goal is reached', async () => {
    await renderPlan({ items: [], estimatedMinutes: 0, answeredToday: 20 })
    expect(screen.getByText(/You've reached today's goal/)).toBeInTheDocument()
    expect(screen.getByText('20 of 20 questions done')).toBeInTheDocument()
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

    openForm()
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '2027-01-31' } })
    fireEvent.click(screen.getByRole('radio', { name: '60 min' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('40 days to your NCLEX')).toBeInTheDocument()
    expect(mockUpdate).toHaveBeenCalledWith({ examDate: '2027-01-31', dailyStudyMinutes: 60 })
    // Saving folds the form away and hands the focus back.
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
    expect(screen.queryByLabelText('Exam date')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Change' })).toHaveFocus()
  })

  it('sends null when the exam date is cleared', async () => {
    await renderPlan()
    mockUpdate.mockResolvedValue(makePlan({ examDate: null, examStatus: 'NOT_SET', daysToExam: null }))

    openForm()
    fireEvent.change(screen.getByLabelText('Exam date'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ examDate: null, dailyStudyMinutes: 30 }))
  })

  it('keeps the form open while saving, so a failure is seen', async () => {
    await renderPlan()
    let fail: (error: Error) => void = () => {}
    mockUpdate.mockReturnValue(new Promise((_, reject) => { fail = reject }))

    openForm()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled()

    fail(new Error('Server is down'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down')
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled()
  })

  it('shows why saving failed and keeps the plan', async () => {
    await renderPlan()
    mockUpdate.mockRejectedValue(new Error("Exam date can't be in the past"))

    openForm()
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
