import { describe, it, expect } from 'vitest'
import {
  HIGHLIGHT_SLOT,
  TREND_SLOT,
  conditionSlot,
  parameterSlot,
  parseNGNQuestion,
  scoreNGNQuestion,
  weakestSteps,
} from '../../services/ngn-scoring'
import type { NGNAnswers } from '../../services/ngn-scoring'
import type { NGNCaseQuestion, NGNQuestionType } from '../../types/content'

function parse(type: NGNQuestionType, data: unknown, prompt = '') {
  return parseNGNQuestion({ type, data, prompt, maxScore: 99 } as NGNCaseQuestion)
}

function score(type: NGNQuestionType, data: unknown, answers: NGNAnswers) {
  const parsed = parse(type, data)
  if (!parsed) throw new Error('question was rejected')
  return scoreNGNQuestion(parsed, answers)
}

/** Answers for a highlight question, given the text of the picked segments. */
function highlight(type: 'highlight_text' | 'highlight_table', data: unknown, texts: string[]) {
  const parsed = parse(type, data)
  if (parsed?.kind !== 'highlight_text' && parsed?.kind !== 'highlight_table') {
    throw new Error('question was rejected')
  }
  const segments =
    parsed.kind === 'highlight_text' ? parsed.segments : parsed.rows.flatMap((r) => r.cells)
  const ids = texts.map((text) => {
    const segment = segments.find((s) => s.text === text)
    if (!segment) throw new Error(`no segment "${text}"`)
    return segment.id
  })
  return scoreNGNQuestion(parsed, { [HIGHLIGHT_SLOT]: ids })
}

const matrixMC = {
  rows: ['pH 7.18', 'Fruity breath'],
  columns: ['Expected', 'Urgent'],
  correctSelections: { 'pH 7.18': 'Urgent', 'Fruity breath': 'Expected' },
}

describe('matrix_multiple_choice', () => {
  it.each([
    ['right', { 'pH 7.18': ['Urgent'], 'Fruity breath': ['Expected'] }, 2],
    ['partial', { 'pH 7.18': ['Urgent'], 'Fruity breath': ['Urgent'] }, 1],
    ['wrong', { 'pH 7.18': ['Expected'], 'Fruity breath': ['Urgent'] }, 0],
    ['blank', {}, 0],
  ])('%s', (_name, answers, expected) => {
    expect(score('matrix_multiple_choice', matrixMC, answers as NGNAnswers)).toEqual({ score: expected, maxScore: 2 })
  })

  it.each([
    ['a row has no answer', { ...matrixMC, correctSelections: { 'pH 7.18': 'Urgent' } }],
    ['a row has two answers', { ...matrixMC, correctSelections: { ...matrixMC.correctSelections, 'pH 7.18': ['Urgent', 'Expected'] } }],
    ['the key names an unknown row', { ...matrixMC, correctSelections: { ...matrixMC.correctSelections, Other: 'Urgent' } }],
    ['the key names an unknown column', { ...matrixMC, correctSelections: { ...matrixMC.correctSelections, 'pH 7.18': 'Critical' } }],
    ['there is no data', {}],
    ['data is null', null],
  ])('is rejected when %s', (_name, data) => {
    expect(parse('matrix_multiple_choice', data)).toBeNull()
  })

  it('matches the key to the choices ignoring case and spacing', () => {
    const data = { ...matrixMC, correctSelections: { 'PH  7.18': 'urgent ', 'fruity breath': 'EXPECTED' } }
    expect(score('matrix_multiple_choice', data, { 'pH 7.18': ['Urgent'] })).toEqual({ score: 1, maxScore: 2 })
  })
})

describe('matrix_multiple_response', () => {
  const data = {
    rows: ['Dyspnea', 'Fever', 'Rash'],
    columns: ['Heart failure', 'Pneumonia'],
    correctSelections: { Dyspnea: ['Heart failure', 'Pneumonia'], Fever: ['Pneumonia'], Rash: [] },
  }

  it.each([
    ['right', { Dyspnea: ['Pneumonia', 'Heart failure'], Fever: ['Pneumonia'] }, 3],
    ['partial', { Dyspnea: ['Heart failure'], Fever: ['Pneumonia'] }, 2],
    ['partial with a wrong pick deducted', { Dyspnea: ['Heart failure', 'Pneumonia'], Fever: ['Heart failure'] }, 1],
    ['wrong, never below zero', { Fever: ['Heart failure'], Rash: ['Pneumonia'] }, 0],
    ['everything picked', { Dyspnea: data.columns, Fever: data.columns, Rash: data.columns }, 0],
  ])('%s', (_name, answers, expected) => {
    expect(score('matrix_multiple_response', data, answers as NGNAnswers)).toEqual({ score: expected, maxScore: 3 })
  })

  it.each([
    ['no row has an answer', { Dyspnea: [], Fever: [], Rash: [] }],
    ['the key is empty', {}],
    ['a row is missing from the key', { Dyspnea: ['Heart failure'], Fever: ['Pneumonia'] }],
  ])('is rejected when %s', (_name, correctSelections) => {
    expect(parse('matrix_multiple_response', { ...data, correctSelections })).toBeNull()
  })
})

