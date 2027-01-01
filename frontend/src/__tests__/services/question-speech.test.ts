import { describe, it, expect } from 'vitest'
import { parseVoiceCommand, questionToSpeech, resultToSpeech, toVoiceQuestion } from '../../services/question-speech'
import type { AnswerResult } from '../../components/QuestionCard'
import type { GeneratedQuestion } from '../../types/content'

const mc: GeneratedQuestion = {
  id: 'q1',
  type: 'mc',
  stem: 'Which drug should the nurse hold?',
  options: [
    { id: 'A', text: 'Furosemide', isCorrect: false },
    { id: 'B', text: 'Digoxin.', isCorrect: true },
    { id: 'C', text: 'Aspirin', isCorrect: false },
    { id: 'D', text: 'Heparin', isCorrect: false },
  ],
  rationale: 'The apical pulse is low',
  ncjmmStep: 'take_action',
  ncjmmValidated: true,
  topic: 'Pharmacological Therapies',
  subtopic: 'Cardiac glycosides',
  difficulty: 'medium',
  source: 'OpenStax',
  sourceKey: 'k',
  createdAt: '2026-01-01T00:00:00Z',
}
const sata: GeneratedQuestion = {
  ...mc,
  type: 'sata',
  options: mc.options.map((o) => ({ ...o, isCorrect: o.id === 'A' || o.id === 'C' })),
}
const dosage: GeneratedQuestion = {
  ...mc,
  type: 'dosage',
  stem: 'How much should the nurse give',
  options: [],
  calculation: { formula: 'D/H x V', correctAnswer: 12.5, unit: 'mL' },
}

const result = (overrides: Partial<AnswerResult> = {}): AnswerResult => ({
  questionId: 'q1', correct: false, credit: 0, selectedIds: ['A'], ncjmmStep: 'take_action',
  topic: mc.topic, questionType: 'mc', timeTaken: 3, ...overrides,
})

describe('questionToSpeech', () => {
  it('reads the stem and options only', () => {
    expect(questionToSpeech(mc)).toBe(
      'Question. Which drug should the nurse hold? Option A. Furosemide. Option B. Digoxin. Option C. Aspirin. Option D. Heparin.'
    )
  })

  it('announces select all that apply', () => {
    expect(questionToSpeech(sata)).toContain('? Select all that apply. Option A.')
  })

  it('asks for a dosage in its unit, without the formula or answer', () => {
    expect(questionToSpeech(dosage)).toBe('Question. How much should the nurse give. Give your answer in mL.')
  })

  it('copes with a saved question that lacks options or a calculation', () => {
    expect(questionToSpeech({ ...mc, options: undefined as never })).toBe('Question. Which drug should the nurse hold?')
    expect(questionToSpeech({ ...dosage, calculation: undefined })).toBe('Question. How much should the nurse give.')
  })
})

