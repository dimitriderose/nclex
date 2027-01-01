/** What Voice reads aloud about a question, and the commands it understands. */
import type { AnswerResult } from '../components/QuestionCard'
import type { GeneratedQuestion } from '../types/content'
import { selectAllTally, selectAllTitle } from './select-all'

export interface VoiceQuestion {
  topic: string
  stem: string
  options: { id: string; text: string }[]
  unit?: string
  selectAll: boolean
  answered?: {
    studentAnswer: string
    correct: boolean
    /** Sent for a partly right answer only. */
    credit?: number
    correctAnswer: string
    rationale: string
    subtopic?: string
  }
}

export type VoiceCommand =
  | { type: 'select'; ids: string[] }
  | { type: 'remove'; ids: string[] }
  | { type: 'clear' }
  | { type: 'dosage'; value: string }
  | { type: 'wrongUnit'; unit: string }
  | { type: 'submit' }
  | { type: 'yes' }
  | { type: 'no' }
  /** `confirms`: the words that may follow the offer and count the question as missed. */
  | { type: 'giveUp'; confirms: boolean }
  | { type: 'wait' }
  | { type: 'next' }
  | { type: 'repeat' }
  | { type: 'readQuestion' }
  | { type: 'readExplanation' }

const sentence = (text: string) => {
  const trimmed = text.trim()
  return !trimmed || /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

// Questions saved with old flags may lack fields.
const optionsOf = (q: GeneratedQuestion) => q.options ?? []

const unitOf = (q: GeneratedQuestion) => (q.type === 'dosage' ? q.calculation?.unit : undefined)

const correctAnswerText = (q: GeneratedQuestion) =>
  q.type === 'dosage'
    ? `${q.calculation?.correctAnswer ?? ''} ${q.calculation?.unit ?? ''}`.trim()
    : optionsOf(q).filter((o) => o.isCorrect).map((o) => `${o.id}. ${sentence(o.text)}`).join(' ')

export function questionToSpeech(q: GeneratedQuestion): string {
  const parts = ['Question.', sentence(q.stem)]
  if (q.type === 'sata') parts.push('Select all that apply.')
  if (q.type === 'dosage') {
    const unit = unitOf(q)
    if (unit) parts.push(`Give your answer in ${sentence(unit)}`)
  } else {
    parts.push(...optionsOf(q).map((o) => `Option ${o.id}. ${sentence(o.text)}`))
  }
  return parts.join(' ')
}

export function spokenVerdict(q: GeneratedQuestion, result: AnswerResult): string {
  if (result.gaveUp) return 'Counted as missed.'
  if (q.type !== 'sata') return result.correct ? 'Correct.' : 'Not quite.'
  const { points, of } = selectAllTally(optionsOf(q).filter((o) => o.isCorrect).map((o) => o.id), result.selectedIds)
  return `${selectAllTitle(points, of)}.`
}

export function resultToSpeech(q: GeneratedQuestion, result: AnswerResult): string {
  const several = q.type !== 'dosage' && optionsOf(q).filter((o) => o.isCorrect).length > 1
  const answer = `The correct answer${several ? 's are' : ' is'} ${sentence(correctAnswerText(q))}`
  return [spokenVerdict(q, result), answer, sentence(q.rationale ?? '')].filter(Boolean).join(' ')
}

/** The request's `currentQuestion`. The answer goes in only once the student has submitted. */
export function toVoiceQuestion(q: GeneratedQuestion, result: AnswerResult | null): VoiceQuestion {
  const request: VoiceQuestion = {
    topic: q.topic,
    stem: q.stem,
    options: optionsOf(q).map(({ id, text }) => ({ id, text })),
    unit: unitOf(q),
    selectAll: q.type === 'sata',
  }
  if (result) {
    const studentAnswer = result.gaveUp
      ? 'gave up'
      : q.type === 'dosage'
        ? `${result.dosageAnswer ?? ''} ${unitOf(q) ?? ''}`.trim()
        : optionsOf(q)
            .filter((o) => result.selectedIds.includes(o.id))
            .map((o) => `${o.id}. ${sentence(o.text)}`)
            .join(' ')
    request.answered = {
      studentAnswer,
      correct: result.correct,
      ...(!result.correct && result.credit > 0 && { credit: result.credit }),
      correctAnswer: correctAnswerText(q),
      rationale: q.rationale,
      // It can name the answer, so it goes only with the rest of this.
      subtopic: q.subtopic,
    }
  }
  return request
}

/** The chosen options as Voice reads them back: "A. <text>, and C. <text>". */
function describeChoice(q: GeneratedQuestion, ids: string[]): string {
  return optionsOf(q)
    .filter((o) => ids.includes(o.id))
    .map((o) => `${o.id}. ${o.text.trim().replace(/[.!?]+$/, '')}`)
    .join(', and ')
}

/** Asked before anything chosen by voice is submitted. */
export function confirmChoice(q: GeneratedQuestion, ids: string[]): string {
  return `${describeChoice(q, ids)}. ${q.type === 'sata' ? 'Submit, or add another?' : 'Submit?'}`
}

export function confirmDosage(q: GeneratedQuestion, value: string): string {
  return `${`${value} ${unitOf(q) ?? ''}`.trim()}. Submit?`
}

// Speech recognition often writes a spoken letter as a word.
const MISHEARD: Record<string, string> = { be: 'b', bee: 'b', see: 'c', sea: 'c', dee: 'd' }

const SELECT_PREFIX = /^(?:(?:my |the )?answer is|answer|i pick|i choose|i select|i'll pick|i'll go with|pick|choose|select|add|also|options?) /
const REMOVE_PREFIX = /^(?:not|remove|take off) /

// Every way a unit may be said or written, by its usual form.
const UNIT_NAMES: Record<string, string[]> = {
  ml: ['ml', 'milliliter', 'milliliters'],
  l: ['l', 'liter', 'liters'],
  mg: ['mg', 'milligram', 'milligrams'],
  mcg: ['mcg', 'microgram', 'micrograms'],
  g: ['g', 'gram', 'grams'],
  kg: ['kg', 'kilogram', 'kilograms'],
  unit: ['unit', 'units'],
  tablet: ['tab', 'tabs', 'tablet', 'tablets'],
  capsule: ['capsule', 'capsules'],
  drop: ['gtt', 'gtts', 'drop', 'drops'],
  hr: ['h', 'hr', 'hour', 'hours'],
  min: ['min', 'minute', 'minutes'],
  day: ['day', 'days'],
  meq: ['meq', 'milliequivalent', 'milliequivalents'],
}

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
]
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

