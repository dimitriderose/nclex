import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRef } from 'react'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { QuestionCard } from '../../components/QuestionCard'
import type { QuestionCardHandle } from '../../components/QuestionCard'
import type { GeneratedQuestion } from '../../types/content'

// Mock the question-service module
vi.mock('../../services/question-service', () => ({
  questionService: {
    scoreSATA: vi.fn().mockReturnValue(1.0),
    scoreDosage: vi.fn().mockReturnValue(true),
    scoreMC: vi.fn().mockReturnValue(true),
  },
}))

vi.mock('../../services/api', () => ({
  api: {
    createFlashcard: vi.fn(),
    submitReport: vi.fn(),
    getQuestionFlag: vi.fn(() => new Promise(() => {})),
    findTextbookChapters: vi.fn().mockResolvedValue([]),
  },
}))

import { questionService } from '../../services/question-service'
import { api } from '../../services/api'

function makeMCQuestion(overrides: Partial<GeneratedQuestion> = {}): GeneratedQuestion {
  return {
    id: 'q1',
    type: 'mc',
    stem: 'What is the normal adult heart rate?',
    options: [
      { id: 'A', text: '40-60 bpm', isCorrect: false },
      { id: 'B', text: '60-100 bpm', isCorrect: true },
      { id: 'C', text: '100-120 bpm', isCorrect: false },
      { id: 'D', text: '120-140 bpm', isCorrect: false },
    ],
    rationale: 'Normal adult heart rate is 60-100 bpm.',
    ncjmmStep: 'recognize_cues',
    ncjmmValidated: true,
    topic: 'Cardiovascular',
    subtopic: 'Vital Signs',
    difficulty: 'easy',
    source: 'Saunders',
    sourceKey: 'Cardiovascular',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function makeSATAQuestion(): GeneratedQuestion {
  return makeMCQuestion({
    id: 'q-sata',
    type: 'sata',
    stem: 'Select all signs of dehydration.',
    options: [
      { id: 'A', text: 'Dry mucous membranes', isCorrect: true },
      { id: 'B', text: 'Decreased urine output', isCorrect: true },
      { id: 'C', text: 'Hypertension', isCorrect: false },
      { id: 'D', text: 'Tachycardia', isCorrect: true },
    ],
    rationale: 'Signs of dehydration include dry membranes and tachycardia.',
  })
}

function makeDosageQuestion(): GeneratedQuestion {
  return makeMCQuestion({
    id: 'q-dosage',
    type: 'dosage',
    stem: 'Calculate the IV flow rate.',
    options: [],
    calculation: {
      formula: 'Volume / Time',
      correctAnswer: 25,
      unit: 'mL/hr',
      tolerance: 0.5,
    },
    rationale: 'The correct flow rate is 25 mL/hr.',
  })
}

describe('QuestionCard', () => {
  const onAnswer = vi.fn()

  beforeEach(() => {
    onAnswer.mockClear()
    vi.clearAllMocks()
  })

  // ── Rendering ────────────────────────────────────────────────

  it('offers a flashcard with the rationale', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={vi.fn()} showRationale />)
    expect(screen.getByRole('button', { name: 'Add to flashcard +' })).toBeInTheDocument()
  })

  it('offers flag buttons unless told not to', () => {
    const { unmount } = render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByRole('group', { name: 'Flag this question' })).toBeInTheDocument()
    unmount()

    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} allowFlag={false} />)
    expect(screen.queryByRole('group', { name: 'Flag this question' })).not.toBeInTheDocument()
  })

  it('renders question stem', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByText('What is the normal adult heart rate?')).toBeInTheDocument()
  })

  it('renders all options for MC question', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByText('40-60 bpm')).toBeInTheDocument()
    expect(screen.getByText('60-100 bpm')).toBeInTheDocument()
    expect(screen.getByText('100-120 bpm')).toBeInTheDocument()
    expect(screen.getByText('120-140 bpm')).toBeInTheDocument()
  })

  const answer = () => {
    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))
  }

  it('renders header badges (type, difficulty, NCJMM)', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.queryByText('Multiple choice')).not.toBeInTheDocument()
    answer()
    expect(screen.getByText('Multiple choice')).toBeInTheDocument()
    expect(screen.getByText('Easy')).toBeInTheDocument()
    expect(screen.getByText('Recognize Cues')).toBeInTheDocument()
  })

  it.each([false, true])('leaves out a missing step (quiet footer: %s)', (quietFooter) => {
    const question = makeMCQuestion({ ncjmmStep: undefined })
    const { container } = render(<QuestionCard question={question} onAnswer={onAnswer} quietFooter={quietFooter} />)
    answer()
    expect(container).not.toHaveTextContent('undefined')
    expect(container.querySelector('.badge-ncjmm')).toBeNull()
    if (quietFooter) expect(screen.getByText('Multiple choice \u00B7 Easy')).toBeInTheDocument()
  })

  it('does not mark a question as approved', () => {
    render(<QuestionCard question={makeMCQuestion({ ncjmmValidated: true })} onAnswer={onAnswer} />)
    answer()
    expect(screen.queryByTitle('NCJMM tag validated')).not.toBeInTheDocument()
  })

  it('shows the subtopic only after the answer is submitted', () => {
    const { container } = render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} showRationale />)
    const topicEl = container.querySelector('.question-topic')!
    expect(topicEl.textContent).toBe('Cardiovascular')
    fireEvent.click(container.querySelector('.question-option')!)
    expect(topicEl.textContent).toBe('Cardiovascular')
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(topicEl.textContent).toBe('Cardiovascular \u203A Vital Signs')
  })

  it('renders topic without subtopic when subtopic is undefined', () => {
    const { container } = render(<QuestionCard question={makeMCQuestion({ subtopic: undefined })} onAnswer={onAnswer} />)
    const topicEl = container.querySelector('.question-topic')!
    expect(topicEl.textContent).toBe('Cardiovascular')
  })

  it('renders Submit Answer button', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByRole('button', { name: /submit answer/i })).toBeInTheDocument()
  })

  it('Submit button is disabled when no option is selected', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByRole('button', { name: /submit answer/i })).toBeDisabled()
  })

  // ── MC interaction ───────────────────────────────────────────

  it('selects an option on click and enables submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    fireEvent.click(screen.getByText('60-100 bpm'))
    expect(screen.getByRole('button', { name: /submit answer/i })).not.toBeDisabled()
  })

  it('calls onAnswer with correct result on MC submit', () => {
    vi.mocked(questionService.scoreMC).mockReturnValue(true)
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(onAnswer).toHaveBeenCalledOnce()
    const result = onAnswer.mock.calls[0][0]
    expect(result.questionId).toBe('q1')
    expect(result.correct).toBe(true)
    expect(result.credit).toBe(1)
    expect(result.selectedIds).toEqual(['B'])
    expect(result.ncjmmStep).toBe('recognize_cues')
    expect(result.topic).toBe('Cardiovascular')
    expect(result.timeTaken).toBeGreaterThanOrEqual(0)
  })

  it('calls onAnswer with incorrect result when wrong MC answer', () => {
    vi.mocked(questionService.scoreMC).mockReturnValue(false)
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('40-60 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(onAnswer).toHaveBeenCalledOnce()
    const result = onAnswer.mock.calls[0][0]
    expect(result.correct).toBe(false)
    expect(result.credit).toBe(0)
  })

  it('shows rationale after submission', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.queryByText(/normal adult heart rate is 60-100/i)).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.getByText(/normal adult heart rate is 60-100/i)).toBeInTheDocument()
  })

  it('shows source attribution after submission', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.getByText(/Source: Saunders/i)).toBeInTheDocument()
  })

  it('hides Submit button after submission', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.queryByRole('button', { name: /submit answer/i })).not.toBeInTheDocument()
  })

  it('disables option buttons after submission', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    // The report button stays enabled, so look at the options only.
    const optionButtons = [...document.querySelectorAll('.question-options button')]
    expect(optionButtons).toHaveLength(4)
    optionButtons.forEach((btn) => {
      expect(btn).toBeDisabled()
    })
  })

  it('does not allow double submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))
    expect(onAnswer).toHaveBeenCalledOnce()
  })

  it('MC selects only one option at a time', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('40-60 bpm'))
    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const result = onAnswer.mock.calls[0][0]
    expect(result.selectedIds).toEqual(['B'])
  })

  // ── SATA interaction ─────────────────────────────────────────

  it('renders SATA instruction text', () => {
    render(<QuestionCard question={makeSATAQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByText(/select all that apply/i)).toBeInTheDocument()
  })

  it('allows multiple selections for SATA', () => {
    vi.mocked(questionService.scoreSATA).mockReturnValue(1.0)
    render(<QuestionCard question={makeSATAQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('Dry mucous membranes'))
    fireEvent.click(screen.getByText('Decreased urine output'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const result = onAnswer.mock.calls[0][0]
    expect(result.selectedIds).toContain('A')
    expect(result.selectedIds).toContain('B')
    expect(result.selectedIds).toHaveLength(2)
  })

  it('toggles SATA selection on re-click', () => {
    vi.mocked(questionService.scoreSATA).mockReturnValue(0.5)
    render(<QuestionCard question={makeSATAQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('Dry mucous membranes'))
    fireEvent.click(screen.getByText('Dry mucous membranes')) // deselect
    fireEvent.click(screen.getByText('Tachycardia'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const result = onAnswer.mock.calls[0][0]
    expect(result.selectedIds).toEqual(['D'])
  })

  it('counts a SATA answer correct only at full marks', () => {
    vi.mocked(questionService.scoreSATA).mockReturnValue(2 / 3)
    render(<QuestionCard question={makeSATAQuestion()} onAnswer={onAnswer} />)
    fireEvent.click(screen.getByText('Dry mucous membranes'))
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(onAnswer.mock.calls[0][0]).toMatchObject({ correct: false, credit: 2 / 3 })
  })

  it('renders dosage input instead of options', () => {
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByPlaceholderText(/enter your answer/i)).toBeInTheDocument()
    expect(screen.getByText('mL/hr')).toBeInTheDocument()
  })

  it('keeps the dosage formula back until it is asked for', () => {
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)
    expect(screen.queryByText(/Formula:/)).not.toBeInTheDocument()

    const show = screen.getByRole('button', { name: 'Show formula' })
    expect(show).toHaveAttribute('aria-expanded', 'false')
    expect(show).toHaveAttribute('type', 'button')
    fireEvent.click(show)
    expect(screen.getByText(/Formula: Volume \/ Time/)).toBeInTheDocument()

    const hide = screen.getByRole('button', { name: 'Hide formula' })
    expect(hide).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(hide)
    expect(screen.queryByText(/Formula:/)).not.toBeInTheDocument()
  })

  it('shows the dosage formula once answered, with no button', () => {
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)
    fireEvent.change(screen.getByPlaceholderText(/enter your answer/i), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.getByText(/Formula: Volume \/ Time/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /formula/i })).not.toBeInTheDocument()
  })

  it('has no formula button when the formula is empty', () => {
    const question = makeDosageQuestion()
    render(<QuestionCard question={{ ...question, calculation: { ...question.calculation!, formula: '' } }} onAnswer={onAnswer} />)
    expect(screen.queryByRole('button', { name: /formula/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Formula:/)).not.toBeInTheDocument()
  })

  it('Submit button is disabled when dosage answer is empty', () => {
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)
    expect(screen.getByRole('button', { name: /submit answer/i })).toBeDisabled()
  })

  it('handles correct dosage answer submission', () => {
    vi.mocked(questionService.scoreDosage).mockReturnValue(true)
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)

    const input = screen.getByPlaceholderText(/enter your answer/i)
    fireEvent.change(input, { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(onAnswer).toHaveBeenCalledOnce()
    const result = onAnswer.mock.calls[0][0]
    expect(result.correct).toBe(true)
    expect(result.credit).toBe(1)
  })

  it('shows correct answer after dosage submission', () => {
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)

    const input = screen.getByPlaceholderText(/enter your answer/i)
    fireEvent.change(input, { target: { value: '25' } })
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.getByText(/Correct answer: 25 mL\/hr/i)).toBeInTheDocument()
  })

  it('handles incorrect dosage answer', () => {
    vi.mocked(questionService.scoreDosage).mockReturnValue(false)
    render(<QuestionCard question={makeDosageQuestion()} onAnswer={onAnswer} />)

    const input = screen.getByPlaceholderText(/enter your answer/i)
    fireEvent.change(input, { target: { value: '30' } })
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(onAnswer.mock.calls[0][0].correct).toBe(false)
    expect(onAnswer.mock.calls[0][0].credit).toBe(0)
  })

  // ── showRationale prop ───────────────────────────────────────

  it('shows rationale immediately when forceShowRationale is true', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} showRationale={true} />)
    expect(screen.getByText(/normal adult heart rate is 60-100/i)).toBeInTheDocument()
  })

  it('hides rationale initially when forceShowRationale is omitted', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)
    expect(screen.queryByText(/normal adult heart rate is 60-100/i)).not.toBeInTheDocument()
  })

  // ── Option class assignment ──────────────────────────────────

  it('marks correct options with correct class after submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const correctBtn = screen.getByText('60-100 bpm').closest('button')!
    expect(correctBtn.className).toContain('correct')
  })

  it('marks incorrect selection with incorrect class after submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('40-60 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const incorrectBtn = screen.getByText('40-60 bpm').closest('button')!
    expect(incorrectBtn.className).toContain('incorrect')
  })

  // ── Source attribution ───────────────────────────────────────

  it('shows the source without the sourceKey', () => {
    const q = makeMCQuestion({ source: 'Saunders', sourceKey: 'cardio_ch5', topic: 'Cardiovascular' })
    render(<QuestionCard question={q} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    expect(screen.getByText(/Source: Saunders/).textContent).not.toContain('cardio_ch5')
  })

  // ── Correct/incorrect visual feedback ────────────────────────

  it('labels a right pick after submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const correctBtn = screen.getByText('60-100 bpm').closest('button')!
    expect(correctBtn).toHaveTextContent('You picked')
  })

  it('labels a wrong pick after submit', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('40-60 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    const incorrectBtn = screen.getByText('40-60 bpm').closest('button')!
    expect(incorrectBtn).toHaveTextContent('Wrong pick')
  })

  it('does not change selection after submission', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: /submit answer/i }))

    // Try clicking another option - should be disabled
    fireEvent.click(screen.getByText('40-60 bpm'))
    // onAnswer should still only have been called once
    expect(onAnswer).toHaveBeenCalledOnce()
  })

  it('offers a report button before and after answering', () => {
    render(<QuestionCard question={makeMCQuestion()} onAnswer={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Report question' })).toBeInTheDocument()

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(screen.getByRole('button', { name: 'Report question' })).toBeInTheDocument()
  })
})

