/**
 * NGN question parsing and scoring.
 *
 * Question data comes from an LLM, so it is validated before it is shown.
 * parseNGNQuestion returns null for a type we can't render or an answer key that
 * doesn't match the choices; such a question must be left out of the score.
 *
 * Every keyed answer is worth one point, so the maximum comes from the answer
 * key and not from the maxScore supplied with the question.
 *  - One choice per slot (matrix multiple choice, cloze, trend): 0/1 per slot.
 *  - Open-ended selection (matrix multiple response, highlight): +1 per correct
 *    pick, -1 per incorrect pick, never below zero.
 *  - Bow-tie: 0/1 for each condition and parameter linked to an indicated
 *    action, -1 for each action linked that is not indicated, never below zero.
 */
import type { AnswerMarkKind } from '../components/AnswerMark';
import { NCJMM_STEPS } from '../types/content';
import type { NGNCaseQuestion } from '../types/content';

export interface MatrixQuestion {
  kind: 'matrix';
  multiple: boolean;
  rows: string[];
  columns: string[];
  correct: Record<string, string[]>;
}

export interface ClozeQuestion {
  kind: 'cloze';
  text: string;
  blanks: { id: string; options: string[]; correct: string }[];
}

export interface HighlightSegment {
  id: string;
  text: string;
  correct: boolean;
}

export interface HighlightTextQuestion {
  kind: 'highlight_text';
  segments: HighlightSegment[];
}

export interface HighlightTableQuestion {
  kind: 'highlight_table';
  columns: string[];
  rows: { label: string; cells: HighlightSegment[] }[];
}

export interface BowTieQuestion {
  kind: 'bow_tie';
  conditions: string[];
  actions: string[];
  parameters: string[];
  links: Record<string, { condition: string; parameter: string }>;
}

export interface TrendQuestion {
  kind: 'trend';
  question: string;
  times: string[];
  measures: { name: string; values: string[] }[];
  options: string[];
  correct: string;
}

export type ParsedNGNQuestion =
  | MatrixQuestion
  | ClozeQuestion
  | HighlightTextQuestion
  | HighlightTableQuestion
  | BowTieQuestion
  | TrendQuestion;

/** The student's picks, by slot: matrix row, cloze blank, or one of the keys below. */
export type NGNAnswers = Record<string, string[]>;

export const HIGHLIGHT_SLOT = 'highlights';
export const TREND_SLOT = 'trend';
export const conditionSlot = (action: string) => `condition:${action}`;
export const parameterSlot = (action: string) => `parameter:${action}`;

export interface NGNScore {
  score: number;
  maxScore: number;
}

// ── Reading untrusted data ──────────────────────────────────────────

function toText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

function toList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  return [...new Set(items.map(toText).filter(Boolean))];
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const normalize = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The option a key entry refers to, ignoring case and spacing. */
function findOption(options: string[], entry: string): string | undefined {
  return options.find((option) => normalize(option) === normalize(entry));
}

/** Key entries as options, or null if any entry isn't one of the options. */
function resolveAll(options: string[], entries: string[]): string[] | null {
  const resolved = entries.map((entry) => findOption(options, entry));
  return resolved.every((r): r is string => r !== undefined) ? [...new Set(resolved)] : null;
}

// ── Parsing ─────────────────────────────────────────────────────────

function parseMatrix(data: Record<string, unknown>, multiple: boolean): MatrixQuestion | null {
  const rows = toList(data.rows);
  const columns = toList(data.columns);
  const correct: Record<string, string[]> = {};

  for (const [key, value] of Object.entries(toRecord(data.correctSelections))) {
    const row = findOption(rows, key);
    const picks = resolveAll(columns, toList(value));
    if (!row || !picks) return null;
    correct[row] = picks;
  }

  const counts = rows.map((row) => correct[row]?.length ?? 0);
  // In a multiple-response matrix a row may have no correct column, but the key must say so
  const complete = multiple
    ? Object.keys(correct).length === rows.length && counts.some((n) => n > 0)
    : counts.every((n) => n === 1);
  if (rows.length === 0 || columns.length < 2 || !complete) return null;
  return { kind: 'matrix', multiple, rows, columns, correct };
}

function parseCloze(data: Record<string, unknown>, prompt: string): ClozeQuestion | null {
  const text = toText(data.text);
  // Without its [ID] marker the student can't tell what a blank is asking for
  const shown = `${text}\n${prompt}`.toLowerCase();
  const blanks: ClozeQuestion['blanks'] = [];
  for (const [id, value] of Object.entries(toRecord(data.blanks))) {
    const blank = toRecord(value);
    const options = toList(blank.options);
    const correct = findOption(options, toText(blank.correct));
    if (!correct || options.length < 2 || !shown.includes(`[${id.toLowerCase()}]`)) return null;
    blanks.push({ id, options, correct });
  }
  return blanks.length > 0 ? { kind: 'cloze', text, blanks } : null;
}

/**
 * Splits the passage into clauses the student can pick. Splitting on punctuation
 * and line breaks, not on the correct phrases, avoids giving the answers away.
 */