// "twenty five" before "twenty", and whole words only, so that "six" is not read out of "sixteen".
const UP_TO_99 = `(?:(?:${TENS.join('|')})(?: (?:${ONES.slice(1, 10).join('|')}))?|(?:${ONES.join('|')}))(?![a-z])`
const SPOKEN_NUMBER = new RegExp(
  '^((?:(?:my |the )?answer is )?)(one and a half|one half|half|'
  + `(?:one hundred(?: (?:and )?${UP_TO_99})?|${UP_TO_99})(?: point(?: (?:${ONES.slice(0, 10).join('|')}))+)?)(?![a-z])`
)

const wordValue = (word: string) => (ONES.includes(word) ? ONES.indexOf(word) : (TENS.indexOf(word) + 2) * 10)

function numberValue(words: string): string {
  if (words === 'one and a half') return '1.5'
  if (words === 'half' || words === 'one half') return '0.5'
  const [whole, decimals] = words.split(' point ')
  const value = whole.split(' ')
    .filter((word) => word !== 'and')
    .reduce((total, word) => (word === 'hundred' ? total * 100 : total + wordValue(word)), 0)
  return decimals ? `${value}.${decimals.split(' ').map(wordValue).join('')}` : String(value)
}

/** A number said in words at the start of an answer, written in figures. */
const inFigures = (text: string) =>
  text.replace(/(?<=[a-z])-(?=[a-z])/g, ' ')
    .replace(SPOKEN_NUMBER, (_, lead: string, words: string) => lead + numberValue(words))

const usualName = (word: string) => Object.keys(UNIT_NAMES).find((name) => UNIT_NAMES[name].includes(word))

/** "mL per hour", "ml / hr" and "mL/hr" all come out as "ml/hr". */
function unitParts(unit: string): string[] {
  return unit
    .toLowerCase()
    .replace(/\bm l\b/g, 'ml')
    .replace(/\(s\)/g, '')
    .split(/\s*\/\s*|(?:^|\s+)(?:per|an?)\s+/)
    .map((part) => part.trim())
    .filter((part, i) => part || i > 0)
    .map((part) => usualName(part) ?? part)
}