describe.each(['cloze_drop_down', 'drop_down_cloze'] as const)('%s', (type) => {
  const data = {
    text: 'Risk of [BLANK1] due to [BLANK2].',
    blanks: {
      BLANK1: { options: ['shock', 'stroke'], correct: 'shock' },
      BLANK2: { options: ['bleeding', 'fever'], correct: 'bleeding' },
    },
  }

  it.each([
    ['right', { BLANK1: ['shock'], BLANK2: ['bleeding'] }, 2],
    ['partial', { BLANK1: ['shock'], BLANK2: ['fever'] }, 1],
    ['wrong', { BLANK1: ['stroke'], BLANK2: ['fever'] }, 0],
  ])('%s', (_name, answers, expected) => {
    expect(score(type, data, answers as NGNAnswers)).toEqual({ score: expected, maxScore: 2 })
  })

  it.each([
    ['the correct answer is not offered', { blanks: { B: { options: ['a', 'b'], correct: 'c' } } }],
    ['only one option is offered', { blanks: { B: { options: ['a'], correct: 'a' } } }],
    ['there are no blanks', { text: 'No blanks' }],
    ['a blank has no marker', { ...data, text: 'Risk of [BLANK1] due to BLANK2.' }],
    ['there is no sentence', { blanks: data.blanks }],
  ])('is rejected when %s', (_name, bad) => {
    expect(parse(type, bad)).toBeNull()
  })

  it('finds markers in the passage or the prompt, ignoring case', () => {
    expect(parse(type, { ...data, text: '[blank1] then [Blank2]' })).not.toBeNull()
    expect(parse(type, { blanks: data.blanks }, data.text)).not.toBeNull()
    expect(parse(type, { ...data, text: 'Risk of [BLANK1].' }, 'Cause: [BLANK2]')).not.toBeNull()
  })
})

describe('highlight_text', () => {
  const data = {
    text: 'Client is alert. Reports crushing chest pain, denies nausea.\nBP 88/50, HR 120. Temp 98.4 F.',
    correctHighlights: ['crushing chest pain', 'BP 88/50, HR 120'],
  }

  it('splits the passage into clauses without isolating the correct phrases', () => {
    const parsed = parse('highlight_text', data)
    expect(parsed?.kind === 'highlight_text' && parsed.segments.map((s) => [s.text, s.correct])).toEqual([
      ['Client is alert.', false],
      ['Reports crushing chest pain,', true],
      ['denies nausea.', false],
      ['BP 88/50, HR 120.', true],
      ['Temp 98.4 F.', false],
    ])
  })

  it.each([
    ['right', ['Reports crushing chest pain,', 'BP 88/50, HR 120.'], 2],
    ['partial', ['BP 88/50, HR 120.'], 1],
    ['partial with a wrong pick deducted', ['Reports crushing chest pain,', 'BP 88/50, HR 120.', 'denies nausea.'], 1],
    ['wrong, never below zero', ['Client is alert.', 'denies nausea.'], 0],
    ['blank', [], 0],
  ])('%s', (_name, picks, expected) => {
    expect(highlight('highlight_text', data, picks)).toEqual({ score: expected, maxScore: 2 })
  })

  it.each([
    ['a space', 'crushing chest pain'],
    ['a line break', 'crushing\nchest pain'],
  ])('finds a phrase that spans a line break when the key has %s, and keeps it whole', (_name, phrase) => {
    const parsed = parse('highlight_text', {
      text: 'Client is alert. Reports crushing\nchest pain. Denies nausea.',
      correctHighlights: [phrase],
    })
    expect(parsed?.kind === 'highlight_text' && parsed.segments.map((s) => [s.text, s.correct])).toEqual([
      ['Client is alert.', false],
      ['Reports crushing\nchest pain.', true],
      ['Denies nausea.', false],
    ])
  })

  it.each([
    ['there is no passage', { correctHighlights: ['Edema'] }],
    ['there is no key', { text: 'Some text. More text.' }],
    ['a phrase is not in the passage', { ...data, correctHighlights: ['edema'] }],
    ['a phrase appears twice', { text: 'No pain. Has pain. Alert.', correctHighlights: ['pain'] }],
    ['every clause is correct', { text: 'Edema, crackles.', correctHighlights: ['Edema', 'crackles'] }],
  ])('is rejected when %s', (_name, bad) => {
    expect(parse('highlight_text', bad)).toBeNull()
  })
})

