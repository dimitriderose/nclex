// Rewrites nursing notation into the words to say, before misaki sees it.

// [one, many]. After a "/" the unit reads "per <one>".
const UNITS = {
  mmHg: ['millimeter of mercury', 'millimeters of mercury'],
  'mm Hg': ['millimeter of mercury', 'millimeters of mercury'],
  cmH2O: ['centimeter of water', 'centimeters of water'],
  'cm H2O': ['centimeter of water', 'centimeters of water'],
  mEq: ['milliequivalent', 'milliequivalents'],
  mmol: ['millimole', 'millimoles'],
  mOsm: ['milliosmole', 'milliosmoles'],
  mcg: ['microgram', 'micrograms'],
  'µg': ['microgram', 'micrograms'],
  'μg': ['microgram', 'micrograms'],
  ng: ['nanogram', 'nanograms'],
  mg: ['milligram', 'milligrams'],
  kg: ['kilogram', 'kilograms'],
  g: ['gram', 'grams'],
  mL: ['milliliter', 'milliliters'],
  ml: ['milliliter', 'milliliters'],
  dL: ['deciliter', 'deciliters'],
  'µL': ['microliter', 'microliters'],
  'μL': ['microliter', 'microliters'],
  L: ['liter', 'liters'],
  'mm³': ['cubic millimeter', 'cubic millimeters'],
  mm3: ['cubic millimeter', 'cubic millimeters'],
  'cm³': ['cubic centimeter', 'cubic centimeters'],
  'cm²': ['square centimeter', 'square centimeters'],
  cc: ['cubic centimeter', 'cubic centimeters'],
  tsp: ['teaspoon', 'teaspoons'],
  tbsp: ['tablespoon', 'tablespoons'],
  oz: ['ounce', 'ounces'],
  'fl oz': ['fluid ounce', 'fluid ounces'],
  'm²': ['square meter', 'square meters'],
  m2: ['square meter', 'square meters'],
  cm: ['centimeter', 'centimeters'],
  mm: ['millimeter', 'millimeters'],
  lbs: ['pound', 'pounds'],
  lb: ['pound', 'pounds'],
  gtts: ['drop', 'drops'],
  gtt: ['drop', 'drops'],
  kcal: ['kilocalorie', 'kilocalories'],
  hr: ['hour', 'hours'],
  h: ['hour', 'hours'],
  min: ['minute', 'minutes'],
  sec: ['second', 'seconds'],
  bpm: ['beat per minute', 'beats per minute'],
  units: ['unit', 'units'],
  unit: ['unit', 'units'],
  beats: ['beat', 'beats'],
  breaths: ['breath', 'breaths'],
  day: ['day', 'days'],
  dose: ['dose', 'doses'],
}

// Read as units even with no number before them; the rest, like "L" or "h", are not.
const BARE = ['mmHg', 'mm Hg', 'mEq', 'mcg', 'mg', 'mL', 'kg']

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const alternatives = (symbols) => [...symbols].sort((a, b) => b.length - a.length).map(escape).join('|')
const UNIT = `(?:${alternatives(Object.keys(UNITS))})`
const UNIT_CHAIN = `${UNIT}(?:\\s?/\\s?${UNIT})*`
const END = '(?![A-Za-z0-9])'
const FRACTIONS = { '½': 'half', '¼': 'quarter', '¾': 'three quarters', '⅓': 'third', '⅔': 'two thirds' }
const FRACTION = `[${Object.keys(FRACTIONS).join('')}]`
const NUMBER = `(?:\\d[\\d,]*(?:\\.\\d+)?(?:\\s?${FRACTION})?|${FRACTION})`

/** `one` asks for the singular, as in "a 500 milliliter bag". */
function sayUnit(chain, number, attributive = false) {
  const [first, ...rest] = chain.split(/\s*\/\s*/)
  // "½ mg" is half a milligram.
  const one = attributive || number === '1' || number?.length === 1 && number in FRACTIONS
  const head = first ? UNITS[first][one ? 0 : 1] : ''
  return [head, ...rest.map((unit) => `per ${UNITS[unit][0]}`)].filter(Boolean).join(' ')
}

const spoken = (table) => [new RegExp(`(?<![A-Za-z0-9])(?:${alternatives(Object.keys(table))})${END}`, 'g'), (m) => table[m]]

