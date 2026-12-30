import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import { BRITISH_PRONUNCIATIONS, createPhonemizer, PRONUNCIATIONS } from '../src/phonemes.mjs'
import { MAX_TOKENS, RUN_TOKENS, splitTokens, toTokens } from '../src/tokens.mjs'

const vocab = JSON.parse(readFileSync(new URL('../src/vocab.json', import.meta.url), 'utf8'))
let phonemizer
let phonemize
let british

before(async () => {
  phonemizer = await createPhonemizer()
  phonemize = await phonemizer('us')
  british = await phonemizer('gb')
})

test('uses only sounds the model knows in the corrections', () => {
  for (const said of [...Object.values(PRONUNCIATIONS), ...Object.values(BRITISH_PRONUNCIATIONS)]) assert.equal(toTokens(said).length, [...said].length)
})

test('corrects drug names, however they are capitalized', () => {
  for (const [word, said] of Object.entries(PRONUNCIATIONS)) assert.equal(phonemize(word), said)
  assert.ok(phonemize('Metformin is held.').startsWith(PRONUNCIATIONS.metformin))
})

test('corrects them for British voices too, in British sounds', () => {
  for (const word of Object.keys(PRONUNCIATIONS)) assert.ok(word in BRITISH_PRONUNCIATIONS, word)
  for (const [word, said] of Object.entries(BRITISH_PRONUNCIATIONS)) {
    assert.doesNotMatch(said, /[OTæɑᵻ](?!ː)/)
    for (const written of [word, word[0].toUpperCase() + word.slice(1)]) assert.equal(british(written), said)
    assert.ok(british(`Give the ${word} now.`).includes(said), word)
  }
  assert.match(british('go'), /Q/)
  for (const name of ['cefepime', 'lamotrigine', 'metformin']) {
    assert.equal(british(`${name}s`), `${BRITISH_PRONUNCIATIONS[name]}z`)
  }
})

test('says units as words', () => {
  assert.equal(phonemize('5 mg'), phonemize('5 milligrams'))
})

test('splits after a pause, else between words, else anywhere', () => {
  const tokens = toTokens('aa, aa aaaaaaaa')
  const pieces = splitTokens(tokens, 6)
  assert.deepEqual(pieces.map((piece) => piece.length), [3, 4, 6, 2])
  assert.deepEqual(pieces.flat(), tokens)
  assert.deepEqual(splitTokens([]), [])
  assert.ok(splitTokens(Array(MAX_TOKENS * 2 + 1).fill(vocab.a)).every((piece) => piece.length <= RUN_TOKENS))
  assert.ok(RUN_TOKENS <= MAX_TOKENS)
})