describe('highlight_table', () => {
  const data = {
    columns: ['Assessment', '0800', '1200'],
    rows: [['BP', '120/80', '88/50'], ['HR', '78', '124']],
    correctHighlights: ['88/50', '124'],
  }

  it.each([
    ['right', ['88/50', '124'], 2],
    ['partial', ['88/50'], 1],
    ['wrong', ['120/80', '78'], 0],
    ['everything picked', ['120/80', '88/50', '78', '124'], 0],
  ])('%s', (_name, picks, expected) => {
    expect(highlight('highlight_table', data, picks)).toEqual({ score: expected, maxScore: 2 })
  })

  it.each([
    ['there are no rows', { correctHighlights: ['124'] }],
    ['a keyed cell is missing', { ...data, correctHighlights: ['999'] }],
    ['a keyed cell appears twice', { ...data, rows: [['HR', '124', '124']], correctHighlights: ['124'] }],
    ['every cell is correct', { columns: ['', 'Value'], rows: [['HR', '124']], correctHighlights: ['124'] }],
    ['every cell with text is correct', { columns: ['', 'A', 'B'], rows: [['HR', '', '124']], correctHighlights: ['124'] }],
    ['the header over the row labels is missing', { ...data, columns: ['0800', '1200'] }],
    ['the last header is missing', { ...data, columns: ['', '0800'] }],
    ['two headers are missing', { ...data, columns: ['1200'] }],
    ['there are no headers', { ...data, columns: undefined }],
    ['there is a header too many', { ...data, columns: [...data.columns, '1600'] }],
    ['a row is short', { ...data, rows: [...data.rows, ['RR', '18']] }],
    ['a row is long', { ...data, rows: [...data.rows, ['RR', '18', '28', '30']] }],
  ])('is rejected when %s', (_name, bad) => {
    expect(parse('highlight_table', bad)).toBeNull()
  })
})

describe('bow_tie', () => {
  const data = {
    conditions: ['Fluid overload', 'Pneumonia'],
    actions: ['Give furosemide', 'Apply oxygen', 'Give antibiotics'],
    parameters: ['Weight', 'SpO2'],
    correctLinks: {
      'Give furosemide': ['Fluid overload', 'Weight'],
      'Apply oxygen': ['Fluid overload', 'SpO2'],
    },
  }
  const link = (action: string, condition: string, parameter: string): NGNAnswers => ({
    [conditionSlot(action)]: [condition],
    [parameterSlot(action)]: [parameter],
  })
  const allRight = {
    ...link('Give furosemide', 'Fluid overload', 'Weight'),
    ...link('Apply oxygen', 'Fluid overload', 'SpO2'),
  }

  it.each([
    ['right', allRight, 4],
    ['partial', link('Give furosemide', 'Fluid overload', 'SpO2'), 1],
    ['an action that is not indicated loses a point', { ...allRight, ...link('Give antibiotics', 'Pneumonia', 'SpO2') }, 3],
    ['wrong, never below zero', { ...link('Give furosemide', 'Pneumonia', 'SpO2'), ...link('Give antibiotics', 'Pneumonia', 'SpO2') }, 0],
    ['blank', {}, 0],
  ])('%s', (_name, answers, expected) => {
    expect(score('bow_tie', data, answers as NGNAnswers)).toEqual({ score: expected, maxScore: 4 })
  })

  it.each([
    ['there is no key', { ...data, correctLinks: undefined }],
    ['the key names an unknown action', { ...data, correctLinks: { Other: ['Pneumonia', 'SpO2'] } }],
    ['a link has no parameter', { ...data, correctLinks: { 'Apply oxygen': ['Pneumonia'] } }],
    ['a link names an unknown choice', { ...data, correctLinks: { 'Apply oxygen': ['Pneumonia', 'Other'] } }],
    ['a link has a third entry', { ...data, correctLinks: { 'Apply oxygen': ['Pneumonia', 'SpO2', 'Weight'] } }],
    ['a link repeats an entry', { ...data, correctLinks: { 'Apply oxygen': ['Pneumonia', 'SpO2', 'SpO2'] } }],
    ['a link has two conditions', { ...data, correctLinks: { 'Apply oxygen': ['Pneumonia', 'Fluid overload'] } }],
    ['a link is not a list', { ...data, correctLinks: { 'Apply oxygen': 'Pneumonia' } }],
    ['one text is both halves', {
      ...data,
      conditions: ['Fever', 'Pneumonia'],
      parameters: ['Fever', 'SpO2'],
      correctLinks: { 'Apply oxygen': ['Fever', 'fever'] },
    }],
  ])('is rejected when %s', (_name, bad) => {
    expect(parse('bow_tie', bad)).toBeNull()
  })

  it.each([
    ['in order', ['Fever', 'SpO2'], { condition: 'Fever', parameter: 'SpO2' }],
    ['reversed', ['SpO2', 'Pneumonia'], { condition: 'Pneumonia', parameter: 'SpO2' }],
    ['reversed, with text in both lists', ['Fever', 'Pneumonia'], { condition: 'Pneumonia', parameter: 'Fever' }],
  ])('keys each entry on one side when the link is %s', (_name, entries, link) => {
    const parsed = parse('bow_tie', {
      ...data,
      conditions: ['Fever', 'Pneumonia'],
      parameters: ['Fever', 'SpO2'],
      correctLinks: { 'Apply oxygen': entries },
    })
    expect(parsed?.kind === 'bow_tie' && parsed.links).toEqual({ 'Apply oxygen': link })
  })
})

