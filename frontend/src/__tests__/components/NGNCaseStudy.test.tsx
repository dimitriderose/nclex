import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render as rtlRender, screen, fireEvent, within, act } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { NGNCaseStudyComponent } from '../../components/NGNCaseStudy'
import { api } from '../../services/api'
import type { NCJMMStep, NGNCaseStudy, NGNQuestionType } from '../../types/content'

vi.mock('../../components/NGNCaseStudy.css', () => ({}))

function makeCaseStudy(overrides: Partial<NGNCaseStudy> = {}): NGNCaseStudy {
  return {
    id: 'cs1',
    title: 'Heart Failure Case',
    scenario: 'A 68-year-old patient presents with shortness of breath.',
    tabs: [
      { id: 'tab1', label: 'Nurses Notes', content: 'Patient is anxious and diaphoretic.', type: 'nurses_notes' },
      { id: 'tab2', label: 'Vital Signs', content: 'BP 180/100, HR 110, RR 28, SpO2 89%', type: 'vital_signs' },
      { id: 'tab3', label: 'Lab Results', content: 'BNP: 1200 pg/mL', type: 'lab_results' },
    ],
    questions: [
      {
        id: 'q1',
        type: 'matrix_multiple_choice',
        prompt: 'For each finding, select whether it is expected or unexpected.',
        data: {
          rows: ['Elevated BNP', 'Normal SpO2'],
          columns: ['Expected', 'Unexpected'],
          correctSelections: { 'Elevated BNP': 'Expected', 'Normal SpO2': 'Unexpected' },
        },
        correctAnswer: null,
        rationale: 'Elevated BNP is expected in heart failure. SpO2 of 89% is abnormal.',
        ncjmmStep: 'recognize_cues',
        maxScore: 2,
      },
    ],
    topic: 'Cardiovascular',
    source: 'Saunders',
    safetyValidated: true,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

const render = (ui: ReactElement) => rtlRender(ui, { wrapper: MemoryRouter })

/** Picks the first radio, so that Submit is enabled. */
function pickAnswer() {
  fireEvent.click(screen.getAllByRole('radio')[0])
}

describe('NGNCaseStudyComponent', () => {
  let onAnswer: ReturnType<typeof vi.fn>

  beforeEach(() => {
    onAnswer = vi.fn()
  })

  it('offers a flashcard for each rationale in the results summary', () => {
    render(<NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />)
    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(screen.getByRole('button', { name: 'Add to flashcard +' })).toBeInTheDocument()
  })

  it('offers another case on the results screen only', () => {
    const onStartAnother = vi.fn()
    render(<NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} onStartAnother={onStartAnother} />)
    expect(screen.queryByRole('button', { name: 'Start Another Case' })).not.toBeInTheDocument()

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start Another Case' }))

    expect(onStartAnother).toHaveBeenCalledOnce()
  })

  it('renders title, scenario, and tabs', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Heart Failure Case')).toBeInTheDocument()
    expect(screen.getByText('A 68-year-old patient presents with shortness of breath.')).toBeInTheDocument()
    expect(screen.getByText('Nurses Notes')).toBeInTheDocument()
    expect(screen.getByText('Vital Signs')).toBeInTheDocument()
    expect(screen.getByText('Lab Results')).toBeInTheDocument()
  })

  it('renders the topic badge and source', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Cardiovascular')).toBeInTheDocument()
    expect(screen.getByText('Source: Saunders')).toBeInTheDocument()
    expect(screen.getByText('NGN Case Study')).toBeInTheDocument()
  })

  it('does not claim a case is safe when its check passed, and shows no warning', () => {
    render(<NGNCaseStudyComponent caseStudy={makeCaseStudy({ safetyValidated: true })} onAnswer={onAnswer} />)

    expect(screen.queryByText(/\bSafe\b/)).not.toBeInTheDocument()
    expect(screen.queryByTitle('Safety validated')).not.toBeInTheDocument()
    expect(screen.queryByText(/not been safety-validated/)).not.toBeInTheDocument()
  })

  it('warns when the case did not pass the safety check', () => {
    render(<NGNCaseStudyComponent caseStudy={makeCaseStudy({ safetyValidated: false })} onAnswer={onAnswer} />)

    expect(screen.getByText(/not been safety-validated/)).toBeInTheDocument()
  })

  it('shows first tab content by default', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Patient is anxious and diaphoretic.')).toBeInTheDocument()
  })

  it('switches tab content on click', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByText('Vital Signs'))
    expect(screen.getByText('BP 180/100, HR 110, RR 28, SpO2 89%')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Lab Results'))
    expect(screen.getByText('BNP: 1200 pg/mL')).toBeInTheDocument()
  })

  it('renders question counter', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Question 1 of 1')).toBeInTheDocument()
  })

  it('renders matrix question with rows and columns', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Elevated BNP')).toBeInTheDocument()
    expect(screen.getByText('Normal SpO2')).toBeInTheDocument()
    expect(screen.getAllByText('Expected').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Unexpected').length).toBeGreaterThanOrEqual(1)
  })

  it('allows selecting matrix answers and submitting', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    const radios = screen.getAllByRole('radio')
    fireEvent.click(radios[0])
    fireEvent.click(radios[3])

    fireEvent.click(screen.getByText('Submit Answer'))

    // Single question -> goes to summary after submit
    expect(onAnswer).toHaveBeenCalled()
    expect(screen.getByText(/Results/)).toBeInTheDocument()
  })

  it('renders cloze drop-down question', () => {
    const cs = makeCaseStudy({
      questions: [
        {
          id: 'q-cloze',
          type: 'cloze_drop_down',
          prompt: 'Complete the following.',
          data: {
            text: '[blank1] with [blank2].',
            blanks: {
              blank1: { options: ['Hypertension', 'Hypotension'], correct: 'Hypertension' },
              blank2: { options: ['Tachycardia', 'Bradycardia'], correct: 'Tachycardia' },
            },
          },
          correctAnswer: null,
          rationale: 'The correct selections are Hypertension and Tachycardia.',
          ncjmmStep: 'analyze_cues',
          maxScore: 2,
        },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Complete the following.')).toBeInTheDocument()
    expect(screen.getByText('blank1:')).toBeInTheDocument()
    expect(screen.getByText('blank2:')).toBeInTheDocument()

    const selects = screen.getAllByRole('combobox')
    expect(selects).toHaveLength(2)

    // Select correct answers
    fireEvent.change(selects[0], { target: { value: 'Hypertension' } })
    fireEvent.change(selects[1], { target: { value: 'Tachycardia' } })

    fireEvent.click(screen.getByText('Submit Answer'))
    // Single question -> goes to summary
    expect(onAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ questionId: 'q-cloze', score: 2, maxScore: 2 }),
      )
  })

  function renderQuestion(type: NGNQuestionType, data: Record<string, unknown>) {
    const cs = makeCaseStudy({
      questions: [
        {
          id: 'q', type, prompt: 'Prompt', data, correctAnswer: null,
          rationale: 'Because.', ncjmmStep: 'analyze_cues', maxScore: 1,
        },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)
  }

  function submitAndExpect(score: number, maxScore: number) {
    fireEvent.click(screen.getByText('Submit Answer'))
    expect(onAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ questionId: 'q', scored: true, score, maxScore }),
      )
  }

  const highlightText = {
    text: 'Client is alert. Has 3+ edema. Denies pain.',
    correctHighlights: ['3+ edema'],
  }

  it('highlight text offers the whole passage and records toggled picks', () => {
    renderQuestion('highlight_text', highlightText)
    fireEvent.click(screen.getByRole('button', { name: 'Client is alert.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Client is alert.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Has 3+ edema.' }))
    expect(screen.getByRole('button', { name: 'Has 3+ edema.' })).toHaveAttribute('aria-pressed', 'true')
    submitAndExpect(1, 1)
  })

  it('highlight text gives nothing for a wrong clause', () => {
    renderQuestion('highlight_text', highlightText)
    fireEvent.click(screen.getByRole('button', { name: 'Denies pain.' }))
    submitAndExpect(0, 1)
  })

  it('highlight table records picked cells', () => {
    renderQuestion('highlight_table', {
      columns: ['Assessment', '0800', '1200'],
      rows: [['BP', '120/80', '88/50'], ['HR', '', '124']],
      correctHighlights: ['88/50', '124'],
    })
    fireEvent.click(screen.getByRole('button', { name: '88/50' }))
    submitAndExpect(1, 2)
  })

  it('matrix multiple response accepts several answers per row', () => {
    renderQuestion('matrix_multiple_response', {
      rows: ['Dyspnea', 'Fever'],
      columns: ['HF', 'Pneumonia'],
      correctSelections: { Dyspnea: ['HF', 'Pneumonia'], Fever: ['Pneumonia'] },
    })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Dyspnea: HF' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Dyspnea: Pneumonia' }))
    expect(screen.getByRole('checkbox', { name: 'Dyspnea: HF' })).toBeChecked()
    submitAndExpect(2, 3)
  })

  it('cloze shows the sentence the blanks belong to', () => {
    renderQuestion('drop_down_cloze', {
      text: 'The client is at risk for [BLANK1].',
      blanks: { BLANK1: { options: ['shock', 'fever'], correct: 'shock' } },
    })
    expect(screen.getByText('The client is at risk for [BLANK1].')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('BLANK1:'), { target: { value: 'fever' } })
    submitAndExpect(0, 1)
  })

  const bowTie = {
    conditions: ['Fluid overload', 'Pneumonia'],
    actions: ['Give furosemide', 'Give antibiotics'],
    parameters: ['Weight', 'Temperature'],
    correctLinks: { 'Give furosemide': ['Fluid overload', 'Weight'] },
  }

  function choose(label: string, value: string) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  }

  it('bow-tie records links and scores a right answer', () => {
    renderQuestion('bow_tie', bowTie)
    choose('Condition for Give furosemide', 'Fluid overload')
    choose('Monitor for Give furosemide', 'Weight')
    // A cleared link must not count against the student
    choose('Condition for Give antibiotics', 'Pneumonia')
    choose('Condition for Give antibiotics', '')
    submitAndExpect(2, 2)
  })

  it('bow-tie gives one point for a half-right link', () => {
    renderQuestion('bow_tie', bowTie)
    choose('Condition for Give furosemide', 'Fluid overload')
    choose('Monitor for Give furosemide', 'Temperature')
    submitAndExpect(1, 2)
  })

  it('keeps Submit disabled until something is picked, and a cleared pick is none', () => {
    renderQuestion('bow_tie', bowTie)
    const submit = screen.getByRole('button', { name: 'Submit Answer' })
    expect(submit).toBeDisabled()
    choose('Condition for Give antibiotics', 'Pneumonia')
    expect(submit).toBeEnabled()
    choose('Condition for Give antibiotics', '')
    expect(submit).toBeDisabled()
    fireEvent.click(submit)
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('does not submit the next question on the second click of a double-click', () => {
    const matrix = makeCaseStudy().questions[0]
    const cs = makeCaseStudy({ questions: [matrix, { ...matrix, id: 'q2' }] })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))

    expect(screen.getByText('Question 2 of 2')).toBeInTheDocument()
    expect(onAnswer).toHaveBeenCalledTimes(1)
  })

  const trend = {
    timepoints: [
      { time: '0800', data: { BP: '120/80' } },
      { time: '1000', data: { BP: '88/50' } },
    ],
    question: 'What is developing?',
    options: ['Shock', 'Recovery'],
    correct: 'Shock',
  }

  it.each([['Shock', 1], ['Recovery', 0]])('trend shows the readings and scores %s as %i', (option, score) => {
    renderQuestion('trend', trend)
    expect(screen.getByText('88/50')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('radio', { name: option }))
    submitAndExpect(score, 1)
  })

  it('trend falls back to a generic instruction without a question', () => {
    renderQuestion('trend', { ...trend, question: undefined })
    expect(screen.getByText('Select one answer.')).toBeInTheDocument()
  })

  it.each([
    ['an unsupported type', 'enhanced_hot_spot', {}],
    ['a missing answer key', 'bow_tie', { conditions: [], actions: [], parameters: [] }],
  ] as const)('does not award or count points for %s', (_name, type, data) => {
    renderQuestion(type, data)
    expect(screen.getByText(/won't count toward your score/)).toBeInTheDocument()
    fireEvent.click(screen.getByText('Skip Question'))
    expect(onAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ scored: false, score: 0, maxScore: 0 }),
      )
    expect(screen.getByText('No scored questions')).toBeInTheDocument()
    expect(screen.getByText('Not scored')).toBeInTheDocument()
  })

  it('works through several questions and totals only the scored ones', () => {
    const matrix = makeCaseStudy().questions[0]
    const cs = makeCaseStudy({
      questions: [
        matrix,
        { ...matrix, id: 'q2', type: 'enhanced_hot_spot', data: {} },
        { ...matrix, id: 'q3', rationale: 'Third rationale' },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByRole('radio', { name: 'Elevated BNP: Expected' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Normal SpO2: Unexpected' }))
    fireEvent.click(screen.getByText('Submit Answer'))
    fireEvent.click(screen.getByText('Skip Question'))

    // The same rows again: the first question's picks must not carry over
    screen.getAllByRole('radio').forEach((radio) => expect(radio).not.toBeChecked())
    fireEvent.click(screen.getByRole('radio', { name: 'Elevated BNP: Expected' }))
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(screen.getByText('3 / 4 (75%)')).toBeInTheDocument()
    expect(screen.getByText('Third rationale')).toBeInTheDocument()
  })

  it('reports each answer as it is submitted, before the case is finished', () => {
    const matrix = makeCaseStudy().questions[0]
    const cs = makeCaseStudy({ questions: [matrix, { ...matrix, id: 'q2' }] })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(onAnswer).toHaveBeenCalledTimes(1)
    expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ questionId: 'q1' }))

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(onAnswer).toHaveBeenCalledTimes(2)
    expect(onAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ questionId: 'q2' }))
  })

  it('question counter shows correct position', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)
    expect(screen.getByText('Question 1 of 1')).toBeInTheDocument()
  })

  it('shows safety warning when not validated', () => {
    const cs = makeCaseStudy({
      safetyValidated: false,
      questions: [
        {
          id: 'q1',
          type: 'trend',
          prompt: 'Q1',
          data: { timepoints: [{ time: '0800', data: { HR: 80 } }], options: ['A', 'B'], correct: 'A' },
          correctAnswer: null,
          rationale: 'R1',
          ncjmmStep: 'recognize_cues',
          maxScore: 2,
        },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    pickAnswer()
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(screen.getByText('This case study has not been safety-validated. Content may contain inaccuracies.')).toBeInTheDocument()
  })

  it('does not show safety warning when validated', () => {
    const cs = makeCaseStudy({
      safetyValidated: true,
      questions: [
        {
          id: 'q1',
          type: 'trend',
          prompt: 'Q1',
          data: { timepoints: [{ time: '0800', data: { HR: 80 } }], options: ['A', 'B'], correct: 'A' },
          correctAnswer: null,
          rationale: 'R1',
          ncjmmStep: 'recognize_cues',
          maxScore: 2,
        },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    pickAnswer()
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(screen.queryByText(/safety-validated/)).not.toBeInTheDocument()
  })

  it('shows the safety warning while answering when safetyValidated is false', () => {
    const cs = makeCaseStudy({ safetyValidated: false })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('Submit Answer')).toBeInTheDocument()
    expect(screen.getByText(/has not been safety-validated/)).toBeInTheDocument()
  })

  it('does not show the safety warning while answering when safetyValidated is true', () => {
    const cs = makeCaseStudy({ safetyValidated: true })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.queryByText(/has not been safety-validated/)).not.toBeInTheDocument()
  })

  it('shows ncjmm step badge with underscores replaced by spaces', () => {
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    expect(screen.getByText('recognize cues')).toBeInTheDocument()
  })

  it('correctly scores matrix answers', () => {
    const cs = makeCaseStudy({
      questions: [
        {
          id: 'q-matrix',
          type: 'matrix_multiple_choice',
          prompt: 'Match findings.',
          data: {
            rows: ['Row1', 'Row2'],
            columns: ['ColA', 'ColB'],
            correctSelections: { Row1: 'ColA', Row2: 'ColB' },
          },
          correctAnswer: null,
          rationale: 'Correct.',
          ncjmmStep: 'analyze_cues',
          maxScore: 2,
        },
      ],
    })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    const radios = screen.getAllByRole('radio')
    // Row1: ColA (index 0), Row2: ColB (index 3)
    fireEvent.click(radios[0])
    fireEvent.click(radios[3])
    fireEvent.click(screen.getByText('Submit Answer'))

    expect(onAnswer).toHaveBeenCalledWith(
      expect.objectContaining({ score: 2, maxScore: 2 }),
      )
  })

  it('reports the current question with its case context, and each summary row', () => {
    const submit = vi.spyOn(api, 'submitReport').mockResolvedValue({})
    const cs = makeCaseStudy()
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByRole('button', { name: 'Report question' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Wrong rationale' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }))
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      questionTopic: cs.topic,
      questionData: {
        ...cs.questions[0],
        stem: cs.questions[0].prompt,
        scenario: cs.scenario,
        caseTitle: cs.title,
        tabs: cs.tabs,
      },
    }))
    submit.mockRestore()

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(screen.getAllByRole('button', { name: 'Report question' })).toHaveLength(cs.questions.length)
  })

  it.each([
    ['data.question', { question: 'From question', text: 'From text' }, 'From question'],
    ['data.text', { question: '  ', text: 'From text' }, 'From text'],
    ['the case title', {}, null],
  ])('uses %s as the reported stem when the prompt is blank', async (_name, data, expected) => {
    const submit = vi.spyOn(api, 'submitReport').mockResolvedValue({})
    const base = makeCaseStudy()
    const cs = makeCaseStudy({ questions: [{ ...base.questions[0], prompt: ' ', data }] })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByRole('button', { name: 'Report question' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Wrong rationale' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }))

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      questionData: expect.objectContaining({ stem: expected ?? cs.title }),
    }))
    await screen.findByRole('status')
    submit.mockRestore()
  })

  it('resets the report state for the next question', async () => {
    const submit = vi.spyOn(api, 'submitReport').mockResolvedValue({})
    const base = makeCaseStudy()
    const cs = makeCaseStudy({ questions: [base.questions[0], { ...base.questions[0], id: 'q2' }] })
    render(<NGNCaseStudyComponent caseStudy={cs} onAnswer={onAnswer} />)

    fireEvent.click(screen.getByRole('button', { name: 'Report question' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Wrong rationale' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit Report' }))
    expect(await screen.findByRole('status')).toBeInTheDocument()

    pickAnswer()
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Report question' })).toBeInTheDocument()
    submit.mockRestore()
  })

  describe('chart and question views', () => {
    const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed')
    const view = () => document.querySelector('.ngn-case-study')?.getAttribute('data-view')

    beforeEach(() => {
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    })
    afterEach(() => vi.restoreAllMocks())

    it('starts on the patient chart and switches both ways, keeping answers and the chart tab', () => {
      render(<NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />)
      expect(view()).toBe('chart')
      expect(pressed('Patient chart')).toBe('true')
      expect(pressed('Question')).toBe('false')

      fireEvent.click(screen.getByRole('button', { name: 'Vital Signs' }))
      fireEvent.click(screen.getByRole('button', { name: 'Question' }))
      expect(view()).toBe('question')
      expect(pressed('Question')).toBe('true')
      pickAnswer()

      fireEvent.click(screen.getByRole('button', { name: 'Patient chart' }))
      expect(view()).toBe('chart')
      expect(pressed('Vital Signs')).toBe('true')
      expect(screen.getAllByRole('radio')[0]).toBeChecked()
    })

    it('returns to where each view was scrolled to', () => {
      render(<NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />)
      const scrollY = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(240)
      fireEvent.click(screen.getByRole('button', { name: 'Question' }))
      expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0)
      scrollY.mockReturnValue(500)
      fireEvent.click(screen.getByRole('button', { name: 'Patient chart' }))
      expect(window.scrollTo).toHaveBeenLastCalledWith(0, 240)
    })

    it('goes to the question from the end of the chart and moves focus there', () => {
      render(<NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />)
      fireEvent.click(screen.getByRole('button', { name: 'Go to question' }))
      expect(view()).toBe('question')
      expect(screen.getByText('Question 1 of 1')).toHaveFocus()
    })

    it('opens later questions on the question, then focuses the results', () => {
      const matrix = makeCaseStudy().questions[0]
      render(<NGNCaseStudyComponent caseStudy={makeCaseStudy({ questions: [matrix, { ...matrix, id: 'q2' }] })} onAnswer={onAnswer} />)
      pickAnswer()
      fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
      expect(view()).toBe('question')
      expect(screen.getByText('Question 2 of 2')).toHaveFocus()
      pickAnswer()
      fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
      expect(screen.getByRole('heading', { name: /Results/ })).toHaveFocus()
    })

    it('marks the page while questions are being answered, and not on the results', () => {
      const { unmount } = rtlRender(
        <NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />,
        { wrapper: MemoryRouter },
      )
      const root = document.documentElement
      expect(root).toHaveClass('case-in-progress')
      pickAnswer()
      fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
      expect(root).not.toHaveClass('case-in-progress')
      unmount()
    })

    it('unmarks the page when a case is left halfway', () => {
      const { unmount } = rtlRender(
        <NGNCaseStudyComponent caseStudy={makeCaseStudy()} onAnswer={onAnswer} />,
        { wrapper: MemoryRouter },
      )
      unmount()
      expect(document.documentElement).not.toHaveClass('case-in-progress')
    })
  })

  it('bow-tie shows each action as a heading with labelled choices, and repeats a pick in full', () => {
    renderQuestion('bow_tie', bowTie)
    const card = screen.getByRole('group', { name: 'Give furosemide' })
    expect(within(card).getByRole('heading', { name: 'Give furosemide' })).toBeInTheDocument()
    expect(within(card).getByText('Condition', { selector: '.bowtie-label' })).toBeInTheDocument()
    expect(within(card).getByText('Monitor', { selector: '.bowtie-label' })).toBeInTheDocument()
    choose('Condition for Give furosemide', 'Fluid overload')
    expect(within(card).getByText('Fluid overload', { selector: '.bowtie-picked' })).toBeInTheDocument()
  })

  describe('a table too wide for the screen', () => {
    afterEach(() => vi.unstubAllGlobals())

    function stubWidths(scrollWidth: number) {
      vi.stubGlobal('ResizeObserver', class {
        callback: () => void
        constructor(callback: () => void) { this.callback = callback }
        observe(box: Element) {
          Object.defineProperty(box, 'scrollWidth', { value: scrollWidth, configurable: true })
          Object.defineProperty(box, 'clientWidth', { value: 300, configurable: true })
          act(() => this.callback())
        }
        disconnect() {}
      })
    }

    it('says it can be swiped and can be reached by keyboard', () => {
      stubWidths(500)
      renderQuestion('trend', trend)
      expect(screen.getByText('Swipe the table to see more')).toBeInTheDocument()
      expect(screen.getByRole('region', { name: 'Findings over time' })).toHaveAttribute('tabindex', '0')
    })

    it('says nothing when the table fits', () => {
      stubWidths(300)
      renderQuestion('trend', trend)
      expect(screen.queryByText('Swipe the table to see more')).not.toBeInTheDocument()
    })
  })
})

