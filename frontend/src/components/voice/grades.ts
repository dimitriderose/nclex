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
