/**
 * The grades offered after a right answer (or a card's answer), with the quality each saves for
 * spaced repetition. Shared by Review's buttons and hands-free practice.
 */
export interface Grade {
  label: string
  value: number
}

/** A lucky guess or a card not known. Also what a wrong answer is saved as, without asking. */
export const NOT_KNOWN = 2

const PASSED: Grade[] = [{ label: 'Hard', value: 3 }, { label: 'Knew it', value: 5 }]

export const QUESTION_GRADES: Grade[] = [{ label: 'Guessed', value: NOT_KNOWN }, ...PASSED]
export const CARD_GRADES: Grade[] = [{ label: "Didn't know", value: NOT_KNOWN }, ...PASSED]

// What speech recognition writes for each.
const SAID: Record<string, string[]> = {
  Guessed: ['guessed', 'guess', 'guest'],
  // Whole phrases only, so that "no" or "know" by itself is nothing.
  "Didn't know": ["didn't", 'didnt', 'did not', "don't", 'dont', 'do not']
    .flatMap((not) => ['know', 'know it', 'know that'].map((knew) => `${not} ${knew}`))
    .concat("didn't new it"),
  Hard: ['hard'],
  'Knew it': ['knew it', 'new it', 'knew'],
}

const plain = (words: string) => words.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()

/** Only when the whole of what was said is a grade. */
export function parseGrade(words: string, grades: Grade[]): Grade | undefined {
  const said = plain(words).replace(/^(i |it was |that was )/, '')
  return grades.find(({ label }) => SAID[label].includes(said))
}

export const isChangeRequest = (words: string) => /^change (that|it|my grade|the grade)$/.test(plain(words))

const QUESTION_WORDS = /^(why|what|how|when|where|which|who|is|are|can|could|does|do|did|should|would|will|explain|tell|define)\b/

/** A few words that ask nothing: most likely a grade that was misheard. */
export const isStrayPhrase = (words: string) =>
  !words.includes('?') && !QUESTION_WORDS.test(plain(words)) && words.trim().split(/\s+/).length <= 4

/** "Guessed, Hard or Knew it" */
export const gradeChoices = (grades: Grade[]) =>
  grades.map((g) => g.label).join(', ').replace(/, ([^,]*)$/, ' or $1')

export function whenBack(nextReviewDate: string | null): string {
  if (!nextReviewDate) return "Done, won't come back"
  const midnight = (date: Date) => new Date(date).setHours(0, 0, 0, 0)
  // Rounded, as a day is not always 24 hours.
  const days = Math.round((midnight(new Date(nextReviewDate)) - midnight(new Date())) / 86_400_000)
  if (days <= 0) return 'Later today'
  return days === 1 ? 'Tomorrow' : `In ${days} days`
}

/** The grade just saved, while it can still be changed. */
export interface SavedGrade {
  value: number
  nextReviewDate: string | null
  /** What was graded, shown while it is changed. */
  text: string
  number: number
  topic?: string
}
