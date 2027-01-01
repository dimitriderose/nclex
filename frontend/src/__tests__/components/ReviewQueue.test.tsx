import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../components/ReviewQueue.css', () => ({}))
vi.mock('../../components/Flashcard.css', () => ({}))

vi.mock('../../services/api', () => ({
  api: {
    getFlags: vi.fn(),
    deleteFlag: vi.fn(),
    findTextbookChapters: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('../../services/spaced-repetition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/spaced-repetition')>()),
  spacedRepetitionService: {
    getDueItems: vi.fn(),
    reviewQuestion: vi.fn(),
    // Phase 4: backend-durable sync + cutover/reconciliation — stubbed as no-ops so the
    // existing localStorage-era assertions keep testing what they tested, while also
    // exercising the new call sites loadFlags now goes through.
    reconcileWithBackend: vi.fn().mockResolvedValue(undefined),
  },
}))

vi.mock('../../components/QuestionCard', () => ({
  QuestionCard: ({ question, onAnswer, allowFlag, footer }: { question: { stem: string }; onAnswer: (r: unknown) => void; allowFlag?: boolean; footer?: React.ReactNode }) => (
    <div data-testid="question-card" data-allow-flag={String(allowFlag)}>
      <p>{question.stem}</p>
      <button onClick={() => onAnswer({ questionId: 'q1', correct: true, credit: 1, selectedIds: ['A'], ncjmmStep: 'recognize_cues', topic: 'Test', timeTaken: 5 })}>
        Mock Answer
      </button>
      <button onClick={() => onAnswer({ questionId: 'q1', correct: false, credit: 0, selectedIds: ['B'], ncjmmStep: 'recognize_cues', topic: 'Test', timeTaken: 5 })}>
        Mock Wrong Answer
      </button>
      <button onClick={() => onAnswer({ questionId: 'q1', correct: false, credit: 0.5, selectedIds: ['A'], ncjmmStep: 'recognize_cues', topic: 'Test', timeTaken: 5 })}>
        Mock Partial Answer
      </button>
      {footer}
    </div>
  ),
}))

import { api } from '../../services/api'
import { spacedRepetitionService } from '../../services/spaced-repetition'
import { ReviewQueue } from '../../components/ReviewQueue'
import { syncQueue } from '../../services/sync-queue'
import { setStudyDataUser } from '../../services/user-study-data'
import type { SM2Data } from '../../types/content'
import type { FlagCategory } from '../../types'

function makeSM2(overrides: Partial<SM2Data> = {}): SM2Data {
  return {
    easeFactor: 2.5,
    interval: 1,
    repetitions: 0,
    nextReviewDate: new Date().toISOString(),
    lastReviewDate: new Date().toISOString(),
    lastGrade: 3,
    ...overrides,
  }
}

function makeReviewItem(id: string) {
  return {
    flagId: id,
    question: {
      id: id,
      type: 'mc' as const,
      stem: `Question ${id}`,
      options: [{ id: 'A', text: 'Answer A', isCorrect: true }],
      rationale: 'Rationale',
      ncjmmStep: 'recognize_cues' as const,
      ncjmmValidated: true,
      topic: 'Test',
      difficulty: 'medium' as const,
      source: 'Test',
      sourceKey: 'Test',
      createdAt: '2026-01-01T00:00:00Z',
    },
    sm2: makeSM2(),
    dueToday: true,
    flags: [{ id, category: 'WRONG' as FlagCategory, sm2: makeSM2() }],
  }
}

const pill = (name: RegExp) => screen.getByRole('button', { name })
const ready = () => screen.findByRole('group', { name: 'What to review' })
const grade = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const openMenu = () => fireEvent.click(screen.getByRole('button', { name: 'More options' }))
/** Picks "Remove" in the "…" menu and confirms. */
function removeCurrent(item = 'Remove from review') {
  openMenu()
  fireEvent.click(screen.getByRole('button', { name: item }))
  fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
}
/** A date that many calendar days from today. */
function inDays(days: number) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(12, 0, 0, 0)
  return date.toISOString()
}

