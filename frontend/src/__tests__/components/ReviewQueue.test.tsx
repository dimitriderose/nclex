import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../components/ReviewQueue.css', () => ({}))
vi.mock('../../components/Flashcard.css', () => ({}))

vi.mock('../../services/api', () => ({
  api: {
    getFlags: vi.fn(),
    deleteFlag: vi.fn(),
  },
}))

vi.mock('../../services/spaced-repetition', () => ({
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
  QuestionCard: ({ question, onAnswer }: { question: { stem: string }; onAnswer: (r: unknown) => void }) => (
    <div data-testid="question-card">
      <p>{question.stem}</p>
      <button onClick={() => onAnswer({ questionId: 'q1', correct: true, score: 1, selectedIds: ['A'], ncjmmStep: 'recognize_cues', topic: 'Test', timeTaken: 5 })}>
        Mock Answer
      </button>
    </div>
  ),
}))

import { api } from '../../services/api'
import { spacedRepetitionService } from '../../services/spaced-repetition'
import { ReviewQueue } from '../../components/ReviewQueue'
import type { SM2Data } from '../../types/content'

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
  }
}

describe('ReviewQueue', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows loading state initially', () => {
    vi.mocked(api.getFlags).mockReturnValue(new Promise(() => {})) // never resolves
    render(<ReviewQueue />)
    expect(screen.getByText('Loading review queue...')).toBeInTheDocument()
  })

  it('shows empty state when no flags exist', async () => {
    vi.mocked(api.getFlags).mockResolvedValue([])
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([])

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('No reviews due today!')).toBeInTheDocument()
    })
    expect(screen.getByText('Flag questions during practice to build your review queue.')).toBeInTheDocument()
  })

  it('shows empty state with flags but none due today', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([
      { ...makeReviewItem('f1'), dueToday: false },
    ])

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('No reviews due today!')).toBeInTheDocument()
    })
    expect(screen.getByText(/You have 1 flagged question\./)).toBeInTheDocument()
  })

  it('renders review flow with question card and grading buttons', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })
    expect(screen.getByText('1 / 1')).toBeInTheDocument()
    expect(screen.getByTestId('question-card')).toBeInTheDocument()

    // Answer the question to show grading
    fireEvent.click(screen.getByText('Mock Answer'))

    expect(screen.getByText('How well did you know this?')).toBeInTheDocument()
    expect(screen.getByText(/Blackout/)).toBeInTheDocument()
    expect(screen.getByText(/Perfect/)).toBeInTheDocument()
  })

  it('shows summary after all questions graded', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    const sm2Result = makeSM2({ interval: 3, nextReviewDate: '2026-04-06T00:00:00Z' })
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(sm2Result)

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    // Answer and grade
    fireEvent.click(screen.getByText('Mock Answer'))
    fireEvent.click(screen.getByText(/Good/))

    expect(screen.getByText('Review Complete!')).toBeInTheDocument()
    expect(screen.getByText('1')).toBeInTheDocument() // Reviewed count
    expect(screen.getByText('4.0')).toBeInTheDocument() // Avg grade
    expect(screen.getByText('Grade: 4')).toBeInTheDocument()
  })

  it('advances to next question on grade in multi-question flow', async () => {
    const flags = [
      { id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' },
      { id: 'f2', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' },
    ]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([
      makeReviewItem('f1'),
      makeReviewItem('f2'),
    ])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ nextReviewDate: '2026-04-06T00:00:00Z' }))

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('1 / 2')).toBeInTheDocument()
    })

    // Answer and grade first question
    fireEvent.click(screen.getByText('Mock Answer'))
    fireEvent.click(screen.getByText(/Hard/))

    // Should advance to question 2
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
  })

  it('says so when loading flags fails', async () => {
    vi.mocked(api.getFlags).mockRejectedValue(new Error('Network error'))

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load your reviews")
    })
    expect(screen.queryByText('No reviews due today!')).not.toBeInTheDocument()
  })

  it('shows SM2 info in grading panel', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Mock Answer'))

    expect(screen.getByText('Ease: 2.50')).toBeInTheDocument()
    expect(screen.getByText('Interval: 1d')).toBeInTheDocument()
    expect(screen.getByText('Reps: 0')).toBeInTheDocument()
  })

  // ── Backend hydration & sync (Package H, items 7 & 8) ─────────

  it('displays SM-2 values from backend-sourced flag columns', async () => {
    // Flags carry durable SM-2 columns (V8) — no localStorage entries exist.
    const backendFlag = {
      id: 'f1',
      userId: 'u1',
      topic: 'Test',
      question: {},
      category: 'REVIEW' as const,
      notes: null,
      createdAt: '',
      updatedAt: '',
      questionId: 'q-bank-1',
      easinessFactor: 1.9,
      repetitionCount: 4,
      intervalDays: 12,
      nextReviewDate: '2020-01-01T00:00:00Z',
      lastReviewedAt: '2026-05-01T00:00:00Z',
    }
    vi.mocked(api.getFlags).mockResolvedValue([backendFlag])

    // The mocked getDueItems stands in for resolveSM2Data — its return reflects what the
    // real service would hydrate from the backend columns (not the SM2 defaults of 2.5/0/0).
    const backendDerivedItem = {
      ...makeReviewItem('f1'),
      sm2: {
        easeFactor: backendFlag.easinessFactor,
        interval: backendFlag.intervalDays,
        repetitions: backendFlag.repetitionCount,
        nextReviewDate: backendFlag.nextReviewDate,
        lastReviewDate: backendFlag.lastReviewedAt,
        lastGrade: 0,
      },
    }
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([backendDerivedItem])

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    // getDueItems was driven from the backend-flag-bearing array (post-reconciliation refetch)
    expect(spacedRepetitionService.getDueItems).toHaveBeenCalledWith([backendFlag])

    fireEvent.click(screen.getByText('Mock Answer'))

    expect(screen.getByText('Ease: 1.90')).toBeInTheDocument()
    expect(screen.getByText('Interval: 12d')).toBeInTheDocument()
    expect(screen.getByText('Reps: 4')).toBeInTheDocument()
  })

  it('does not display the SM-2 default ease value when backend columns are present', async () => {
    const backendFlag = {
      id: 'f1',
      userId: 'u1',
      topic: 'Test',
      question: {},
      category: 'REVIEW' as const,
      notes: null,
      createdAt: '',
      updatedAt: '',
      questionId: 'q-bank-1',
      easinessFactor: 1.9,
      repetitionCount: 4,
      intervalDays: 12,
      nextReviewDate: '2020-01-01T00:00:00Z',
      lastReviewedAt: '2026-05-01T00:00:00Z',
    }
    vi.mocked(api.getFlags).mockResolvedValue([backendFlag])

    const backendDerivedItem = {
      ...makeReviewItem('f1'),
      sm2: {
        easeFactor: backendFlag.easinessFactor,
        interval: backendFlag.intervalDays,
        repetitions: backendFlag.repetitionCount,
        nextReviewDate: backendFlag.nextReviewDate,
        lastReviewDate: backendFlag.lastReviewedAt,
        lastGrade: 0,
      },
    }
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([backendDerivedItem])

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Mock Answer'))

    expect(screen.queryByText('Ease: 2.50')).not.toBeInTheDocument()
  })

  it('calls reconcileWithBackend before getDueItems on mount', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledTimes(1)
    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledWith(flags)

    const reconcileOrder = vi.mocked(spacedRepetitionService.reconcileWithBackend).mock.invocationCallOrder[0]
    const getDueItemsOrder = vi.mocked(spacedRepetitionService.getDueItems).mock.invocationCallOrder[0]
    expect(reconcileOrder).toBeLessThan(getDueItemsOrder)
  })

  it('syncs a grading decision through spacedRepetitionService.reviewQuestion', async () => {
    const flags = [{ id: 'f1', userId: 'u1', topic: 'Test', question: {}, category: 'REVIEW' as const, notes: null, createdAt: '', updatedAt: '' }]
    vi.mocked(api.getFlags).mockResolvedValue(flags)
    vi.mocked(spacedRepetitionService.getDueItems).mockReturnValue([makeReviewItem('f1')])
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))

    render(<ReviewQueue />)

    await waitFor(() => {
      expect(screen.getByText('Spaced Review')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Mock Answer'))
    fireEvent.click(screen.getByText(/Good/))

    expect(spacedRepetitionService.reviewQuestion).toHaveBeenCalledWith('f1', 4, expect.objectContaining({ easeFactor: 2.5 }))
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
    render(<ReviewQueue />)
    await screen.findByRole('tablist')
  }

  const tab = (name: RegExp) => screen.getByRole('tab', { name })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(spacedRepetitionService.reviewQuestion).mockReturnValue(makeSM2({ interval: 3 }))
  })

  it('opens on Questions and keeps flashcards out of it, with one load for both tabs', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD')],
      [makeReviewItem('q1'), cardItem('c1')],
    )

    expect(tab(/Questions \(1 due\)/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('1 / 1')).toBeInTheDocument()
    expect(screen.queryByText('Front c1')).not.toBeInTheDocument()

    fireEvent.click(tab(/Flashcards \(1 due\)/))
    expect(screen.getByText('Front c1')).toBeInTheDocument()
    expect(api.getFlags).toHaveBeenCalledTimes(2) // the load and its post-reconcile refetch
    expect(spacedRepetitionService.reconcileWithBackend).toHaveBeenCalledTimes(1)
  })

  it('keeps each session when switching tabs, by click or arrow key', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('c1', 'FLASHCARD')],
      [makeReviewItem('q1'), cardItem('c1')],
    )
    fireEvent.click(screen.getByText('Mock Answer'))

    fireEvent.keyDown(tab(/Questions/), { key: 'a' })
    expect(tab(/Questions/)).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(tab(/Questions/), { key: 'ArrowRight' })
    expect(tab(/Flashcards/)).toHaveAttribute('aria-selected', 'true')
    expect(tab(/Flashcards/)).toHaveFocus()
    fireEvent.keyDown(tab(/Flashcards/), { key: 'ArrowLeft' })

    expect(screen.getByText('How well did you know this?')).toBeInTheDocument()
  })

  it('opens on Flashcards when only they are due, grades after the flip and summarises as cards', async () => {
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])

    expect(tab(/Flashcards/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('How well did you know this?')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Front c1/ }))
    fireEvent.click(screen.getByRole('button', { name: /Back c1/ })) // flip back; grading stays
    fireEvent.click(screen.getByText(/Good/))

    expect(screen.getByText('Card 1')).toBeInTheDocument()
    expect(screen.getByText('4.0')).toBeInTheDocument()
    expect(tab(/Flashcards \(0 due\)/)).toBeInTheDocument()

    fireEvent.click(tab(/Questions/))
    expect(screen.getByText('No reviews due today!')).toBeInTheDocument()
  })

  it('shows an empty flashcard tab, with and without cards in the deck', async () => {
    await renderWith([flag('c1', 'FLASHCARD')], [])
    fireEvent.click(tab(/Flashcards/))
    expect(screen.getByText(/You have 1 flashcard\./)).toBeInTheDocument()
  })

  it('uses the plural for more than one card or flagged question', async () => {
    await renderWith(
      [flag('q1', 'REVIEW'), flag('q2', 'REVIEW'), flag('c1', 'FLASHCARD'), flag('c2', 'FLASHCARD')],
      [],
    )
    expect(screen.getByText(/You have 2 flagged questions\./)).toBeInTheDocument()
    fireEvent.click(tab(/Flashcards/))
    expect(screen.getByText(/You have 2 flashcards\./)).toBeInTheDocument()
  })

  it('removes a card only after confirming, then moves on', async () => {
    vi.mocked(api.deleteFlag).mockResolvedValue(undefined)
    await renderWith(
      [flag('c1', 'FLASHCARD'), flag('c2', 'FLASHCARD')],
      [cardItem('c1'), cardItem('c2')],
    )

    fireEvent.click(screen.getByText('Remove card'))
    fireEvent.click(screen.getByText('Cancel'))
    expect(api.deleteFlag).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Remove card'))
    fireEvent.click(screen.getByText('Yes'))
    expect(await screen.findByText('Front c2')).toBeInTheDocument()
    expect(api.deleteFlag).toHaveBeenCalledWith('c1')

    fireEvent.click(screen.getByText('Remove card'))
    fireEvent.click(screen.getByText('Yes'))
    expect(await screen.findByText('Add flashcards from any rationale to build your deck.')).toBeInTheDocument()
    expect(tab(/Flashcards \(0 due\)/)).toBeInTheDocument()
    expect(screen.queryByText('NaN')).not.toBeInTheDocument()
  })

  it('says so when a card cannot be removed and stays on it', async () => {
    vi.mocked(api.deleteFlag).mockRejectedValue(new Error('boom'))
    await renderWith([flag('c1', 'FLASHCARD')], [cardItem('c1')])

    fireEvent.click(screen.getByText('Remove card'))
    fireEvent.click(screen.getByText('Yes'))

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't remove the card")
    expect(screen.getByText('Front c1')).toBeInTheDocument()
  })
})
