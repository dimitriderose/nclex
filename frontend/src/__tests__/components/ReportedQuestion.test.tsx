import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ReportedQuestion } from '../../components/ReportedQuestion'

const items = () => [...document.querySelectorAll('li')]
  .map((li) => [...li.children].map((part) => part.textContent).join(' ').trim())

describe('ReportedQuestion', () => {
  it('shows a practice question and marks the correct option', () => {
    render(<ReportedQuestion data={{
      stem: 'Normal heart rate?',
      options: [{ id: 'A', text: '40', isCorrect: false }, { id: 'B', text: '80', isCorrect: true }],
      rationale: 'Because.',
      ncjmmStep: 'recognize_cues',
    }} />)

    expect(screen.getByText('Normal heart rate?', { exact: false })).toBeInTheDocument()
    expect(items()).toEqual(['A 40', 'B 80 ✓ Marked correct'])
    expect(screen.getByText('Because.', { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Recognize Cues', { exact: false })).toBeInTheDocument()
    expect(document.querySelector('pre')).toBeNull()
  })

  it('marks the correct option from exam correctOptionIds', () => {
    render(<ReportedQuestion data={{
      stem: 'S',
      options: [{ id: 'A', text: 'one' }, { id: 'B', text: 'two' }],
      correctAnswer: { correctOptionIds: ['A'] },
    }} />)
    expect(items()).toEqual(['A one ✓ Marked correct', 'B two'])
  })

  it('shows the dosage answer and formula', () => {
    render(<ReportedQuestion data={{ stem: 'Dose?', options: [], calculation: { formula: 'D/H', correctAnswer: 2, unit: 'mL' } }} />)
    expect(document.querySelector('.reported-question')).toHaveTextContent('Correct answer: 2 mL')
    expect(document.querySelector('.reported-question')).toHaveTextContent('Formula: D/H')
    expect(document.querySelector('pre')).toBeNull()
  })

  it('folds a case study under how it opens', () => {
    render(<ReportedQuestion caseStudy data={{ stem: 'Which first?', scenario: 'A patient.', rationale: 'Because.' }} />)

    expect(screen.getByText('Case study')).toBeInTheDocument()
    expect(screen.getByText('A patient.')).toBeVisible()
    expect(screen.getByText('Show the whole case')).toBeInTheDocument()
    expect(screen.getByText('Which first?')).not.toBeVisible()
  })

  it('shows the rest of a case-study question as JSON', () => {
    render(<ReportedQuestion data={{ stem: 'P', prompt: 'P', scenario: 'A patient.', data: { rows: ['r1'] } }} />)
    expect(screen.getByText('A patient.', { exact: false })).toBeInTheDocument()
    const pre = document.querySelector('pre')
    expect(pre).toHaveTextContent('"rows"')
    expect(pre).not.toHaveTextContent('"prompt"')
  })

  it.each([null, undefined, 'text', 5, [], {}])('does not crash on %j', (data) => {
    render(<ReportedQuestion data={data} />)
    expect(screen.getByText('Question text not provided', { exact: false })).toBeInTheDocument()
    expect(document.querySelector('pre')).toBeNull()
  })

  it('tolerates wrongly typed fields', () => {
    render(<ReportedQuestion data={{
      stem: { a: 1 },
      scenario: ['x'],
      options: [null, 'x', { id: {}, text: [], isCorrect: 'yes' }],
      correctAnswer: { correctOptionIds: 'A' },
      calculation: 'nope',
      rationale: false,
      ncjmmStep: 'unknown_step',
    }} />)
    expect(screen.getByText('Question text not provided', { exact: false })).toBeInTheDocument()
    expect(items()).toEqual([''])
    expect(screen.getByText('unknown_step', { exact: false })).toBeInTheDocument()
  })
})