// Case matters: these are only abbreviations when written this way.
const WORDS = {
  SpO2: 'S P O 2',
  SaO2: 'SAO 2',
  PaO2: 'PAO 2',
  PaCO2: 'PACO 2',
  CO2: 'C O 2',
  O2: 'oxygen',
  FiO2: 'F I O 2',
  PCO2: 'P C O 2',
  PO2: 'P O 2',
  Na: 'sodium',
  Cl: 'chloride',
  CrCl: 'creatinine clearance',
  SCr: 'serum creatinine',
  Hgb: 'hemoglobin',
  Hct: 'hematocrit',
  H2CO3: 'carbonic acid',
  HbA1c: 'hemoglobin A-1-C',
  NaCl: 'sodium chloride',
  KCl: 'potassium chloride',
  BID: 'B I D',
  TID: 'T I D',
  QID: 'Q I D',
  'b.i.d.': 'B I D',
  't.i.d.': 'T I D',
  'q.i.d.': 'Q I D',
  PO: 'P O',
  'p.o.': 'P O',
  qd: 'every day',
  'q.d.': 'every day',
  qhs: 'at bedtime',
  subcut: 'subcutaneous',
  ACHS: 'before meals and at bedtime',
  'AC/HS': 'before meals and at bedtime',
  'ac/hs': 'before meals and at bedtime',
  'a.c.': 'before meals',
  ac: 'before meals',
  'h.s.': 'at bedtime',
  hs: 'at bedtime',
}

const IONS = [
  [/\bHCO3(?:-|⁻|(?![A-Za-z0-9]))/g, 'bicarbonate'],
  [/\bK\+/g, 'potassium'],
  [/\bNa\+/g, 'sodium'],
  [/\bCa(?:2\+|\+\+|²⁺)/g, 'calcium'],
  [/\bMg(?:2\+|\+\+|²⁺)/g, 'magnesium'],
  [/\bCl(?:-|⁻)(?![A-Za-z0-9])/g, 'chloride'],
  [/\bH\+(?![A-Za-z0-9])/g, 'hydrogen ions'],
  [/\bNH4\+/g, 'ammonium'],
  [/\bPO4(?:3-)?(?![A-Za-z0-9])/g, 'phosphate'],
]

const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉₊₋'
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const plain = (digits) => [...digits].map((c) => SUPERSCRIPTS.indexOf(c)).join('')

// Runs first, so that later rules see ordinary characters.
const CHARACTERS = [
  [/[₀-₉₊₋]/g, (c) => '0123456789+-'[SUBSCRIPTS.indexOf(c)]],
  // Charges: "Ca²⁺", "HCO₃⁻", "PO₄³⁻"
  [/([²³]?)([⁺⁻])/g, (_, count, sign) => `${count && plain(count)}${sign === '⁺' ? '+' : '-'}`],
  // Powers: "10³", "10^9". The 2 and 3 of "m²" or "mm³" belong to the unit.
  [new RegExp(`(?<=\\d)(?:\\^(\\d+)|([${SUPERSCRIPTS}]+))`, 'g'),
    (_, typed, raised) => ` to the power of ${typed ?? plain(raised)}`],
  [/(?<![cm]m|\bm)²/g, ' squared'],
  // Blood types. A lone "A" would be said as the article.
  [/\b(AB|A|B|O)(?:\s?(\+|−)(?![A-Za-z0-9])|(?<=\b(?:type|blood) (?:AB|A))(?=[\s-](?:positive|negative)\b))/g,
    (_, type, sign) => [...type].map((c) => (c === 'A' ? 'Ay' : c)).join(' ')
      + (sign ? (sign === '+' ? ' positive' : ' negative') : '')],
  [/[[{]/g, '('],
  [/[\]}]/g, ')'],
  // A bullet starting a line, or one between items
  [/(^|\n)[ \t]*[•◦▪‣·∙*-][ \t]+/g, '$1'],
  [/\s*[•◦▪‣·∙]\s*/g, '. '],
]

const PHRASES = [
  [/\bw\/o(?![A-Za-z0-9])/g, 'without'],
  [/\bw\/(?![A-Za-z0-9])/g, 'with '],
  [/\bs\/p(?![A-Za-z0-9])/g, 'status post'],
  [/\bc\/o(?![A-Za-z0-9])/g, 'complains of'],
  [/\bvs\b\.?/g, 'versus'],
  [/\be\.g\./g, 'for example'],
  [/\bi\.e\./g, 'that is'],
  [/\bapprox\./g, 'approximately'],
]

const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', Δ: 'delta', µ: 'micro', μ: 'micro' }