describe('ReviewQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('offers Voice for questions, and turns hands-free off when the tab is hidden', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('v1')])
    render(<ReviewQueue />, { wrapper: MemoryRouter })

    fireEvent.click(await screen.findByRole('button', { name: 'Voice' }))
    const handsFree = () => screen.getByRole('button', { name: 'Hands-free' })
    fireEvent.click(handsFree())
    fireEvent.click(screen.getByText('Mock Answer'))
    expect(screen.getByRole('button', { name: 'Read explanation' })).toBeInTheDocument()

    fireEvent.click(pill(/Flashcards/))
    fireEvent.click(pill(/Questions/))
    expect(handsFree()).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows loading state initially', () => {
    vi.mocked(api.getFlags).mockReturnValue(new Promise(() => {})) // never resolves
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    expect(screen.getByText('Loading review queue...')).toBeInTheDocument()
  })

  const reviewFlag = (id: string) => ({ id, userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' })

  async function renderDue(...ids: string[]) {
    vi.mocked(api.getFlags).mockResolvedValue(ids.map(reviewFlag))
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue(ids.map(makeReviewItem))
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ nextReviewDate: inDays(1) }))
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await ready()
  }

  it('says nothing has been saved yet, with no pills', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([])

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByText('Nothing to review yet.')).toBeInTheDocument()
    expect(screen.getByText('Questions you miss or flag come here.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'What to review' })).not.toBeInTheDocument()
  })

  it('says what is coming back later when nothing is due', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([reviewFlag('f1')])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([{ ...makeReviewItem('f1'), dueToday: false }])

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByText('Nothing to review today.')).toBeInTheDocument()
    expect(screen.getByText('You have 1 question coming back later.')).toBeInTheDocument()
  })

  it('promises nothing later when everything has been mastered', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([reviewFlag('f1')])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([])

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByText('Nothing to review today.')).toBeInTheDocument()
    expect(screen.queryByText(/coming back later/)).not.toBeInTheDocument()
  })

  it('asks how well a right answer was known, in three words and no numbers', async () => {
    await renderDue('f1')

    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument()
    expect(screen.getByText('1 of 1')).toBeInTheDocument()
    expect(pill(/^Questions 1$/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('How well did you know this?')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Mock Answer'))

    const group = screen.getByRole('group', { name: 'How well did you know this?' })
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Guessed', 'Hard', 'Knew it'])
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Ease|Interval|Reps/)).not.toBeInTheDocument()
  })

  it.each([
    ['Guessed', 2],
    ['Hard', 3],
    ['Knew it', 5],
  ])('saves "%s" as quality %i', async (label, quality) => {
    await renderDue('f1')

    fireEvent.click(screen.getByText('Mock Answer'))
    grade(label)

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('f1', quality, expect.objectContaining({ easeFactor: 2.5 }), undefined)
  })

  it.each(['Mock Wrong Answer', 'Mock Partial Answer'])('does not ask after a miss, and saves it once, at once (%s)', async (button) => {
    await renderDue('f1', 'f2')

    fireEvent.click(screen.getByText(button))
    expect(screen.getByRole('status')).toHaveTextContent("We'll bring this back soon.")
    expect(screen.queryByText('How well did you know this?')).not.toBeInTheDocument()
    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledTimes(1)
    // The count follows, while the question and its place stay.
    expect(pill(/^Questions 1$/)).toBeInTheDocument()
    expect(screen.getByText('Question f1')).toBeInTheDocument()
    expect(screen.getByText('1 of 2')).toBeInTheDocument()

    const next = screen.getByRole('button', { name: 'Next' })
    fireEvent.click(next)
    fireEvent.click(next)

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledTimes(1)
    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('f1', 2, expect.anything(), undefined)
    expect(screen.getByText('2 of 2')).toBeInTheDocument()
    expect(pill(/^Questions 1$/)).toBeInTheDocument()
  })

  it('keeps a miss that is left without pressing Next', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([reviewFlag('f1')])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ nextReviewDate: inDays(1) }))
    const { unmount } = render(<ReviewQueue />, { wrapper: MemoryRouter })
    await ready()

    fireEvent.click(screen.getByText('Mock Wrong Answer'))
    unmount()

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledTimes(1)
    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('f1', 2, expect.anything(), undefined)
  })

  it('counts a missed question once when it is then removed', async () => {
    vi.mocked(api.deleteFlag).mockResolvedValue(undefined)
    await renderDue('f1', 'f2', 'f3')

    fireEvent.click(screen.getByText('Mock Wrong Answer'))
    removeCurrent()

    expect(await screen.findByText('2 of 3')).toBeInTheDocument()
    expect(pill(/^Questions 2$/)).toBeInTheDocument()
  })

  it('moves on to the next question and puts focus on where it is', async () => {
    await renderDue('f1', 'f2')

    fireEvent.click(screen.getByText('Mock Answer'))
    screen.getByRole('button', { name: 'Hard' }).focus()
    grade('Hard')

    expect(screen.getByText('2 of 2').parentElement).toHaveFocus()
  })

  it('sums up with how many were right and when each comes back', async () => {
    await renderDue('f1', 'f2', 'f3')
    vi.mocked(spacedRepetitionService.reviewQuestion)
      .mockReturnValueOnce(makeSM2({ nextReviewDate: inDays(1) }))
      .mockReturnValueOnce(makeSM2({ nextReviewDate: inDays(6) }))
      .mockReturnValueOnce(makeSM2({ nextReviewDate: inDays(0) }))

    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Knew it')
    fireEvent.click(screen.getByText('Mock Wrong Answer'))
    grade('Next')
    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Guessed')

    expect(screen.getByRole('heading', { name: 'Review done. 2 of 3 right.' })).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Question f1Tomorrow', 'Question f2In 6 days', 'Question f3Later today',
    ])
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('aria-label'))).toEqual(['Right', 'Wrong', 'Right'])
    expect(screen.queryByRole('button', { name: /flashcard/ })).not.toBeInTheDocument()
    expect(pill(/^Questions$/)).toBeInTheDocument()
  })

  it('says so when loading flags fails', async () => {
    vi.mocked(api.getFlags).mockRejectedValue(new Error('Network error'))

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your reviews")
    })
    expect(screen.queryByText(/Nothing to review/)).not.toBeInTheDocument()
  })

  // ── Backend hydration & sync (Package H, items 7 & 8) ─────────

  it('calls reconcileWithBackend before getDueItems on mount', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    await ready()

    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledTimes(1)
    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledWith(flags)

    const reconcileOrder = vi.mocked(spacedRepetitionService.reconcileWithBackend).mock.invocationCallOrder[0]
    const getDueItemsOrder = vi.mocked(spacedRepetitionService.getDueItems).mock.invocationCallOrder[0]
    expect(reconcileOrder).toBeLessThan(getDueItemsOrder)
  })
})

