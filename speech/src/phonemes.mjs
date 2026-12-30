import { fromDir } from 'misaki-js'
import { normalize } from './normalize.mjs'

// Said wrongly by misaki, in its own phoneme alphabet.
export const PRONUNCIATIONS = {
  amlodipine: 'æmlˈOdəpˌin',
  cefazolin: 'səfˈæzələn',
  cefepime: 'sˈɛfəpˌim',
  ceftazidime: 'sɛftˈæzədˌim',
  cefuroxime: 'səfjʊɹˈɑksˌim',
  clopidogrel: 'klOpˈɪdəɡɹˌɛl',
  duloxetine: 'dulˈɑksətˌin',
  lamotrigine: 'ləmˈOtɹəʤˌin',
  metformin: 'mɛtfˈɔɹmən',
  NCLEX: 'ˈɛnklˌɛks',
  oxybutynin: 'ˌɑksibjˈutᵊnən',
  phenytoin: 'fˈɛnətˌYn',
  pregabalin: 'pɹəɡˈæbələn',
  propofol: 'pɹˈOpəfˌɔl',
  rivaroxaban: 'ɹˌɪvəɹˈɑksəbˌæn',
  topiramate: 'tOpˈɪɹəmˌAt',
}

// The same for British voices, whose alphabet has Q for O, "a" for æ, ɒ for ɑ, long vowels, and no
// flapped T or r after a vowel. It also gets some names wrong that the American one says right.
export const BRITISH_PRONUNCIATIONS = {
  amlodipine: 'amlˈQdɪpˌiːn',
  cefazolin: 'səfˈazəlɪn',
  cefepime: 'sˈɛfɪpˌiːm',
  ceftazidime: 'sɛftˈazɪdˌiːm',
  cefuroxime: 'səfjʊəɹˈɒksˌiːm',
  clopidogrel: 'klQpˈɪdəɡɹˌɛl',
  duloxetine: 'djuːlˈɒksətˌiːn',
  furosemide: 'fjʊəɹˈQsəmˌId',
  lamotrigine: 'ləmˈQtɹɪʤˌiːn',
  levothyroxine: 'lˌiːvQθIɹˈɒksiːn',
  lisinopril: 'lˌɪsɪnˈɒpɹɪl',
  lorazepam: 'lɔːɹˈazɪpam',
  metformin: 'mɛtfˈɔːmɪn',
  NCLEX: 'ˈɛnklˌɛks',
  nitroglycerin: 'nˌItɹQɡlˈɪsəɹɪn',
  ondansetron: 'ɒndˈansətɹɒn',
  oxybutynin: 'ˌɒksɪbjˈuːtɪnɪn',
  phenytoin: 'fˈɛnɪtˌYn',
  pregabalin: 'pɹɪɡˈabəlɪn',
  propofol: 'pɹˈQpəfˌɒl',
  rivaroxaban: 'ɹˌɪvəɹˈɒksəbˌan',
  topiramate: 'tQpˈɪɹəmˌAt',
}

const CORRECTIONS = { us: PRONUNCIATIONS, gb: BRITISH_PRONUNCIATIONS }

function corrected(g2p, corrections) {
  // A capitalized word gets different stress marks.
  // A capitalized word gets different stress marks, and a plural can sound unlike its singular.
  const fixes = new Map(Object.entries(corrections).flatMap(([word, right]) =>
    [word, word[0].toUpperCase() + word.slice(1)].flatMap((written) =>
      [[g2p(written), right], [g2p(`${written}s`), `${right}${/[ptkfθ]$/.test(right) ? 's' : 'z'}`]])))
  // One pass, longest first: a wrong reading can be the start of a longer one, or of a correction.
  const wrong = new RegExp([...fixes.keys()].sort((a, b) => b.length - a.length).join('|'), 'g')
  return (text) => g2p(normalize(text)).replace(wrong, (said) => fixes.get(said))
}

/**
 * Loads American misaki and returns accent ('us' or 'gb') → a promise of text → Kokoro phonemes.
 * British is loaded when first asked for.
 */
export async function createPhonemizer() {
  const load = fromDir()
  const accents = new Map()
  const phonemizer = (accent) => {
    if (!accents.has(accent)) {
      accents.set(accent, load(accent).then((g2p) => corrected(g2p, CORRECTIONS[accent])))
      accents.get(accent).catch(() => accents.delete(accent))
    }
    return accents.get(accent)
  }
  await phonemizer('us')
  return phonemizer
}