describe('trend', () => {
  const data = {
    timepoints: [
      { time: '0800', data: { BP: '120/80', HR: 80 } },
      { time: '1000', data: { BP: '90/50', RR: 28 } },
    ],
    question: 'What is developing?',
    options: ['Shock', 'Recovery'],
    correct: 'Shock',
  }

  // One answer worth one point, so there is no partial result
  it.each([
    ['right', { [TREND_SLOT]: ['Shock'] }, 1],
    ['wrong', { [TREND_SLOT]: ['Recovery'] }, 0],
    ['blank', {}, 0],
  ])('%s', (_name, answers, expected) => {
    expect(score('trend', data, answers as NGNAnswers)).toEqual({ score: expected, maxScore: 1 })
  })

  it('lines up readings by time and leaves missing ones empty', () => {
    expect(parse('trend', data)).toMatchObject({
      times: ['0800', '1000'],
      measures: [
        { name: 'BP', values: ['120/80', '90/50'] },
        { name: 'HR', values: ['80', ''] },
        { name: 'RR', values: ['', '28'] },
      ],
    })
  })

  it.each([
    ['the correct answer is not offered', { ...data, correct: 'Sepsis' }],
    ['there are no readings', { ...data, timepoints: undefined }],
    ['no timepoint has a measure', { ...data, timepoints: [{ time: '0800' }, { time: '1000', data: {} }] }],
    ['every value is blank', { ...data, timepoints: [{ time: '0800', data: { BP: ' ', HR: null } }] }],
  ])('is rejected when %s', (_name, bad) => {
    expect(parse('trend', bad)).toBeNull()
  })
})

describe('types without a renderer', () => {
  it.each([
    'multiple_response_grouping', 'enhanced_hot_spot', 'drag_and_drop_cloze',
    'drag_and_drop_rationale', 'drop_down_rationale', 'drop_down_table',
  ] as const)('%s is rejected', (type) => {
    expect(parse(type, matrixMC)).toBeNull()
  })
})

describe('weakestSteps', () => {
  const result = (ncjmmStep: string, score: number, maxScore: number, scored = true) => ({
    ncjmmStep, score, maxScore, scored,
  });

  it('adds up each step and picks the lowest share', () => {
    expect(
      weakestSteps([
        result('recognize_cues', 3, 4),
        result('take_action', 1, 1),
        result('take_action', 0, 3),
      ]),
    ).toEqual([{ step: 'take_action', score: 1, maxScore: 4 }]);
  });

  it('counts differently written names as one step', () => {
    expect(
      weakestSteps([
        result('Recognize Cues', 0, 1),
        result('recognize_cues', 4, 4),
        result('take_action', 1, 2),
      ]),
    ).toEqual([{ step: 'take_action', score: 1, maxScore: 2 }]);
  });

  it('returns tied steps in clinical judgment order', () => {
    const steps = weakestSteps([
      result('take_action', 1, 2),
      result('analyze_cues', 2, 4),
      result('recognize_cues', 2, 2),
    ]);
    expect(steps.map((s) => s.step)).toEqual(['analyze_cues', 'take_action']);
  });

  it('treats equal fractional shares as tied', () => {
    const steps = weakestSteps([
      result('recognize_cues', 0.1, 1),
      result('recognize_cues', 0.2, 2),
      result('analyze_cues', 0.3, 3),
      result('take_action', 1, 1),
    ]);
    expect(steps.map((s) => s.step)).toEqual(['recognize_cues', 'analyze_cues']);
  });

  it.each([
    ['no results', []],
    ['one step', [result('recognize_cues', 0, 2), result('recognize_cues', 1, 2)]],
    ['one scored step', [result('recognize_cues', 0, 2), result('take_action', 0, 2, false)]],
    ['a step with no points to win', [result('recognize_cues', 0, 2), result('take_action', 0, 0)]],
    ['level steps', [result('recognize_cues', 1, 2), result('take_action', 2, 4)]],
    ['nothing lost', [result('recognize_cues', 2, 2), result('take_action', 1, 1)]],
  ])('is empty for %s', (_name, results) => {
    expect(weakestSteps(results)).toEqual([]);
  });
});