it('offers the textbook section on the case topic once the case is finished', async () => {
  const find = vi.spyOn(api, 'findTextbookChapters').mockResolvedValue([
    { bookKey: 'pharmacology', bookTitle: 'Nursing Pharmacology', title: '6.3 Common Cardiac Disorders', href: 'c.xhtml' },
  ])
  render(<NGNCaseStudyComponent caseStudy={makeCaseStudy({ topic: 'Heart Failure' })} onAnswer={vi.fn()} />)
  expect(find).not.toHaveBeenCalled()
  pickAnswer()
  fireEvent.click(screen.getByText('Submit Answer'))

  expect(await screen.findByRole('button', { name: /Read: 6\.3 Common Cardiac Disorders/ })).toBeInTheDocument()
  expect(find).toHaveBeenCalledWith(expect.objectContaining({ subtopic: 'Heart Failure' }))
  find.mockRestore()
})

describe('weakest step in the case results', () => {
  const trend = (id: string, ncjmmStep: NCJMMStep, type: NGNQuestionType = 'trend') => ({
    id, type, ncjmmStep, prompt: `Prompt ${id}`, rationale: 'Because.', maxScore: 1, correctAnswer: null,
    data: { options: ['Yes', 'No'], correct: 'Yes', timepoints: [{ time: '0800', data: { HR: '90' } }] },
  })

  /** Answers each question in turn, right or wrong. */
  function complete(questions: ReturnType<typeof trend>[], right: boolean[]) {
    render(<NGNCaseStudyComponent caseStudy={makeCaseStudy({ questions })} onAnswer={vi.fn()} />)
    for (const correct of right) {
      fireEvent.click(screen.getByRole('radio', { name: correct ? 'Yes' : 'No' }))
      fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }))
    }
  }

  const rows = () => [...document.querySelectorAll('.summary-question')]

  it('names it, links to practice and marks its rows', () => {
    complete([trend('1', 'recognize_cues'), trend('2', 'prioritize_hypotheses')], [true, false])

    expect(screen.getByText('Weakest step: Prioritize Hypotheses (0 of 1 point)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Practice this step' })).toHaveAttribute(
      'href', '/?step=prioritize_hypotheses'
    )
    expect(rows()[0]).not.toHaveTextContent('Weakest step')
    expect(rows()[1]).toHaveTextContent('Weakest step')
    expect(rows()[1]).toHaveClass('weakest')
    expect(rows()[1]).toHaveTextContent('Trend')
  })

  it('names every tied step', () => {
    complete(
      [trend('1', 'take_action'), trend('2', 'analyze_cues'), trend('3', 'recognize_cues')],
      [false, false, true]
    )

    expect(screen.getByText('Weakest steps')).toBeInTheDocument()
    expect(screen.getByText('Analyze Cues (0 of 1 point)')).toBeInTheDocument()
    expect(screen.getByText('Take Action (0 of 1 point)')).toBeInTheDocument()
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '/?step=analyze_cues', '/?step=take_action',
    ])
  })

  it('gives no link for a step the app does not know', () => {
    complete([trend('1', 'recognize_cues'), trend('2', 'other_step' as NCJMMStep)], [true, false])

    expect(screen.getByText('Weakest step: other step (0 of 1 point)')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows nothing when no points were lost', () => {
    complete([trend('1', 'recognize_cues'), trend('2', 'take_action')], [true, true])

    expect(screen.queryByText(/Weakest/)).not.toBeInTheDocument()
  })

  it('names the type of an unknown question plainly', () => {
    render(
      <NGNCaseStudyComponent
        caseStudy={makeCaseStudy({ questions: [trend('1', 'recognize_cues', 'new_kind' as NGNQuestionType)] })}
        onAnswer={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Skip Question' }))

    expect(screen.getByText('new kind')).toBeInTheDocument()
  })
})