describe('ReviewQueue flashcards', () => {
  function flag(id: string, category: 'REVIEW' | 'FLASHCARD') {
    return { id, userId: 'u1', topic: 'Test', question: {}, category, notes: null, createdAt: '', updatedAt: '' }
  }

  function cardItem(id: string) {
    return {
      ...makeReviewItem(id),
      question: { front: `Front ${id}`, back: `Back ${id}` } as unknown as ReturnType<typeof makeReviewItem>['question'],
    }
  }

  async function renderWith(flags: ReturnType<typeof flag>[], items: ReturnType<typeof makeReviewItem>[]) {
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue(items)
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await screen.findByRole('heading', { name: 'Review' })
    await waitFor(() => expect(screen.queryByText('Loading review queue...')).not.toBeInTheDocument())
  }

  const show = () => grade('Show answer')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))
  })

  it('offers the textbook section only once a card has been turned', async () => {
    vi.mocked(api.findTextbookChapters).mockResolvedValueOnce([
      { bookKey: 'fundamentals', bookTitle: 'Nursing Fundamentals 2e', title: '1.2 Basics', href: 'c.xhtml' },
    ])
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])
    expect(api.findTextbookChapters).not.toHaveBeenCalled()

    show()

    expect(await screen.findByRole('button', { name: /1\.2 Basics/ })).toBeInTheDocument()
    expect(api.findTextbookChapters).toHaveBeenCalledWith(expect.objectContaining({ text: 'Front c1\nBack c1' }))
  })

  it('closes an open textbook section when the tab changes', async () => {
    vi.mocked(api.findTextbookChapters).mockResolvedValueOnce([
      { bookKey: 'fundamentals', bookTitle: 'Nursing Fundamentals 2e', title: '1.3 More', href: 'c.xhtml' },
    ])
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'))
    await renderWith([flag('q1', 'REVIEW'), flag('c2', 'FLASHCARD')], [makeReviewItem('q1'), cardItem('c2')])
    fireEvent.click(pill(/Flashcards/))
    show()
    fireEvent.click(await screen.findByRole('button', { name: /1\.3 More/ }))
    expect(screen.getByRole('dialog', { name: /Textbook/ })).toBeInTheDocument()

    fireEvent.click(pill(/Questions/))
    expect(screen.queryByRole('dialog', { name: /Textbook/ })).toBeNull()
  })

  it('opens on Questions and keeps flashcards out of it, with one load for both', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD')],
      [makeReviewItem('q1'), cardItem('c1')],
    )

    expect(pill(/^Questions 1$/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('1 of 1')).toBeInTheDocument()
    expect(screen.queryByText('Front c1')).not.toBeInTheDocument()

    fireEvent.click(pill(/^Flashcards 1$/))
    expect(screen.getByText('Front c1')).toBeInTheDocument()
    expect(screen.getByText('Flashcard')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Voice' })).toBeNull()
    expect(api.getFlags).toHaveBeenCalledTimes(2) // the load and its post-reconcile refetch
    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledTimes(1)
  })

  it('keeps each session when switching, by click or arrow key', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD')],
      [makeReviewItem('q1'), cardItem('c1')],
    )
    fireEvent.click(screen.getByText('Mock Answer'))

    fireEvent.keyDown(pill(/Questions/), { key: 'a' })
    expect(pill(/Questions/)).toHaveAttribute('aria-pressed', 'true')
    fireEvent.keyDown(pill(/Questions/), { key: 'ArrowRight' })
    expect(pill(/Flashcards/)).toHaveAttribute('aria-pressed', 'true')
    expect(pill(/Flashcards/)).toHaveFocus()
    fireEvent.keyDown(pill(/Flashcards/), { key: 'ArrowLeft' })

    expect(screen.getByText('How well did you know this?')).toBeInTheDocument()
  })

  it('offers the flashcards once the questions are done', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD'), flag('c2', 'FLASHCARD')],
      [makeReviewItem('q1'), cardItem('c1'), cardItem('c2')],
    )
    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Knew it')

    grade('Review 2 flashcards')

    expect(pill(/^Flashcards 2$/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Front c1')).toBeInTheDocument()
  })

  it('opens on Flashcards when only they are due, grades once shown and sums up as cards', async () => {
    vi.mocked(spacedRepetitionService.reviewQuestion)
      .mockReturnValueOnce(makeSM2({ nextReviewDate: inDays(6) }))
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])

    expect(pill(/^Flashcards 1$/)).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('How well did you know this?')).not.toBeInTheDocument()

    show()
    const group = screen.getByRole('group', { name: 'How well did you know this?' })
    expect([...group.querySelectorAll('button')].map((b) => b.textContent)).toEqual(["Didn't know", 'Hard', 'Knew it'])
    grade("Didn't know")

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('c1', 2, expect.anything(), undefined)
    expect(screen.getByRole('heading', { name: 'Review done. 1 card reviewed.' })).toBeInTheDocument()
    expect(screen.getByRole('listitem')).toHaveTextContent('Front c1In 6 days')
    expect(pill(/^Flashcards$/)).toBeInTheDocument()

    fireEvent.click(pill(/Questions/))
    expect(screen.getByText('Nothing to review yet.')).toBeInTheDocument()
  })

  it('shows why one side is empty while the other has work', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD'), flag('c2', 'FLASHCARD')],
      [makeReviewItem('q1')],
    )
    fireEvent.click(pill(/Flashcards/))
    expect(screen.getByText('You have 2 flashcards coming back later.')).toBeInTheDocument()
  })

  it('names both kinds that are coming back later', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('q2', 'REVIEW'), flag('c1', 'FLASHCARD')],
      [{ ...makeReviewItem('q1'), dueToday: false }, { ...makeReviewItem('q2'), dueToday: false }],
    )
    expect(screen.getByText('You have 2 questions and 1 flashcard coming back later.')).toBeInTheDocument()
  })

  it('removes a card from the menu only after confirming, then moves on', async () => {
    vi.mocked(api.deleteFlag).mockResolvedValue(undefined)
    await renderWith(
      [flag('c1', 'FLASHCARD'), flag('c2', 'FLASHCARD')],
      [cardItem('c1'), cardItem('c2')],
    )
    expect(screen.queryByRole('button', { name: 'Remove card' })).toBeNull()

    openMenu()
    fireEvent.click(screen.getByRole('button', { name: 'Remove card' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    grade('Cancel')
    expect(screen.getByRole('button', { name: 'More options' })).toHaveFocus()
    expect(api.deleteFlag).not.toHaveBeenCalled()

    removeCurrent('Remove card')
    expect(await screen.findByText('Front c2')).toBeInTheDocument()
    expect(api.deleteFlag).toHaveBeenCalledWith('c1')

    removeCurrent('Remove card')
    expect(await screen.findByText('Add flashcards from any explanation to build your deck.')).toBeInTheDocument()
    expect(pill(/^Flashcards$/)).toBeInTheDocument()
    expect(screen.queryByText('NaN')).not.toBeInTheDocument()
  })

  it('closes the menu on Escape, on a press elsewhere and when focus leaves', async () => {
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])
    const more = screen.getByRole('button', { name: 'More options' })
    const item = () => screen.queryByRole('button', { name: 'Remove card' })

    openMenu()
    expect(item()).toHaveFocus()
    fireEvent.keyDown(item()!, { key: 'a' })
    fireEvent.keyDown(item()!, { key: 'Escape' })
    expect(item()).toBeNull()
    expect(more).toHaveFocus()
    expect(more).toHaveAttribute('aria-expanded', 'false')

    openMenu()
    fireEvent.pointerDown(item()!)
    expect(item()).not.toBeNull()
    fireEvent.pointerDown(document.body)
    expect(item()).toBeNull()

    openMenu()
    fireEvent.blur(item()!, { relatedTarget: more })
    expect(item()).not.toBeNull()
    fireEvent.blur(item()!, { relatedTarget: screen.getByRole('button', { name: 'Show answer' }) })
    expect(item()).toBeNull()
  })

  it('says so when a card cannot be removed and stays on it', async () => {
    vi.mocked(api.deleteFlag).mockRejectedValue(new Error('boom'))
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])

    removeCurrent('Remove card')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't remove the card")
    expect(screen.getByText('Front c1')).toBeInTheDocument()
  })
})

