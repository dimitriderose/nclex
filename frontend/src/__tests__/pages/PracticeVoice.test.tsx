import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PracticePage } from '../../pages/PracticePage'
import { questionService } from '../../services/question-service'
import { offlineBank } from '../../services/offline-bank'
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
    getStudyPlan: vi.fn(() => new Promise(() => {})),
    getFlags: vi.fn(() => new Promise(() => {})),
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

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('says why the next question would not load, and retries on "next" or "try again"', async () => {
    vi.useFakeTimers()
    const spoken: any[] = []
    const mics: any[] = []
    vi.stubGlobal('speechSynthesis', { speak: (u: unknown) => spoken.push(u), cancel: vi.fn() })
    vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
    vi.stubGlobal('SpeechRecognition', vi.fn(() => {
      const instance = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
      mics.push(instance)
      return instance
    }))
    const noOfflineQuestion = vi.spyOn(offlineBank, 'getRandomQuestion').mockReturnValue(null)
    const failure = 'Could not generate a question. Check your connection or try a different topic.'
    const said = () => spoken.map((u) => u.text).join(' ')
    const finishSpeaking = async () => {
      const last = spoken[spoken.length - 1]
      spoken.length = 0
      await act(async () => { last.onend() })
    }
    const sayAndWait = async (transcript: string) => {
      await act(async () => { mics[mics.length - 1].onresult({ results: [[{ transcript }]] }) })
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
    }

    render(<PracticePage />, { wrapper: MemoryRouter })
    await act(async () => { fireEvent.click(screen.getByText('New Question')) })
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    fireEvent.click(screen.getByRole('checkbox'))
    await finishSpeaking()

    vi.mocked(questionService.generate).mockRejectedValue(new Error('offline'))
    await act(async () => { fireEvent.click(screen.getByText('Skip')) })
    expect(said()).toBe(failure)
    await finishSpeaking()

    // The same message again, then by the other phrase.
    for (const phrase of ['next', 'try again']) {
      const before = mics.length
      await sayAndWait(phrase)
      expect(said()).toBe(failure)
      await finishSpeaking()
      expect(mics.length).toBe(before + 1)
    }

    // Turning hands-free back on says it too.
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('checkbox'))
    expect(said()).toBe(failure)
    await finishSpeaking()

    vi.mocked(questionService.generate).mockResolvedValue(question)
    await sayAndWait('next question')
    expect(said()).toContain('Which drug?')
    noOfflineQuestion.mockRestore()
  })

  it('stays open while loading, and a repeated question starts unanswered', async () => {
    render(<PracticePage />, { wrapper: MemoryRouter })
    expect(screen.queryByRole('button', { name: 'Voice' })).not.toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByText('New Question')) })

    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    const panel = screen.getByRole('region', { name: 'Voice assistant' })
    fireEvent.click(screen.getByText('Digoxin'))
    await act(async () => { fireEvent.click(screen.getByText('Submit Answer')) })
    expect(screen.getByRole('button', { name: 'Read explanation' })).toBeInTheDocument()

    let resolve: (q: GeneratedQuestion) => void = () => {}
    vi.mocked(questionService.generate).mockReturnValue(new Promise((r) => { resolve = r }))
    fireEvent.click(screen.getByText('Next Question'))
    expect(screen.getByRole('region', { name: 'Voice assistant' })).toBe(panel)
    expect(screen.queryByRole('button', { name: 'Read question' })).not.toBeInTheDocument()

    await act(async () => { resolve(question) })
    expect(screen.getByRole('region', { name: 'Voice assistant' })).toBe(panel)
    expect(screen.getByText('Submit Answer')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Read explanation' })).not.toBeInTheDocument()
  })
})