describe('resultToSpeech', () => {
  it('gives the verdict, the answer and the rationale', () => {
    expect(resultToSpeech(mc, result())).toBe('Not quite. The correct answer is B. Digoxin. The apical pulse is low.')
    expect(resultToSpeech(mc, result({ correct: true, credit: 1 }))).toMatch(/^Correct\. /)
  })

  it('says the title of the card and several answers for select all', () => {
    expect(resultToSpeech(sata, result({ credit: 0.5 }))).toBe(
      'Partly right, 1 of 2 points. The correct answers are A. Furosemide. C. Aspirin. The apical pulse is low.'
    )
    expect(resultToSpeech(sata, result({ selectedIds: ['B'] }))).toMatch(/^Not quite, 0 of 2 points\./)
    expect(resultToSpeech(sata, result({ selectedIds: [] }))).toMatch(/^Not quite, 0 of 2 points\./)
    expect(resultToSpeech(sata, result({ selectedIds: ['A', 'C'], correct: true, credit: 1 }))).toMatch(/^Correct, 2 of 2 points\./)
    expect(resultToSpeech(sata, result({ selectedIds: ['A', 'B', 'C'], credit: 0.5 }))).toMatch(/^Partly right, 1 of 2 points\./)
  })

  it('tells Voice the share of a partly right answer only', () => {
    expect(toVoiceQuestion(sata, result({ credit: 0.5 })).answered?.credit).toBe(0.5)
    expect(toVoiceQuestion(sata, result()).answered).not.toHaveProperty('credit')
    expect(toVoiceQuestion(sata, result({ correct: true, credit: 1 })).answered).not.toHaveProperty('credit')
  })

  it('says a question given up on was counted as missed', () => {
    const gaveUp = result({ selectedIds: [], gaveUp: true })
    expect(resultToSpeech(sata, gaveUp)).toMatch(/^Counted as missed\. The correct answers are A/)
    expect(toVoiceQuestion(mc, gaveUp).answered?.studentAnswer).toBe('gave up')
  })

  it('gives a dosage with its unit', () => {
    expect(resultToSpeech(dosage, result())).toContain('The correct answer is 12.5 mL.')
  })
})

describe('toVoiceQuestion', () => {
  it('carries nothing that gives the answer away before submission', () => {
    for (const q of [mc, sata, dosage]) {
      const body = JSON.stringify(toVoiceQuestion(q, null))
      expect(body).not.toMatch(/isCorrect|rationale|subtopic|correctAnswer|answered|formula|Cardiac|apical|12\.5/)
    }
    expect(toVoiceQuestion(sata, null).selectAll).toBe(true)
    expect(toVoiceQuestion(dosage, null).unit).toBe('mL')
  })

  it('sends the sub-topic only inside the answer', () => {
    expect(toVoiceQuestion(mc, null)).not.toHaveProperty('subtopic')
    expect(toVoiceQuestion(mc, result())).not.toHaveProperty('subtopic')
    expect(toVoiceQuestion(mc, result()).answered?.subtopic).toBe('Cardiac glycosides')
    const without = toVoiceQuestion({ ...mc, subtopic: undefined }, result())
    expect(JSON.stringify(without)).not.toContain('subtopic')
  })

  it('adds the answer once submitted', () => {
    expect(toVoiceQuestion(mc, result()).answered).toEqual({
      studentAnswer: 'A. Furosemide.',
      correct: false,
      correctAnswer: 'B. Digoxin.',
      rationale: 'The apical pulse is low',
      subtopic: 'Cardiac glycosides',
    })
    expect(toVoiceQuestion(dosage, result({ dosageAnswer: '10' })).answered).toMatchObject({
      studentAnswer: '10 mL', correctAnswer: '12.5 mL',
    })
  })
})