describe('ReviewQueue flagged questions', () => {
  type Item = ReturnType<typeof makeReviewItem>

  function item(flags: [string, FlagCategory, number?][]): Item {
    return {
      ...makeReviewItem(flags[0][0]),
      flags: flags.map(([id, category, repetitions = 0]) => ({ id, category, sm2: makeSM2({ repetitions }) })),
    }
  }

  async function renderWith(...items: Item[]) {
    vi.mocked(api.getFlags).mockResolvedValue([])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue(items)
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await ready()
  }

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ nextReviewDate: '2026-04-06T12:00:00Z' }))
  })

  it('shows why the question is here, and offers no flag buttons on the card', async () => {
    await renderWith(item([['w1', 'WRONG'], ['s1', 'CONFUSED']]))

    expect(screen.getByText('You flagged this: Confused')).toBeInTheDocument()
    expect(screen.getByText('You missed this question')).toBeInTheDocument()
    expect(screen.getByTestId('question-card')).toHaveAttribute('data-allow-flag', 'false')
  })

  it('gives no reason for a mastered flag, and does not grade it', async () => {
    await renderWith(item([['w1', 'WRONG'], ['s1', 'GUESSED', 3]]))
    expect(screen.queryByText(/You flagged this/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Knew it')

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledTimes(1)
    expect(vi.mocked(spacedRepetitionService.reviewQuestion).mock.calls[0][0]).toBe('w1')
  })

  it.each([
    ['Mock Answer', 'Knew it', 5, true],
    ['Mock Wrong Answer', 'Next', 2, false],
  ])('grades every due flag on the question (%s)', async (button, choice, quality, correct) => {
    await renderWith(item([['w1', 'WRONG'], ['s1', 'REVIEW']]))

    fireEvent.click(screen.getByText(button))
    grade(choice)

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('w1', quality, expect.anything(), undefined)
    expect(spacedRepetitionService.reviewQuestion)
      .toHaveBeenCalledWith('s1', quality, expect.anything(), { category: 'REVIEW', correct })
    expect(screen.getByRole('listitem')).toBeInTheDocument()
  })

  it('leaves a flag that is not due yet on its own schedule', async () => {
    const both = item([['w1', 'WRONG'], ['s1', 'REVIEW']])
    both.flags[1].sm2 = makeSM2({ nextReviewDate: new Date(Date.now() + 5 * 86_400_000).toISOString() })
    await renderWith(both)

    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Knew it')

    expect(vi.mocked(spacedRepetitionService.reviewQuestion).mock.calls.map(([id]) => id)).toEqual(['w1'])
  })

  it('says a question is done with when nothing is left to review', async () => {
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ repetitions: 3 }))
    await renderWith(item([['s1', 'GUESSED', 2]]))

    fireEvent.click(screen.getByText('Mock Answer'))
    grade('Knew it')

    expect(screen.getByText("Done, won't come back")).toBeInTheDocument()
  })

  it('removes every flag on the question, and any unsent one, after confirming', async () => {
    syncQueue.enqueue('question_flag', { questionId: 'w1', category: 'GUESSED' })
    // One was already gone.
    vi.mocked(api.deleteFlag).mockReset().mockResolvedValue(undefined)
      .mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }))
    await renderWith(item([['w1', 'WRONG'], ['s1', 'REVIEW']]))

    removeCurrent()

    expect(await screen.findByText('Nothing to review yet.')).toBeInTheDocument()
    expect(vi.mocked(api.deleteFlag).mock.calls).toEqual([['w1'], ['s1']])
    expect(syncQueue.getQueue()).toEqual([])
  })

  it('names the question on the queued removal of a miss only', async () => {
    const shown = item([['w1', 'WRONG'], ['s1', 'REVIEW']])
    await renderWith(shown)
    const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    removeCurrent()

    await screen.findByText('Nothing to review yet.')
    expect(syncQueue.getQueue().map((i) => i.payload)).toEqual([
      { id: 'w1', questionId: shown.question.id }, { id: 's1' },
    ])
    offline.mockRestore()
  })

  it('stays on the question when it cannot be removed', async () => {
    vi.mocked(api.deleteFlag).mockRejectedValue(new Error('boom'))
    await renderWith(item([['s1', 'REVIEW']]))

    removeCurrent()

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't remove the question")
    expect(screen.getByTestId('question-card')).toBeInTheDocument()
  })
})

