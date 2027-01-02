import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../../App'
import { questionService } from '../../services/question-service'
import type { GeneratedQuestion } from '../../types/content'

vi.mock('../../services/question-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/question-service')>()
  return {
    questionService: Object.assign(actual.questionService, {
      generate: vi.fn(),
      generateBatch: vi.fn(),
      getSubtopics: vi.fn(),
      recordAttempt: vi.fn(),
    }),
  }
})
vi.mock('../../services/api', () => ({
  api: {
    getSignUpInfo: () => Promise.resolve({ linkRequired: false }),
    getMe: vi.fn().mockResolvedValue({ authenticated: true, email: 'a@b.com', role: 'USER', userId: '1' }),
    appendHistory: vi.fn().mockResolvedValue(undefined),
    getQuestionFlag: vi.fn().mockRejectedValue({ status: 404 }),
    getStudyPlan: vi.fn().mockRejectedValue(new Error('not needed')),
    getFlags: vi.fn().mockRejectedValue(new Error('not needed')),
  },
}))
vi.mock('../../services/content-setup', () => ({ contentSetup: { needsSetup: () => false } }))

const question: GeneratedQuestion = {
  id: 'q1', type: 'mc', stem: 'Which drug?', options: [{ id: 'A', text: 'Digoxin', isCorrect: true }],
  rationale: 'Because.', ncjmmStep: 'take_action', ncjmmValidated: true, topic: 'Pharmacological Therapies',
  difficulty: 'medium', source: 'OpenStax', sourceKey: 'k', createdAt: '2026-01-01T00:00:00Z',
}

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('a practice suggestion tapped from Practice', () => {
  // The second address is the one already open, after another topic was picked there.
  it.each(['/practice', '/?topic=Management+of+Care'])('switches to its topic from %s', async (start) => {
    vi.mocked(questionService.generate).mockResolvedValue(question)
    vi.mocked(questionService.generateBatch).mockResolvedValue([])
    vi.mocked(questionService.getSubtopics).mockResolvedValue([])
    vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined as never)
    vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() })
    vi.stubGlobal('SpeechSynthesisUtterance', class {})
    // Heard once: the mic that opens while the reply is on its way hears nothing.
    let heard = false
    vi.stubGlobal('SpeechRecognition', class {
      onresult: ((e: unknown) => void) | null = null
      start() {
        if (!heard) this.onresult?.({ results: [[{ transcript: 'What next?' }]] })
        heard = true
      }
      stop() {}
      abort() {}
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({
        answer: 'Try this.',
        suggestions: [{ kind: 'PRACTICE', title: 'Practice Management of Care', detail: 'Not practiced yet', url: '/?topic=Management+of+Care' }],
      }),
    }))

    render(<MemoryRouter initialEntries={[start]}><App /></MemoryRouter>)
    const topic = await screen.findByLabelText('Topic')
    fireEvent.change(topic, { target: { value: 'Pharmacological Therapies' } })
    await act(async () => { fireEvent.click(screen.getByText('New Question')) })
    fireEvent.click(screen.getByRole('button', { name: 'Voice' }))
    fireEvent.click(screen.getByText('Digoxin'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' })) })
    fireEvent.click(screen.getByRole('button', { name: 'Start talking' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: /Practice Management of Care/ })) })

    expect(screen.getByLabelText('Topic')).toHaveValue('Management of Care')
    expect(screen.queryByText('Which drug?')).not.toBeInTheDocument()
  })
})