describe('parseVoiceCommand', () => {
  const select = (...ids: string[]) => ({ type: 'select', ids })

  it.each([
    ['B.', ['B']], ['option b', ['B']], ['my answer is b', ['B']], ['option be', ['B']], ['option bee', ['B']],
    ['the answer is sea', ['C']], ['I pick see', ['C']], ['option dee', ['D']], ['I pick option d', ['D']],
  ])('selects from "%s"', (said, ids) => {
    expect(parseVoiceCommand(said, mc, false)).toEqual(select(...ids))
  })

  it('selects several only for select all', () => {
    expect(parseVoiceCommand('I pick a and c', sata, false)).toEqual(select('A', 'C'))
    expect(parseVoiceCommand('option a, option c and a', sata, false)).toEqual(select('A', 'C'))
    expect(parseVoiceCommand('I pick a and c', mc, false)).toBeNull()
  })

  it.each([
    'is it b', 'be', 'see', 'answer see', 'option e', 'I pick', 'a and', 'what does b mean',
    'is a fever expected', 'submit what exactly', 'can you repeat what a beta blocker does',
  ])('leaves "%s" for Claude', (said) => {
    expect(parseVoiceCommand(said, sata, false)).toBeNull()
  })

  it('submits and repeats', () => {
    expect(parseVoiceCommand('Submit.', mc, false)).toEqual({ type: 'submit' })
    expect(parseVoiceCommand('submit my answer', mc, false)).toEqual({ type: 'submit' })
    expect(parseVoiceCommand('repeat', mc, false)).toEqual({ type: 'repeat' })
    expect(parseVoiceCommand('read it again', mc, true)).toEqual({ type: 'repeat' })
  })

  it('moves on only once answered, and then answers no more', () => {
    expect(parseVoiceCommand('next question', mc, true)).toEqual({ type: 'next' })
    expect(parseVoiceCommand('next', mc, false)).toBeNull()
    expect(parseVoiceCommand('submit', mc, true)).toBeNull()
    expect(parseVoiceCommand('option b', mc, true)).toBeNull()
  })

  it.each([
    ['12.5', '12.5'], ['12.5 mL', '12.5'], ['my answer is 12.5 milliliters.', '12.5'], ['.5', '.5'],
    ['1,000', '1000'], ['12.5 m l', '12.5'],
  ])('reads the dosage "%s"', (said, value) => {
    expect(parseVoiceCommand(said, dosage, false)).toEqual({ type: 'dosage', value })
  })

  it.each([
    ['mL', ['5 ml', '5 milliliter', '5 milliliters'], ['5 mg', '5 mL/hr', '5 liters']],
    ['mg', ['5 mg', '5 milligrams'], ['5 mcg', '5 g']],
    ['mcg', ['5 mcg', '5 micrograms'], ['5 mg']],
    ['g', ['5 g', '5 grams'], ['5 mg']],
    ['units', ['5 unit', '5 units'], ['5 mL']],
    ['tablets', ['5 tabs', '5 tablet'], ['5 capsules']],
    ['mL/hr', ['5 mL/hr', '5 ml per hour', '5 milliliters an hour', '5 mL / hour'], ['5 mL', '5 mL/min']],
    ['gtt/min', ['5 drops per minute', '5 gtt/min', '5 drops a minute'], ['5 drops', '5 mL/min']],
  ])('takes only the question\'s own unit, %s', (unit, own, other) => {
    const q = { ...dosage, calculation: { ...dosage.calculation!, unit } }
    for (const said of own) expect(parseVoiceCommand(said, q, false), said).toEqual({ type: 'dosage', value: '5' })
    for (const said of other) expect(parseVoiceCommand(said, q, false), said).toEqual({ type: 'wrongUnit', unit })
  })

  it.each([
    ['zero', '0'], ['five', '5'], ['sixteen', '16'], ['ninety', '90'], ['twenty five', '25'], ['ninety-nine', '99'],
    ['one hundred', '100'], ['one hundred twenty five', '125'], ['one hundred and five', '105'],
    ['zero point five', '0.5'], ['two point five', '2.5'], ['twelve point zero five', '12.05'],
    ['half', '0.5'], ['one half', '0.5'], ['one and a half', '1.5'], ['My answer is twenty-five.', '25'],
    ['the answer is two point five milliliters', '2.5'], ['five mL', '5'], ['half a mL', '0.5'],
  ])('reads the dosage said in words, "%s"', (said, value) => {
    expect(parseVoiceCommand(said, dosage, false)).toEqual({ type: 'dosage', value })
  })

  it.each([
    'to', 'too', 'for', 'five to', 'one more question', 'is it five', 'what is half life', 'halfway',
    'one of them', 'two hundred', 'point', 'two point',
  ])('does not take "%s" for a dosage', (said) => {
    expect(parseVoiceCommand(said, dosage, false)).toBeNull()
  })

  it('takes number words only for dosage questions', () => {
    for (const said of ['one', 'half', 'one and a half']) expect(parseVoiceCommand(said, mc, false)).toBeNull()
  })

  it('reads "(s)" units and milliequivalents', () => {
    const inUnit = (unit: string) => ({ ...dosage, calculation: { ...dosage.calculation!, unit } })
    for (const said of ['two', '2 tablets', '2 tablet', '2 tabs']) {
      expect(parseVoiceCommand(said, inUnit('tablet(s)'), false), said).toEqual({ type: 'dosage', value: '2' })
    }
    for (const said of ['20 mEq', '20 milliequivalents', 'twenty milliequivalent']) {
      expect(parseVoiceCommand(said, inUnit('mEq'), false), said).toEqual({ type: 'dosage', value: '20' })
    }
    expect(parseVoiceCommand('20 mg', inUnit('mEq'), false)).toEqual({ type: 'wrongUnit', unit: 'mEq' })
  })

  it('adds, removes and clears choices', () => {
    for (const said of ['not C', 'remove option c', 'take off C.']) {
      expect(parseVoiceCommand(said, sata, false), said).toEqual({ type: 'remove', ids: ['C'] })
    }
    expect(parseVoiceCommand('add c', sata, false)).toEqual(select('C'))
    expect(parseVoiceCommand('clear', sata, false)).toEqual({ type: 'clear' })
    expect(parseVoiceCommand('start over', sata, false)).toEqual({ type: 'clear' })
    expect(parseVoiceCommand('not sure what this means', sata, false)).toBeNull()
  })

  it('knows the ways of giving up, and which confirm', () => {
    for (const said of ['just tell me', "I don't know.", 'I don’t know', 'tell me the answer', 'give me the answer']) {
      expect(parseVoiceCommand(said, mc, false), said).toEqual({ type: 'giveUp', confirms: false })
    }
    for (const said of ['give up', 'I give up.']) {
      expect(parseVoiceCommand(said, mc, false), said).toEqual({ type: 'giveUp', confirms: true })
    }
    expect(parseVoiceCommand('I give up', mc, true)).toBeNull()
    expect(parseVoiceCommand("I don't know what a beta blocker is", mc, false)).toBeNull()
  })

  it('takes yes and no only straight after a confirmation', () => {
    for (const said of ['yes', 'Yeah.', 'yep']) {
      expect(parseVoiceCommand(said, mc, false, true)).toEqual({ type: 'yes' })
      expect(parseVoiceCommand(said, mc, false)).toBeNull()
    }
    expect(parseVoiceCommand('no', mc, false, true)).toEqual({ type: 'no' })
    expect(parseVoiceCommand('no', mc, false)).toBeNull()
    expect(parseVoiceCommand('submit', mc, false, true)).toEqual({ type: 'submit' })
  })

  it('tells reading the question or explanation from repeating', () => {
    for (const said of ['repeat', 'repeat that', 'say that again']) {
      expect(parseVoiceCommand(said, mc, false)).toEqual({ type: 'repeat' })
    }
    expect(parseVoiceCommand('read the question again', mc, true)).toEqual({ type: 'readQuestion' })
    expect(parseVoiceCommand('repeat the question', mc, false)).toEqual({ type: 'readQuestion' })
    expect(parseVoiceCommand('read the explanation', mc, true)).toEqual({ type: 'readExplanation' })
    expect(parseVoiceCommand('read the explanation', mc, false)).toBeNull()
  })

  it('waits when asked', () => {
    for (const said of ['wait', 'Hold on.', 'give me a minute']) {
      expect(parseVoiceCommand(said, mc, false)).toEqual({ type: 'wait' })
    }
  })

  it('accepts the unit of the question, and no other words', () => {
    const puffs = { ...dosage, calculation: { ...dosage.calculation!, unit: 'puffs' } }
    expect(parseVoiceCommand('2 puffs', puffs, false)).toEqual({ type: 'dosage', value: '2' })
    expect(parseVoiceCommand('5 is that right', dosage, false)).toBeNull()
    expect(parseVoiceCommand('option a', dosage, false)).toBeNull()
  })
})