describe('ReviewQueue offline', () => {
  const COPY_KEY = 'nclex:review_flags:user:u1'
  const savedFlag = { id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'WRONG', notes: null, createdAt: '', updatedAt: '' }
  const save = () =>
    localStorage.setItem(COPY_KEY, JSON.stringify({ savedAt: '2026-03-04T15:30:00.000Z', flags: [savedFlag] }))
  const goOffline = () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

  beforeEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    localStorage.clear()
    setStudyDataUser('u1')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
  })

  afterEach(() => setStudyDataUser(null))

  it('loads the saved copy without reconciling, and says when it was saved', async () => {
    save()
    goOffline()

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByRole('status')).toHaveTextContent(
      /^You're offline\. These reviews were saved on this device .*4.*\. Your grades will sync when you're back online\.$/
    )
    expect(spacedRepetitionService.getDueItems).toHaveBeenCalledWith([savedFlag])
    expect(spacedRepetitionService.reconcileWithBackend).not.toHaveBeenCalled()
    expect(api.getFlags).not.toHaveBeenCalled()
  })

  it("says the server couldn't be reached when the browser is online", async () => {
    save()
    vi.mocked(api.getFlags).mockRejectedValue(new TypeError('Failed to fetch'))

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByRole('status')).toHaveTextContent(/^Couldn't reach the server\. These reviews/)
  })

  it('says nothing is saved yet when offline without a copy', async () => {
    goOffline()

    render(<ReviewQueue />, { wrapper: MemoryRouter })

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't load your reviewsNothing is saved on this device yet. Open Review once while you're online."
    )
  })

  async function remove() {
    await ready()
    removeCurrent()
    expect(await screen.findByText('Nothing to review yet.')).toBeInTheDocument()
  }

  const expectQueuedRemoval = () => {
    expect(syncQueue.getQueue().map((i) => [i.type, i.payload.id])).toEqual([['flag_delete', 'f1']])
    expect(JSON.parse(localStorage.getItem(COPY_KEY)!).flags).toEqual([])
  }

  it('queues a removal made offline, in place of its unsent review', async () => {
    save()
    syncQueue.enqueueFlagReview({ id: 'f1' })
    goOffline()
    render(<ReviewQueue />, { wrapper: MemoryRouter })

    await remove()

    expect(api.deleteFlag).not.toHaveBeenCalled()
    expectQueuedRemoval()
  })

  it('queues a removal that could not reach the server', async () => {
    save()
    vi.mocked(api.getFlags).mockRejectedValue(new TypeError('Failed to fetch'))
    vi.mocked(api.deleteFlag).mockRejectedValue(Object.assign(new Error('offline'), { status: 503 }))
    render(<ReviewQueue />, { wrapper: MemoryRouter })

    await remove()

    expectQueuedRemoval()
  })

  it('queues a miss saved offline, once, and updates the saved copy', async () => {
    save()
    goOffline()
    const { spacedRepetitionService: real } = await vi.importActual<typeof import('../../services/spaced-repetition')>('../../services/spaced-repetition')
    vi.mocked(spacedRepetitionService.reviewQuestion).mockImplementation((...args) => real.reviewQuestion(...args))
    render(<ReviewQueue />, { wrapper: MemoryRouter })
    await ready()

    fireEvent.click(screen.getByText('Mock Wrong Answer'))
    // Before Next.
    expect(syncQueue.getQueue()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(syncQueue.getQueue().map((i) => [i.type, i.payload.id, i.payload.repetitionCount, i.payload.intervalDays]))
      .toEqual([['flag_review', 'f1', 0, 1]])
    expect(JSON.parse(localStorage.getItem(COPY_KEY)!).flags[0]).toMatchObject({ repetitionCount: 0, intervalDays: 1 })
  })
})
