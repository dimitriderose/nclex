/** The backend's built-in NGN cases must all be shown and scored by the real frontend code. */
import { describe, it, expect } from 'vitest'
import { parseNGNQuestion, scoreNGNQuestion, conditionSlot, parameterSlot, HIGHLIGHT_SLOT, TREND_SLOT } from '../../services/ngn-scoring'
import type { NGNAnswers, ParsedNGNQuestion } from '../../services/ngn-scoring'
import type { NGNCaseQuestion } from '../../types/content'
import pageSource from '../../pages/NGNCasePage.tsx?raw'

interface CaseFile {
  topic: string
  questions: NGNCaseQuestion[]
}

const cases = Object.entries(
  import.meta.glob<CaseFile>('../../../../backend/src/main/resources/ngn-cases/*.json', {
    eager: true,
    import: 'default',
  })
).map(([path, file]) => ({ name: path.split('/').pop()!, file }))

const pageTopics = [
  ...pageSource.match(/const NGN_TOPICS = \[([^\]]*)\]/)![1].matchAll(/'([^']+)'/g),
].map((match) => match[1])

function keyedAnswers(question: ParsedNGNQuestion): NGNAnswers {
  switch (question.kind) {
    case 'matrix':
      return question.correct
    case 'cloze':
      return Object.fromEntries(question.blanks.map((b) => [b.id, [b.correct]]))
    case 'highlight_text':
      return { [HIGHLIGHT_SLOT]: question.segments.filter((s) => s.correct).map((s) => s.id) }
    case 'highlight_table':
      return {
        [HIGHLIGHT_SLOT]: question.rows.flatMap((r) => r.cells).filter((c) => c.correct).map((c) => c.id),
      }
    case 'bow_tie':
      return Object.fromEntries(
        Object.entries(question.links).flatMap(([action, link]) => [
          [conditionSlot(action), [link.conditions[0]]],
          [parameterSlot(action), [link.parameters[0]]],
        ])
      )
    case 'trend':
      return { [TREND_SLOT]: [question.correct] }
  }
}

/** A clause or phrase without the punctuation the passage is split on. */
const bare = (text: string) => text.replace(/[.,;!?]$/, '').trim().replace(/\s+/g, ' ').toLowerCase()

describe('built-in NGN case files', () => {
  it('cover every topic on the page that has no case in Kotlin', () => {
    const inKotlin = ['Heart Failure', 'Diabetic Ketoacidosis']
    expect(pageTopics).toEqual(expect.arrayContaining(inKotlin))
    expect(cases.map((c) => c.file.topic).sort()).toEqual(
      pageTopics.filter((t) => !inKotlin.includes(t)).sort()
    )
  })

  describe.each(cases)('$name', ({ file }) => {
    it('does not give answers away by their position', () => {
      const optionIndexes: number[] = []
      for (const question of file.questions) {
        const parsed = parseNGNQuestion(question)!
        if (parsed.kind === 'cloze') {
          optionIndexes.push(...parsed.blanks.map((b) => b.options.indexOf(b.correct)))
        }
        if (parsed.kind === 'trend') optionIndexes.push(parsed.options.indexOf(parsed.correct))
        if (parsed.kind === 'matrix' && parsed.rows.length >= 4) {
          const answers = parsed.rows.map((row) => parsed.correct[row]?.join() ?? '')
          const runs = answers.filter((answer, i) => answer !== answers[i - 1]).length
          // Grouped rows make exactly one run per distinct answer
          expect(runs, `${question.id} rows are grouped by answer`).toBeGreaterThan(new Set(answers).size)
        }
      }
      expect(new Set(optionIndexes).size).toBeGreaterThan(1)
    })

    it.each(file.questions)('$id ($type) can be answered for full marks', (question) => {
      const parsed = parseNGNQuestion(question)
      expect(parsed).not.toBeNull()

      const { score, maxScore } = scoreNGNQuestion(parsed!, keyedAnswers(parsed!))
      expect(score).toBe(maxScore)
      expect(question.maxScore).toBe(maxScore)

      if (parsed!.kind === 'highlight_text') {
        const keyed = parsed!.segments.filter((s) => s.correct).map((s) => bare(s.text))
        const phrases = (question.data.correctHighlights as string[]).map(bare)
        expect(keyed.sort()).toEqual(phrases.sort())
      }
      if (parsed!.kind === 'cloze') {
        for (const blank of parsed!.blanks) expect(parsed!.text).toContain(`[${blank.id}]`)
      }
    })
  })
})
