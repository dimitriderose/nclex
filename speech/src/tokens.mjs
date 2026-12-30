import { readFileSync } from 'node:fs'

const VOCAB = JSON.parse(readFileSync(new URL('./vocab.json', import.meta.url), 'utf8'))

// The voice files hold one style for each count from 0 to 509.
export const MAX_TOKENS = 509
// The model's memory use grows with the length of a run, so it is given less than it can take.
export const RUN_TOKENS = 150

const PAUSES = new Set([...';:,.!?—…'].map((c) => VOCAB[c]))
const SPACE = VOCAB[' ']

export const toTokens = (phonemes) => [...phonemes].map((c) => VOCAB[c]).filter((id) => id !== undefined)

/** Pieces the model can take, cut after a pause where possible, else between words. */
export function splitTokens(tokens, limit = RUN_TOKENS) {
  const pieces = []
  let rest = tokens
  while (rest.length > limit) {
    const head = rest.slice(0, limit)
    const cut = head.findLastIndex((id) => PAUSES.has(id)) + 1
      || head.lastIndexOf(SPACE) + 1
      || limit
    pieces.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  return rest.length ? [...pieces, rest] : pieces
}
