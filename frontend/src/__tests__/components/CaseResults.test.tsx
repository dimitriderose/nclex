/** The results view of every built-in case: it renders, and its marks add up to the score. */
import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CaseResults } from '../../components/CaseResults'
import type { CaseQuestionResult } from '../../components/NGNCaseStudy'
import {
  HIGHLIGHT_SLOT, TREND_SLOT, conditionSlot, parameterSlot, parseNGNQuestion, scoreNGNQuestion,
} from '../../services/ngn-scoring'
import type { NGNAnswers, ParsedNGNQuestion } from '../../services/ngn-scoring'
import type { NGNCaseQuestion, NGNCaseStudy } from '../../types/content'

vi.mock('../../components/NGNCaseStudy.css', () => ({}))

const cases = Object.entries(
  import.meta.glob<NGNCaseStudy>('../../../../backend/src/main/resources/ngn-cases/*.json', {
    eager: true,
    import: 'default',
  })
).map(([path, file]) => ({ name: path.split('/').pop()!, file }))

type Filling = 'no answer' | 'full marks' | 'a wrong answer'

/** Picks for a question: none, the key, or the key with as much wrong as its type allows. */
function answersFor(q: ParsedNGNQuestion, filling: Filling): NGNAnswers {
  if (filling === 'no answer') return {}
  const wrong = filling === 'a wrong answer'
  const other = (options: string[], right: string) => options.find((o) => o !== right)!
  const choose = (options: string[], right: string) => [wrong ? other(options, right) : right]
  switch (q.kind) {
    case 'matrix':
      return Object.fromEntries(q.rows.map((row) => {
        const right = q.correct[row] ?? []
        if (!wrong) return [row, right]
        const miss = q.columns.filter((c) => !right.includes(c))
        return [row, q.multiple ? [...right.slice(0, 1), ...miss.slice(0, 1)] : miss.slice(0, 1)]
      }))
    case 'cloze':
      return Object.fromEntries(q.blanks.map((b, i) => [b.id, i === 0 ? choose(b.options, b.correct) : [b.correct]]))
    case 'highlight_text':
    case 'highlight_table': {
      const all = q.kind === 'highlight_text' ? q.segments : q.rows.flatMap((r) => r.cells).filter((c) => c.text)
      const right = all.filter((s) => s.correct).map((s) => s.id)
      return { [HIGHLIGHT_SLOT]: wrong ? [...right.slice(1), all.find((s) => !s.correct)!.id] : right }
    }
    case 'bow_tie': {
      const picks: NGNAnswers = {}
      q.actions.forEach((action) => {
        const link = q.links[action]
        if (link) {
          picks[conditionSlot(action)] = [link.condition]
          picks[parameterSlot(action)] = choose(q.parameters, link.parameter)
        } else if (wrong) picks[conditionSlot(action)] = [q.conditions[0]]
      })
      return picks
    }
    case 'trend':
      return { [TREND_SLOT]: choose(q.options, q.correct) }
  }
}

function resultFor(question: NGNCaseQuestion, answers: NGNAnswers): CaseQuestionResult {
  const parsed = parseNGNQuestion(question)
  const score = parsed ? scoreNGNQuestion(parsed, answers) : { score: 0, maxScore: 0 }
  return { questionId: question.id, scored: parsed !== null, ...score, ncjmmStep: question.ncjmmStep, answers }
}

function show(caseStudy: NGNCaseStudy, results: CaseQuestionResult[]) {
  return render(
    <CaseResults caseStudy={caseStudy} results={results} headingRef={{ current: null }} reportData={(q) => ({ ...q })} />,
    { wrapper: MemoryRouter },
  )
}

const count = (el: Element, selector: string) => el.querySelectorAll(selector).length

/** The points the marks on screen are worth, by the rule of the question's type. */
function pointsShown(section: Element, q: ParsedNGNQuestion): number {
  // A blank is also shown in its sentence; only the list under it carries marks.
  const right = count(section, '.answer-mark-picked')
  const wrong = count(section, '.answer-pick .answer-mark-wrong')
  const open = q.kind === 'highlight_text' || q.kind === 'highlight_table' || (q.kind === 'matrix' && q.multiple)
  const unneeded = count(section, '.result-card > p.answer-mark-wrong')
  return Math.max(0, right - (open ? wrong : 0) - unneeded)
}