const SYMBOLS = [
  [/\s*\+\/-\s*/g, ' plus or minus '],
  [/\s*->\s*/g, ' to '],
  [/\s*(?:≥|>=)\s*/g, ' greater than or equal to '],
  [/\s*(?:≤|<=)\s*/g, ' less than or equal to '],
  [/\s*>\s*/g, ' greater than '],
  [/\s*<\s*/g, ' less than '],
  [/\s*±\s*/g, ' plus or minus '],
  [/~\s*/g, 'about '],
  [/\s*≈\s*/g, ' approximately '],
  [/\s*≠\s*/g, ' does not equal '],
  [/\s*=\s*/g, ' equals '],
  [/\s*÷\s*/g, ' divided by '],
  [/\s*−\s*/g, ' minus '],
  // Elsewhere an asterisk marks a footnote and is dropped.
  [/(?<=[\d)])\s*\*\s*(?=[\d(])/g, ' times '],
  [/#\s?(?=\d)/g, 'number '],
  [/\s*→\s*/g, ' to '],
  [/↑\s*/g, 'increased '],
  [/↓\s*/g, 'decreased '],
  [/°\s*C\b/g, ' degrees Celsius'],
  [/°\s*F\b/g, ' degrees Fahrenheit'],
  [/°/g, ' degrees'],
  [/\s*×\s*/g, ' times '],
  [/(?<![A-Za-z0-9])x\s?(?=\d)/g, 'times '],
  [/(?<=\d)x(?![A-Za-z0-9])/g, ' times'],
  // "a 4x4 gauze"
  [/(?<=\d)x(?=\d)/g, ' by '],
]

// A number with its unit, and a dash that stands before another number or a bracketed part
const OPERAND = `${NUMBER}(?:\\s?(?:%|(?:${UNIT_CHAIN})${END}))?\\)?`
const DASH = '[-–—−]'
const BETWEEN = new RegExp(
  `(?<=(?<![A-Za-z\\d.,])(${NUMBER})(?:\\s?(?:%|(?:${UNIT_CHAIN})))?\\)?)(\\s?)${DASH}\\s?(?=\\(?(\\.?\\d[\\d,.]*|${FRACTION}))`, 'g')
const SPACED_CHAIN = new RegExp(`${OPERAND}\\s+${DASH}\\s+${OPERAND}\\s+${DASH}\\s`)
const UNSPACED_SUM = new RegExp(
  `=\\s*\\d[\\d,.]*(?:${DASH}\\d[\\d,.]*)+|\\d[\\d,.]*(?:${DASH}\\d[\\d,.]*)+\\s*=`, 'g')
// A spaced dash after a number, unit, bracket or quantity, or before a bracket
const AFTER_OPERAND = new RegExp(
  `(?<=(?<![A-Za-z]-?|\\d)\\d[\\d,.]*|[)%]|\\d\\s?(?:${UNIT_CHAIN})|\\b(?:Na|Cl|sodium|chloride|intake|output|SBP|DBP|systolic|diastolic|weight|LMP))`
  + '\\s+[-–]\\s+|\\s+[-–]\\s+(?=\\()', 'g')
const RANGE_WORDS = /\b(?:normal|range|between|reference)\b[^=÷×()]{0,25}$/i
const amount = (number) => Number(number.replace(/,/g, ''))

/** Says each dash in one sentence: "minus" in a calculation, "to" in a range, else a pause. */
function sayDashes(sentence) {
  const equation = /[=÷×−]/.test(sentence) || SPACED_CHAIN.test(sentence)
  const sums = [...sentence.matchAll(UNSPACED_SUM)].map((m) => [m.index, m.index + m[0].length])
  return sentence
    .replace(BETWEEN, (dash, left, space, right, at) => {
      if (dash.includes('−')) return ' minus '
      if (!equation || RANGE_WORDS.test(sentence.slice(0, at))) return ' to '
      const inSum = sums.some(([from, to]) => at >= from && at < to)
      if (!space && !inSum) return ' to '
      // "151-200 = 2 units" on a sliding scale is still a range: ranges go up, subtraction down.
      const chain = SPACED_CHAIN.test(sentence) || /[÷×−]/.test(sentence)
      return !chain && amount(left) < amount(right) ? ' to ' : ' minus '
    })
    // "Na - (Cl + HCO3)", "140 - age", "intake - output = balance"
    .replace(AFTER_OPERAND, (dash) => (equation ? ' minus ' : dash))
}

// In order: each rule sees what the ones before it left.
const RULES = [
  // q4h, q 4-6 hr, q.8.h. A period that ends the sentence stays.
  [/\bq\.?\s?(\d+)(?:\s?[-–]\s?(\d+))?\.?\s?(?:hours?|hrs?\b|h\b(?:\.(?!\s+[A-Z]|\s*$))?)/gi,
    (_, from, to) => `every ${to ? `${from} to ${to}` : from} hours`],
  ...IONS,
  // 135-145 or 140 - 104, but not the dash in "COVID-19"
  [/[^]+?(?:[.!?](?=\s)|\n|$)/g, sayDashes],
  // "250 mg/5 mL" is per 5 milliliters; "500 mg / 250 mg" is a division.
  [new RegExp(`(?<![A-Za-z])(${UNIT_CHAIN})\\s?/\\s?(?=${NUMBER}\\s?(${UNIT})${END})`, 'g'),
    (_, chain, next) => `${chain} ${chain.split('/').pop().trim() === next ? 'divided by' : 'per'} `],
  ...SYMBOLS,
  [new RegExp(`(?<![A-Za-z0-9])(${NUMBER})([\\s-]?)(${UNIT_CHAIN})${END}`, 'g'),
    (match, number, _gap, chain, at, text) => {
      const attributive = /\ban? $/i.test(text.slice(0, at)) && /^ [a-z]/i.test(text.slice(at + match.length))
      return `${number} ${sayUnit(chain, number, attributive)}`
    }],
  // "20 mEq potassium chloride/L"
  [/(?<=[A-Za-z]{3})\/(kg|mL|dL|L|hr|min|day|dose)(?![A-Za-z0-9])/g, (_, unit) => ` per ${UNITS[unit][0]}`],
  // "150,000/mm3"
  [new RegExp(`(?<=\\d)\\s?((?:/\\s?${UNIT})+)${END}`, 'g'), (_, chain) => ` ${sayUnit(chain)}`],
  // "mg/dL" with no number
  [new RegExp(`(?<![A-Za-z0-9/])(${UNIT}(?:\\s?/\\s?${UNIT})+)${END}`, 'g'), (_, chain) => sayUnit(chain)],
  [new RegExp(`(?<![A-Za-z0-9])(${alternatives(BARE)})${END}`, 'g'), (_, unit) => sayUnit(unit)],
  spoken(WORDS),
  // Pain and strength out of ten or five; misaki would say "seven tenths".
  [/(?<=\b(?:pain|apgar|strength|scale|score|rat(?:es?|ed|ing))\b[^.!?]{0,30}\d\+?)\/(?=(?:10|5)\b)/gi, ' out of '],
  // "1 : 1000"
  [/(?<=\d) : (?=\d)/g, ' to '],
  // Calculations
  [/(?<=[\d)])\s+\/\s+(?=[\d(])|(?<=(?:units?|grams?|liters?|\)))\s+\/\s+/g, ' divided by '],
  [/\s+\/\s+/g, ', '],
  // Fractions, after units have seen the numbers they belong to
  [new RegExp(`(?:(?<![A-Za-z0-9.])(\\d+)\\s?)?(${FRACTION})`, 'g'), (_, whole, part) => {
    const said = FRACTIONS[part]
    if (said.includes(' ')) return whole ? `${whole} and ${said}` : said
    if (!whole) return `one ${said}`
    return `${whole} and ${part === '½' ? 'a' : 'one'} ${said}`
  }],
  ...PHRASES,
  [/[αβγδΔµμ]/g, (c) => GREEK[c]],
  // misaki runs hyphenated or slashed drug names into one garbled word
  [/(?<=[a-z]{5})[-/](?=[a-z]{5})/gi, ' '],
  // A dash set apart is a pause, as is an en dash, which misaki says as "X".
  [/\s+(?:--?|–)\s+/g, ' — '],
  [/–/g, ' '],
  // misaki garbles a colon, dash or slash that touches a bracket.
  [/:(?=\s*\()|(?<=\)):/g, ','],
  [/(?<=\))[-/]/g, ' '],
  // Anything else misaki has no word for it would also say as "X".
  [/[^\p{Script=Latin}\p{M}\p{Nd}\s.,;:!?'"‘’“”()…—\-%$&+@/]/gu, ' '],
]

const PRESSURE = /\b(BP|blood pressure|mm ?Hg)\b/i

export function normalize(text) {
  let out = text
  for (const [pattern, replacement] of CHARACTERS) out = out.replace(pattern, replacement)
  if (PRESSURE.test(out)) out = out.replace(/(?<![\d/.])(\d{2,3})\/(\d{2,3})(?![\d/])/g, '$1 over $2')
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement)
  return out.replace(/ {2,}/g, ' ').replace(/ +(?=[.,;:!?](?:\s|$))/g, '').trim()
}