function parseHighlightText(data: Record<string, unknown>): HighlightTextQuestion | null {
  const text = toText(data.text).replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n');
  // The key's line breaks are spaces; swapping one for one keeps the offsets equal
  const lower = text.toLowerCase().replace(/\n/g, ' ');
  const phrases = toList(data.correctHighlights).map(normalize);
  if (!text || phrases.length === 0) return null;

  const spans: { start: number; end: number }[] = [];
  for (const phrase of phrases) {
    const start = lower.indexOf(phrase);
    // A phrase that is missing or appears twice doesn't identify one answer
    if (start === -1 || lower.indexOf(phrase, start + 1) !== -1) return null;
    spans.push({ start, end: start + phrase.length });
  }

  const segments: HighlightSegment[] = [];
  let segmentStart = 0;
  const addSegment = (end: number) => {
    const from = segmentStart;
    segments.push({
      id: String(segments.length),
      text: text.slice(from, end).trim(),
      correct: spans.some((s) => s.start < end && s.end > from),
    });
    segmentStart = end;
  };
  for (const match of text.matchAll(/[.,;!?] |\n/g)) {
    const boundary = match.index + 1;
    // Keep a correct phrase that contains punctuation in one piece
    if (!spans.some((s) => s.start < boundary && s.end > boundary)) addSegment(boundary);
  }
  addSegment(text.length);

  // With no wrong choice there is nothing to test
  return segments.some((s) => !s.correct) ? { kind: 'highlight_text', segments } : null;
}

function parseHighlightTable(data: Record<string, unknown>): HighlightTableQuestion | null {
  const phrases = toList(data.correctHighlights).map(normalize);
  const rawRows = Array.isArray(data.rows) ? data.rows : [];
  const tableRows: unknown[][] = rawRows.filter(Array.isArray);
  const rows = tableRows.map((row, r) => ({
    label: toText(row[0]),
    cells: row.slice(1).map((cell, c) => ({
      id: `${r}-${c}`,
      text: toText(cell),
      correct: phrases.includes(normalize(toText(cell))),
    })),
  }));

  const cells = rows.flatMap((row) => row.cells);
  const eachFoundOnce = phrases.every(
    (phrase) => cells.filter((cell) => normalize(cell.text) === phrase).length === 1
  );
  // Blank cells aren't buttons, so they don't count as wrong choices
  const hasWrongChoice = cells.some((c) => c.text && !c.correct);
  if (phrases.length === 0 || !eachFoundOnce || !hasWrongChoice) return null;

  const columns = Array.isArray(data.columns) ? data.columns.map(toText) : [];
  if (tableRows.some((row) => row.length !== columns.length)) return null;
  return { kind: 'highlight_table', columns, rows };
}

function resolveLink(conditions: string[], parameters: string[], first: string, second: string) {
  const condition = findOption(conditions, first);
  const parameter = findOption(parameters, second);
  return condition && parameter ? { condition, parameter } : null;
}

function parseBowTie(data: Record<string, unknown>): BowTieQuestion | null {
  const conditions = toList(data.conditions);
  const actions = toList(data.actions);
  const parameters = toList(data.parameters);
  const links: BowTieQuestion['links'] = {};

  for (const [key, value] of Object.entries(toRecord(data.correctLinks))) {
    const action = findOption(actions, key);
    if (!action || !Array.isArray(value) || value.length !== 2) return null;
    const [first, second] = value.map(toText);
    // One text can't be both halves of a link, even if it is in both lists
    if (normalize(first) === normalize(second)) return null;
    const link = resolveLink(conditions, parameters, first, second)
      ?? resolveLink(conditions, parameters, second, first);
    if (!link) return null;
    links[action] = link;
  }

  return Object.keys(links).length > 0
    ? { kind: 'bow_tie', conditions, actions, parameters, links }
    : null;
}

function parseTrend(data: Record<string, unknown>): TrendQuestion | null {
  const options = toList(data.options);
  const correct = findOption(options, toText(data.correct));
  const points = (Array.isArray(data.timepoints) ? data.timepoints : []).map(toRecord);
  if (!correct || options.length < 2 || points.length === 0) return null;

  const readings = points.map((point) => toRecord(point.data));
  const names = [...new Set(readings.flatMap((reading) => Object.keys(reading)))];
  const measures = names.map((name) => ({ name, values: readings.map((r) => toText(r[name])) }));
  if (measures.every((measure) => measure.values.every((value) => !value))) return null;
  return {
    kind: 'trend',
    question: toText(data.question),
    times: points.map((point) => toText(point.time)),
    measures,
    options,
    correct,
  };
}

/** Returns null if the question can't be shown and scored fairly. */
export function parseNGNQuestion(question: NGNCaseQuestion): ParsedNGNQuestion | null {
  const data = toRecord(question.data);
  switch (question.type) {
    case 'matrix_multiple_choice':
      return parseMatrix(data, false);
    case 'matrix_multiple_response':
      return parseMatrix(data, true);
    case 'cloze_drop_down':
    case 'drop_down_cloze':
      return parseCloze(data, toText(question.prompt));
    case 'highlight_text':
      return parseHighlightText(data);
    case 'highlight_table':
      return parseHighlightTable(data);
    case 'bow_tie':
      return parseBowTie(data);
    case 'trend':
      return parseTrend(data);
    default:
      return null;
  }
}