describe('QuestionCard textbook link', () => {
  it('looks up the section only once answered, even with the rationale already showing', async () => {
    vi.mocked(api.findTextbookChapters).mockClear().mockResolvedValueOnce([
      { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.7 Cardiac Glycosides', href: 'c.xhtml' },
    ])
    // A stem no other test uses: answers are remembered.
    render(<QuestionCard question={makeMCQuestion({ stem: 'Which pulse is normal?' })} onAnswer={vi.fn()} showRationale />)
    expect(api.findTextbookChapters).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('60-100 bpm'))
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(await screen.findByRole('button', { name: /Read: 6\.7 Cardiac Glycosides/ })).toBeInTheDocument()
    expect(api.findTextbookChapters).toHaveBeenCalledWith({
      topic: 'Cardiovascular',
      subtopic: 'Vital Signs',
      text: 'Which pulse is normal?\nNormal adult heart rate is 60-100 bpm.',
      source: 'Saunders',
      limit: 1,
    })
  })
})

describe('QuestionCard result', () => {
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
  const result = (container: HTMLElement) => container.querySelector('.question-result')!
  const option = (text: string) => screen.getByText(text).closest('button')!

  beforeEach(() => {
    vi.mocked(questionService.scoreMC).mockReturnValue(true)
    vi.mocked(questionService.scoreSATA).mockReturnValue(1)
    vi.mocked(questionService.scoreDosage).mockReturnValue(true)
  })

  it('says Correct for a right single choice, without a note', () => {
    const missNote = vi.fn()
    const { container } = render(<QuestionCard question={makeMCQuestion()} onAnswer={vi.fn()} missNote={missNote} />)
    expect(result(container)).toBeNull()
    fireEvent.click(screen.getByText('60-100 bpm'))
    submit()

    expect(result(container)).toHaveTextContent(/^Correct$/)
    expect(result(container)).toHaveAttribute('role', 'status')
    expect(option('60-100 bpm')).toHaveTextContent('You picked')
    expect(option('40-60 bpm').querySelector('.answer-mark')).toBeNull()
    expect(missNote).not.toHaveBeenCalled()
  })

  it('says Not quite, marks both options and adds the note', () => {
    vi.mocked(questionService.scoreMC).mockReturnValue(false)
    const { container } = render(
      <QuestionCard question={makeMCQuestion()} onAnswer={vi.fn()} missNote={() => 'Saved to Review.'} />,
    )
    fireEvent.click(screen.getByText('40-60 bpm'))
    submit()

    expect(result(container).textContent).toBe('Not quiteSaved to Review.')
    expect(option('40-60 bpm')).toHaveTextContent('Wrong pick')
    expect(option('60-100 bpm')).toHaveTextContent('Right answer')
    expect(option('60-100 bpm')).toHaveClass('missed')
  })

  it.each([
    [['Dry mucous membranes', 'Hypertension'], 0, 'wrong', 'Not quite, 0 of 3 points1 right, 1 wrong, 2 missed. Each wrong pick takes 1 point off.'],
    [['Dry mucous membranes', 'Decreased urine output'], 2 / 3, 'partial', 'Partly right, 2 of 3 points2 right, 1 missed.'],
    [['Dry mucous membranes', 'Decreased urine output', 'Hypertension'], 1 / 3, 'partial', 'Partly right, 1 of 3 points2 right, 1 wrong, 1 missed. Each wrong pick takes 1 point off.'],
    [['Hypertension'], 0, 'wrong', 'Not quite, 0 of 3 points1 wrong, 3 missed. Each wrong pick takes 1 point off.'],
    [['Dry mucous membranes', 'Decreased urine output', 'Tachycardia'], 1, 'right', 'Correct, 3 of 3 points'],
  ])('counts a select-all pick of %o', (picks, credit, kind, text) => {
    vi.mocked(questionService.scoreSATA).mockReturnValue(credit)
    const { container } = render(<QuestionCard question={makeSATAQuestion()} onAnswer={vi.fn()} />)
    picks.forEach((pick) => fireEvent.click(screen.getByText(pick)))
    submit()

    expect(result(container).textContent).toBe(text)
    expect(result(container)).toHaveClass(kind)
    expect(result(container).querySelector('.result-icon')).toHaveClass(kind)
  })

  it('says 1 point in the singular', () => {
    const question = makeSATAQuestion()
    const one = { ...question, options: question.options.map((o, i) => ({ ...o, isCorrect: i === 0 })) }
    const { container } = render(<QuestionCard question={one} onAnswer={vi.fn()} />)
    fireEvent.click(screen.getByText(one.options[0].text))
    submit()

    expect(result(container).textContent).toBe('Correct, 1 of 1 point')
  })

  it('tells a missed select-all option from a picked one', () => {
    vi.mocked(questionService.scoreSATA).mockReturnValue(0.25)
    render(<QuestionCard question={makeSATAQuestion()} onAnswer={vi.fn()} />)
    fireEvent.click(screen.getByText('Dry mucous membranes'))
    submit()

    expect(option('Tachycardia')).toHaveTextContent('You missed')
    expect(option('Tachycardia')).toHaveClass('missed')
    expect(option('Hypertension').querySelector('.answer-mark')).toBeNull()
  })

  it('says when the student gave up, marking nothing as picked', () => {
    const ref = createRef<QuestionCardHandle>()
    const { container } = render(<QuestionCard question={makeSATAQuestion()} onAnswer={vi.fn()} voiceRef={ref} />)
    fireEvent.click(screen.getByText('Hypertension'))
    act(() => ref.current!.giveUp())

    expect(result(container).textContent).toBe('Not quite, 0 of 3 pointsYou gave up on this one.')
    expect(option('Tachycardia')).toHaveTextContent('Right answer')
    expect(screen.queryByText(/You picked|Wrong pick|You missed/)).not.toBeInTheDocument()
  })

  it.each([
    [true, 'Correct'],
    [false, 'Not quite'],
  ])('says whether a dosage is right: %s', (right, text) => {
    vi.mocked(questionService.scoreDosage).mockReturnValue(right)
    const { container } = render(<QuestionCard question={makeDosageQuestion()} onAnswer={vi.fn()} />)
    fireEvent.change(screen.getByPlaceholderText(/enter your answer/i), { target: { value: '25' } })
    submit()

    expect(result(container)).toHaveTextContent(text)
  })

  it('scrolls to the result, smoothly unless less motion is asked for', () => {
    const scroll = vi.fn()
    HTMLElement.prototype.scrollIntoView = scroll
    const answer = () => {
      const view = render(<QuestionCard question={makeMCQuestion()} onAnswer={vi.fn()} />)
      fireEvent.click(screen.getByText('60-100 bpm'))
      submit()
      view.unmount()
    }

    answer()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'smooth' })
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    answer()
    expect(scroll).toHaveBeenLastCalledWith({ block: 'nearest', behavior: 'auto' })

    vi.unstubAllGlobals()
    delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
  })
})
