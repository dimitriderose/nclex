import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { PracticePage } from '../../pages/PracticePage'
import { VoicePage } from '../../pages/VoicePage'
import { api } from '../../services/api'
import { questionService } from '../../services/question-service'
import type { GeneratedQuestion } from '../../types/content'

vi.mock('../../services/question-service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/question-service')>()
  return {
    questionService: Object.assign(actual.questionService, {
      generate: vi.fn(),
      generateBatch: vi.fn(),
      recordAttempt: vi.fn(),
      getSubtopics: vi.fn(),
    }),
  }
})
vi.mock('../../services/api', () => ({
  api: {
    appendHistory: vi.fn(),
    getStudyPlan: vi.fn(),
    getFlags: vi.fn(),
    getQuestionFlag: vi.fn(),
    findTextbookChapters: vi.fn(),
  },
}))

const topic = 'Pharmacological Therapies'
const plan = (items: { topic: string; questionCount: number }[], answeredToday = 0) =>
  ({ answeredToday, dailyQuestionGoal: 20, items }) as never

let count = 0
const makeQuestion = (of: string): GeneratedQuestion => ({
  id: `q${++count}`,
  type: 'mc',
  stem: `Stem ${count}?`,
  options: [{ id: 'A', text: 'Digoxin', isCorrect: true }],
  rationale: 'Because.',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: of,
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
})

let spoken: any[] = []
let mics: any[] = []
const said = () => spoken.map((u) => u.text).join(' ')
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const finishSpeaking = async () => {
  const last = spoken[spoken.length - 1]
  spoken = []
  await act(async () => { last?.onend() })
}
const hear = async (transcript: string) => {
  spoken = []
  await act(async () => { mics[mics.length - 1].onresult({ results: [[{ transcript }]] }) })
  await tick(2000)
}
const view = () => within(screen.getByRole('dialog'))

function Where() {
  const { pathname, search, state } = useLocation()
  return <p data-testid="where">{`${pathname}${search} ${JSON.stringify(state)}`}</p>
}

