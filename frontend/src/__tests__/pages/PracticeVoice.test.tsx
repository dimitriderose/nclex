import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PracticePage } from '../../pages/PracticePage'
import { questionService } from '../../services/question-service'
import type { GeneratedQuestion } from '../../types/content'

vi.mock('../../services/question-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/question-service')>()
  return {
    questionService: Object.assign(actual.questionService, {
      generate: vi.fn(),
      generateBatch: vi.fn(),
      recordAttempt: vi.fn(),
    }),
  }
})
vi.mock('../../services/api', () => ({
  api: {
    appendHistory: vi.fn().mockResolvedValue(undefined),
    getQuestionFlag: vi.fn().mockRejectedValue({ status: 404 }),
  },
}))

const question: GeneratedQuestion = {
  id: 'same-id',
  type: 'mc',
  stem: 'Which drug?',
  options: [{ id: 'A', text: 'Digoxin', isCorrect: true }],
  rationale: 'Because.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Pharmacological Therapies',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
}

describe('PracticePage voice', () => {
  beforeEach(() => {
    vi.mocked(questionService.generate).mockResolvedValue(question)
    vi.mocked(questionService.generateBatch).mockResolvedValue([])
    vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined as never)
  })

  it('stays open while loading, and a repeated question starts unanswered', async () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.queryByRole('button', { name: 'Voice' })).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('New Question')) })

    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    const panel = screen.getByText('NCLEX Voice Assistant')
    fireEvent.click(screen.getByText('Digoxin'))
    await act(async () => { fireEvent.click(screen.getByText('Submit Answer')) })
    expect(screen.getByRole('button', { name: 'Read explanation' })).toBeInTheDocument()

    let resolve: (q: GeneratedQuestion) => void = () => {}
    vi.mocked(questionService.generate).mockReturnValue(new Promise((r) => { resolve = r }))
    fireEvent.click(screen.getByText('Next Question'))
    expect(screen.getByText('NCLEX Voice Assistant')).toBe(panel)
    expect(screen.queryByRole('button', { name: 'Read question' })).not.toBeInTheDocument()

    await act(async () => { resolve(question) })
    expect(screen.getByText('NCLEX Voice Assistant')).toBe(panel)
    expect(screen.getByText('Submit Answer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Read explanation' })).not.toBeInTheDocument()
  })
})