describe('results of the built-in cases', () => {
  it('finds the case files', () => {
    expect(cases.length).toBeGreaterThanOrEqual(10)
  })

  describe.each(cases)('$name', ({ file }) => {
    it.each<Filling>(['no answer', 'full marks', 'a wrong answer'])('shows %s, with marks matching the score', (filling) => {
      const parsed = file.questions.map((q) => parseNGNQuestion(q)!)
      const results = file.questions.map((q, i) => resultFor(q, answersFor(parsed[i], filling)))
      const { container, unmount } = show(file, results)

      const sections = [...container.querySelectorAll('.summary-question')]
      expect(sections).toHaveLength(file.questions.length)
      sections.forEach((section, i) => {
        const { score, maxScore } = results[i]
        expect(section.querySelector('h3')!.textContent).toContain(`${score} of ${maxScore} point`)
        expect(pointsShown(section, parsed[i]), file.questions[i].id).toBe(score)
        if (filling === 'full marks') expect(score).toBe(maxScore)
        else expect(score).toBeLessThan(maxScore)
      })
      expect(container.textContent).not.toMatch(/\[?BLANK\d/)
      expect(container.textContent).not.toContain('%)')
      const folded = screen.queryAllByRole('button', { name: /Show$/ })
      expect(folded).toHaveLength(filling === 'full marks' ? file.questions.length : 0)
      if (filling === 'no answer') expect(container.textContent).toContain('No answer')
      unmount()
    })
  })
})

describe('case results', () => {
  const trend: NGNCaseQuestion = {
    id: 't', type: 'trend', prompt: 'Review.', rationale: 'Because.', ncjmmStep: 'evaluate_outcomes',
    maxScore: 1, correctAnswer: null,
    data: { timepoints: [{ time: '1700', data: { HR: '90' } }], options: ['Shock', 'Recovery'], correct: 'Shock' },
  }
  const study = (questions: NGNCaseQuestion[]) => ({
    id: 'c', title: 'Case', topic: 'Cardiac', source: 'AI', scenario: '', tabs: [], questions,
    safetyValidated: true, createdAt: '',
  }) as NGNCaseStudy

  it('opens and folds a full-mark question, keeping focus on its row', () => {
    show(study([trend]), [resultFor(trend, { [TREND_SLOT]: ['Shock'] })])
    const row = screen.getByRole('button', { name: 'Question 1 · 1 of 1 point Show' })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Because.')).not.toBeVisible()
    row.focus()
    fireEvent.click(row)
    expect(row).toHaveAccessibleName('Question 1 · 1 of 1 point Hide')
    expect(row).toHaveAttribute('aria-expanded', 'true')
    expect(row).toHaveFocus()
    expect(screen.getByText('Because.')).toBeVisible()
    fireEvent.click(row)
    expect(screen.getByText('Because.')).not.toBeVisible()
  })

  it('says an unscored question could not be scored, and still takes a report', () => {
    const unknown = { ...trend, type: 'new_kind' } as unknown as NGNCaseQuestion
    const { container } = show(study([unknown]), [resultFor(unknown, {})])
    const section = within(container.querySelector('section')!)
    expect(section.getByRole('heading', { name: 'Question 1' })).toBeInTheDocument()
    expect(section.getByText("This question couldn't be scored.")).toBeInTheDocument()
    expect(section.getByRole('button', { name: 'Report question' })).toBeInTheDocument()
    expect(screen.getByText('No scored questions')).toBeInTheDocument()
  })

  it('numbers blanks whose markers are in the prompt, and leaves other brackets alone', () => {
    const cloze: NGNCaseQuestion = {
      ...trend, type: 'drop_down_cloze', prompt: 'Give [DRUG] for [WHY] [sic].', rationale: ' ',
      data: { blanks: { WHY: { options: ['pain', 'fever'], correct: 'pain' }, DRUG: { options: ['a', 'b'], correct: 'a' } } },
    }
    const { container } = show(study([cloze]), [resultFor(cloze, { DRUG: ['b'] })])
    const prompt = container.querySelector('.result-prompt')!
    expect(prompt).toHaveTextContent('Give Blank 1 b for Blank 2 ______no answer [sic].')
    expect(screen.queryByText('Why')).not.toBeInTheDocument()
  })

  it('says when a matrix row had nothing to pick', () => {
    const matrix: NGNCaseQuestion = {
      ...trend, type: 'matrix_multiple_response',
      data: { rows: ['One', 'Two'], columns: ['A', 'B'], correctSelections: { One: ['A', 'B'], Two: [] } },
    }
    show(study([matrix]), [resultFor(matrix, { One: ['A'] })])
    expect(screen.getByText('You missed')).toBeInTheDocument()
    expect(screen.getByText('Nothing to pick here')).toBeInTheDocument()
  })
})