beforeEach(() => {
  vi.useFakeTimers()
  sessionStorage.clear()
  count = 0
  spoken = []
  mics = []
  vi.mocked(api.getQuestionFlag).mockRejectedValue({ status: 404 })
  vi.mocked(questionService.generate).mockReset().mockImplementation(async (r) => makeQuestion(r.topic))
  vi.mocked(questionService.generateBatch).mockResolvedValue([])
  vi.mocked(questionService.recordAttempt).mockResolvedValue(undefined as never)
  vi.mocked(questionService.getSubtopics).mockResolvedValue([])
  vi.mocked(api.appendHistory).mockResolvedValue(undefined as never)
  vi.mocked(api.getFlags).mockResolvedValue([])
  vi.mocked(api.findTextbookChapters).mockResolvedValue([])
  vi.mocked(api.getStudyPlan).mockReset()
  vi.stubGlobal('speechSynthesis', { speak: (u: unknown) => spoken.push(u), cancel: vi.fn() })
  vi.stubGlobal('SpeechSynthesisUtterance', vi.fn((text: string) => ({ text })))
  vi.stubGlobal('SpeechRecognition', vi.fn(() => {
    const instance = { start: vi.fn(), stop: vi.fn(), abort: vi.fn() }
    mics.push(instance)
    return instance
  }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the card on the Voice page', () => {
  const show = async () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<><VoicePage /><Where /></>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    )
    await tick(10)
  }

  it('starts on the next topic of the plan', async () => {
    vi.mocked(api.getStudyPlan).mockResolvedValue(plan([{ topic, questionCount: 10 }]))
    await show()
    expect(screen.getByText(`Next in today's plan: ${topic}, 10 questions`)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose a topic' })).toHaveAttribute('href', '/practice')
    fireEvent.click(screen.getByRole('link', { name: "Start today's plan" }))
    expect(screen.getByTestId('where').textContent).toBe('/?topic=Pharmacological+Therapies&count=10 {"handsFree":true}')
  })

  it.each([
    ['there is no plan', () => Promise.reject(new Error('down'))],
    ['the plan is done', () => Promise.resolve(plan([{ topic, questionCount: 5 }], 20))],
  ])('starts on any topic when %s', async (_, answer) => {
    vi.mocked(api.getStudyPlan).mockImplementation(answer)
    await show()
    fireEvent.click(screen.getByRole('link', { name: 'Start practicing' }))
    expect(screen.getByTestId('where').textContent).toBe('/practice {"handsFree":"any"}')
  })
})

describe('Practice from the card', () => {
  const show = async (props: Parameters<typeof PracticePage>[0]) => {
    render(<PracticePage {...props} />, { wrapper: MemoryRouter })
    await tick(10)
  }

  it('asks once for the first question of the plan', async () => {
    vi.mocked(api.getStudyPlan).mockReturnValue(new Promise(() => {}))
    await show({ planned: { topic, count: 10 }, handsFree: true })
    expect(questionService.generate).toHaveBeenCalledTimes(1)
    expect(said()).toContain('Stem 1?')
  })

  it('waits for "Start hands-free" after "Choose a topic", however the list is moved through', async () => {
    await show({ handsFree: 'choose' })
    for (const value of ['Management of Care', 'Physiological Adaptation']) {
      fireEvent.change(screen.getByLabelText('Topic'), { target: { value } })
      await tick(600)
    }
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(questionService.generate).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start hands-free' })) })
    await tick(10)
    expect(screen.getByRole('dialog', { name: 'Question 1, Physiological Adaptation' })).toBeInTheDocument()
    expect(said()).toContain('Stem 1?')
    expect(questionService.generate).toHaveBeenCalledTimes(1)
  })

  it('starts on the topic already chosen with one tap', async () => {
    await show({ handsFree: 'choose' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start hands-free' })) })
    await tick(10)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('takes any topic', async () => {
    await show({ handsFree: 'any' })
    expect(vi.mocked(questionService.generate).mock.calls[0][0].topic).toBe('Any topic')
  })

  const answer = async () => {
    await finishSpeaking()
    await hear('a')
    await finishSpeaking()
    await hear('yes')
  }

  it('says what is next once the topic is done, and goes on to it at "next"', async () => {
    vi.mocked(api.getStudyPlan).mockResolvedValue(plan([
      { topic, questionCount: 1 }, { topic: 'Management of Care', questionCount: 8 },
    ]))
    await show({ planned: { topic, count: 2 }, handsFree: true })
    await answer()
    expect(said()).not.toContain("That's")
    await finishSpeaking()
    await hear('next')
    await answer()
    const line = "That's 2. Next in your plan is Management of Care, 8 questions. Say next to go on."
    expect(said()).toContain(line)
    expect(view().getByText(line)).toBeInTheDocument()
    await finishSpeaking()
    await hear('next')
    await tick(600)
    expect(screen.getByRole('dialog', { name: 'Question 3, Management of Care' })).toBeInTheDocument()
    expect(said()).toContain('Stem 3?')
    expect(screen.getByText('Study plan: 0 of 8 Management of Care questions')).toBeInTheDocument()
  })

  const next = 'Management of Care'
  const other = 'Physiological Adaptation'
  const goOnAndAnswer = async () => {
    await finishSpeaking()
    await hear('next')
    await tick(600)
    await answer()
  }

  it('counts an answer at once, and keeps it to its own topic when the save is late', async () => {
    const saves: (() => void)[] = []
    vi.mocked(api.appendHistory).mockImplementation(() => new Promise((done) => saves.push(() => done(undefined as never))))
    vi.mocked(api.getStudyPlan).mockResolvedValue(plan([{ topic: next, questionCount: 8 }]))
    await show({ planned: { topic, count: 2 }, handsFree: true })
    await answer()
    // Longer than the lookup waits for a save.
    await tick(3000)
    await finishSpeaking()
    await hear('next')
    await answer()
    expect(said()).toContain("That's 2.")
    await finishSpeaking()
    await hear('next')
    await tick(600)
    await act(async () => { saves.forEach((save) => save()) })
    await tick(10)
    expect(screen.getByText(`Study plan: 0 of 8 ${next} questions`)).toBeInTheDocument()
  })

  it('counts a topic that comes round again from nothing', async () => {
    const items = (name: string) => plan([{ topic: name, questionCount: 1 }])
    vi.mocked(api.getStudyPlan).mockResolvedValueOnce(items(next)).mockResolvedValueOnce(items(other))
      .mockResolvedValue(items(next))
    await show({ planned: { topic, count: 1 }, handsFree: true })
    await answer()
    await goOnAndAnswer()
    await goOnAndAnswer()
    await finishSpeaking()
    await hear('next')
    await tick(600)
    expect(screen.getByText(`Study plan: 0 of 1 ${next} questions`)).toBeInTheDocument()
  })

  it.each([
    ['the last answer finishes the day', 19, "You've finished today's plan."],
    ['the day has less left than the topic asks', 16, `Next in your plan is ${next}, 3 questions.`],
  ])('allows for the answer still to come where %s', async (_, answeredToday, line) => {
    vi.mocked(api.getStudyPlan).mockResolvedValue(plan([{ topic: next, questionCount: 8 }], answeredToday))
    await show({ planned: { topic, count: 1 }, handsFree: true })
    await answer()
    expect(said()).toContain(line)
  })

  it.each([
    ["That's 1. You've finished today's plan. Say next to keep practicing.", () => Promise.resolve(plan([], 20))],
    ["That's 1. Say next to keep practicing.", () => Promise.reject(new Error('offline'))],
  ])('says "%s"', async (line, answerWith) => {
    vi.mocked(api.getStudyPlan).mockImplementation(answerWith)
    await show({ planned: { topic, count: 1 }, handsFree: true })
    await answer()
    expect(said()).toContain(line)
    await finishSpeaking()
    await hear('next')
    expect(said()).toContain('Stem 2?')
  })
})

describe('a dose in hands-free', () => {
  it('keeps the formula behind "Show formula" until answered', async () => {
    vi.mocked(questionService.generate).mockResolvedValue({
      ...makeQuestion(topic), type: 'dosage', options: [], calculation: { formula: 'D/H', correctAnswer: 5, unit: 'mL' },
    })
    render(<PracticePage handsFree />, { wrapper: MemoryRouter })
    await tick(10)
    expect(view().queryByText('Formula: D/H')).not.toBeInTheDocument()
    fireEvent.click(view().getByRole('button', { name: 'Show formula' }))
    expect(view().getByText('Formula: D/H')).toBeInTheDocument()
    fireEvent.click(view().getByRole('button', { name: 'Hide formula' }))
    expect(view().queryByText('Formula: D/H')).not.toBeInTheDocument()
  })
})