function parseLetters(rest: string, q: GeneratedQuestion, explicit: boolean): string[] | null {
  const ids: string[] = []
  for (const word of rest.split(' ')) {
    if (word === 'and' && ids.length > 0) continue
    if (/^options?$/.test(word)) continue
    const letter = explicit && MISHEARD[word] ? MISHEARD[word] : word
    const option = optionsOf(q).find((o) => o.id.toLowerCase() === letter)
    if (!option) return null
    if (!ids.includes(option.id)) ids.push(option.id)
  }
  return ids.length === 0 || rest.endsWith(' and') ? null : ids
}

function parseSelection(text: string, q: GeneratedQuestion): string[] | null {
  let rest = text
  let explicit = false
  // "I pick option b" has two prefixes.
  for (let match = SELECT_PREFIX.exec(rest); match; match = SELECT_PREFIX.exec(rest)) {
    // A bare "answer" or "select" is not clear enough to guess at a misheard letter.
    if (/answer is|pick|option/.test(match[0])) explicit = true
    rest = rest.slice(match[0].length)
  }
  const ids = parseLetters(rest, q, explicit)
  return ids && ids.length > 1 && q.type !== 'sata' ? null : ids
}

function parseDosage(text: string, q: GeneratedQuestion): VoiceCommand | null {
  const match = /^(?:(?:my |the )?answer is )?(\d+(?:\.\d+)?|\.\d+)(?: ?(\D.*))?$/.exec(inFigures(text))
  if (!match) return null
  const [, value, said] = match
  const wanted = unitOf(q)
  if (said) {
    const parts = unitParts(said)
    if (parts.join('/') !== unitParts(wanted ?? '').join('/')) {
      // Words that are no unit at all make it a question, not an answer.
      if (!parts.every((part) => part in UNIT_NAMES)) return null
      if (wanted) return { type: 'wrongUnit', unit: wanted }
    }
  }
  return { type: 'dosage', value }
}

/** Asks to move on; "try again" is for a question that would not load. */
export function isNextRequest(transcript: string): boolean {
  return /^(next|next question|try again)$/.test(normalize(transcript))
}

/** "wait" is understood with or without a question on screen. */
export function isWaitRequest(transcript: string): boolean {
  return /^(wait|hold on|give me a minute)$/.test(normalize(transcript))
}

function normalize(transcript: string): string {
  return transcript
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/(\d),(?=\d{3})/g, '$1')
    .replace(/[,!?;:]|\.(?!\d)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * A command only when the whole utterance is one; null means it is a question for Claude.
 * `confirming` is true straight after Voice has asked "Submit?".
 */
export function parseVoiceCommand(
  transcript: string, q: GeneratedQuestion, answered: boolean, confirming = false
): VoiceCommand | null {
  const text = normalize(transcript)

  if (/^(repeat|repeat that|say that again|say it again|read (it|that) again)$/.test(text)) return { type: 'repeat' }
  if (/^(read|repeat) (the )?question( again)?$/.test(text)) return { type: 'readQuestion' }
  if (isWaitRequest(text)) return { type: 'wait' }
  if (answered) {
    if (/^(read|repeat) (the )?explanation( again)?$/.test(text)) return { type: 'readExplanation' }
    return /^(next|next question)$/.test(text) ? { type: 'next' } : null
  }

  if (/^(just tell me|i don't know|i dont know|i give up|give up|tell me the answer|give me the answer)$/.test(text)) {
    return { type: 'giveUp', confirms: /^(i )?give up$/.test(text) }
  }
  if (confirming && /^(yes|yeah|yep)$/.test(text)) return { type: 'yes' }
  if (confirming && text === 'no') return { type: 'no' }
  if (/^(submit|submit it|submit (my |the )?answer)$/.test(text)) return { type: 'submit' }
  if (/^(clear|start over)$/.test(text)) return { type: 'clear' }
  if (q.type === 'dosage') return parseDosage(text, q)

  const removal = REMOVE_PREFIX.exec(text)
  if (removal) {
    const ids = parseLetters(text.slice(removal[0].length), q, false)
    return ids ? { type: 'remove', ids } : null
  }
  const ids = parseSelection(text, q)
  return ids ? { type: 'select', ids } : null
}