// ── Scoring ─────────────────────────────────────────────────────────

/** One choice as the results show it: an option, or a segment id for highlights. */
export interface MarkedChoice {
  value: string;
  mark: AnswerMarkKind;
}

/** What happened in one slot of the answers: the picks, then the right choices left out. */
export interface MarkedSlot {
  answered: boolean;
  choices: MarkedChoice[];
}

/** A bow-tie action the student linked that isn't indicated. It costs one point. */
export interface UnneededLink {
  action: string;
  condition?: string;
  parameter?: string;
}

export interface NGNMarking extends NGNScore {
  /** By the same keys as the answers. */
  slots: Record<string, MarkedSlot>;
  unneeded: UnneededLink[];
}

/**
 * Marks every choice and adds up the points from those marks, so that the results can never
 * show one thing and score another.
 */
export function markNGNQuestion(question: ParsedNGNQuestion, answers: NGNAnswers): NGNMarking {
  const slots: Record<string, MarkedSlot> = {};
  const unneeded: UnneededLink[] = [];
  let earned = 0;
  let takenOff = 0;
  let maxScore = 0;

  /**
   * A slot with one choice takes one pick and loses nothing for a wrong one. A slot open to
   * any number of picks loses a point for each wrong one.
   */
  function mark(slot: string, correct: string[], open = false) {
    const picks = (answers[slot] ?? []).slice(0, open ? undefined : 1);
    const choices: MarkedChoice[] = picks.map((value) => ({
      value,
      mark: correct.includes(value) ? 'picked' : 'wrong',
    }));
    const right = choices.filter((c) => c.mark === 'picked').length;
    earned += right;
    if (open) takenOff += choices.length - right;
    maxScore += correct.length;
    for (const value of correct) {
      if (!picks.includes(value)) choices.push({ value, mark: open ? 'missed' : 'right' });
    }
    slots[slot] = { answered: picks.length > 0, choices };
  }

  switch (question.kind) {
    case 'matrix':
      for (const row of question.rows) mark(row, question.correct[row] ?? [], question.multiple);
      break;
    case 'cloze':
      for (const blank of question.blanks) mark(blank.id, [blank.correct]);
      break;
    case 'highlight_text':
    case 'highlight_table': {
      const segments =
        question.kind === 'highlight_text'
          ? question.segments
          : question.rows.flatMap((row) => row.cells);
      mark(HIGHLIGHT_SLOT, segments.filter((s) => s.correct).map((s) => s.id), true);
      break;
    }
    case 'bow_tie':
      for (const action of question.actions) {
        const link = question.links[action];
        if (link) {
          mark(conditionSlot(action), [link.condition]);
          mark(parameterSlot(action), [link.parameter]);
          continue;
        }
        const condition = answers[conditionSlot(action)]?.[0];
        const parameter = answers[parameterSlot(action)]?.[0];
        if (condition || parameter) {
          unneeded.push({ action, condition, parameter });
          takenOff++;
        }
      }
      break;
    case 'trend':
      mark(TREND_SLOT, [question.correct]);
      break;
  }

  return { slots, unneeded, score: Math.max(0, earned - takenOff), maxScore };
}

export function scoreNGNQuestion(question: ParsedNGNQuestion, answers: NGNAnswers): NGNScore {
  const { score, maxScore } = markNGNQuestion(question, answers);
  return { score, maxScore };
}

// ── Weakest step ────────────────────────────────────────────────────

/** Generated cases may write "Recognize Cues" for recognize_cues. */
export function stepKey(step: string): string {
  return step.trim().toLowerCase().replace(/ /g, '_');
}

export interface StepScore extends NGNScore {
  step: string;
}

/**
 * The step or steps with the lowest share of points, in clinical judgment order.
 * Empty when there is nothing to compare: fewer than two steps scored, or all level.
 */
export function weakestSteps(
  results: (NGNScore & { scored: boolean; ncjmmStep: string })[],
): StepScore[] {
  const totals = new Map<string, StepScore>();
  for (const { scored, ncjmmStep, score, maxScore } of results) {
    if (!scored || maxScore <= 0) continue;
    const step = stepKey(ncjmmStep);
    const total = totals.get(step) ?? { step, score: 0, maxScore: 0 };
    totals.set(step, { step, score: total.score + score, maxScore: total.maxScore + maxScore });
  }

  const steps = [...totals.values()];
  if (steps.length < 2) return [];
  const ratio = (s: StepScore) => s.score / s.maxScore;
  const lowest = Math.min(...steps.map(ratio));
  // Sums of fractional points can differ in the last bit.
  const weakest = steps.filter((s) => ratio(s) - lowest < 1e-9);
  if (weakest.length === steps.length) return [];
  const order = (s: StepScore) => NCJMM_STEPS.findIndex((info) => info.key === s.step);
  return weakest.sort((a, b) => order(a) - order(b));
}
