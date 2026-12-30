import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import type { GeneratedQuestion, NCJMMStep, QuestionType } from '../types/content';
import { DIFFICULTY_LABELS, NCJMM_STEPS, QUESTION_TYPE_LABELS } from '../types/content';
import { questionService } from '../services/question-service';
import { AddFlashcardButton } from './AddFlashcardButton';
import { FlagQuestion } from './FlagQuestion';
import { ReadChapterButton } from './ReadChapterButton';
import { ReportQuestion } from './ReportQuestion';
import './QuestionCard.css';

interface QuestionCardProps {
  question: GeneratedQuestion;
  onAnswer: (result: AnswerResult) => void;
  showRationale?: boolean;
  allowFlag?: boolean;
  /** Asked after a miss: what to say about the question being saved, where it is. */
  missNote?: (question: GeneratedQuestion) => string | undefined;
  /** Adds a quiet Skip beside Submit Answer. */
  onSkip?: () => void;
  /** Lets Voice answer the card. */
  voiceRef?: Ref<QuestionCardHandle>;
  /** Review's layout: what the question is, in one quiet line, then small actions. */
  quietFooter?: boolean;
  /** At the end of the card, once answered. */
  footer?: ReactNode;
}

export interface QuestionCardHandle {
  select: (ids: string[]) => void;
  setDosage: (value: string) => void;
  selection: () => string[];
  dosage: () => string;
  /** Goes up each time the student taps an option or types a dose. */
  taps: () => number;
  /** Submits as missed, whatever is chosen. */
  giveUp: () => void;
  /** False if nothing is chosen. */
  submit: () => boolean;
}

export interface AnswerResult {
  questionId: string;
  correct: boolean;
  /** Set on an answer that counts as correct but is only partly right. */
  partial?: boolean;
  score: number;
  selectedIds: string[];
  ncjmmStep: NCJMMStep;
  topic: string;
  questionType: QuestionType;
  timeTaken: number;
  dosageAnswer?: string;
  gaveUp?: boolean;
}

interface Outcome {
  correct: boolean;
  /** Counted as correct, but a select-all with a wrong or missed option. */
  partial?: boolean;
  gaveUp?: boolean;
  note?: string;
}

/** "1 right, 1 wrong, 2 missed." for a select-all that isn't perfect; empty otherwise. */
function sataCounts(options: GeneratedQuestion['options'], selectedIds: string[]): string {
  const picked = options.filter((o) => selectedIds.includes(o.id));
  const right = picked.filter((o) => o.isCorrect).length;
  const wrong = picked.length - right;
  const missed = options.filter((o) => o.isCorrect).length - right;
  if (!wrong && !missed) return '';
  const parts = [[right, 'right'], [wrong, 'wrong'], [missed, 'missed']].filter(([n]) => n);
  return `${parts.map(([n, word]) => `${n} ${word}`).join(', ')}.`;
}

export function QuestionCard({ question, onAnswer, showRationale: forceShowRationale, allowFlag, missNote, onSkip, voiceRef, quietFooter, footer }: QuestionCardProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dosageAnswer, setDosageAnswer] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const submitted = outcome !== null;
  const showRationale = submitted || forceShowRationale;
  const resultRef = useRef<HTMLDivElement>(null);
  const [startTime] = useState(Date.now());
  const taps = useRef(0);

  const isSATA = question.type === 'sata';
  const isDosage = question.type === 'dosage';

  // Brings the result into view; "nearest" leaves the page alone when it already is.
  useEffect(() => {
    if (!submitted) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    resultRef.current?.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
  }, [submitted]);

  function handleOptionClick(optionId: string) {
    if (submitted) return;
    taps.current++;

    if (isSATA) {
      setSelectedIds((prev) =>
        prev.includes(optionId) ? prev.filter((id) => id !== optionId) : [...prev, optionId]
      );
    } else {
      setSelectedIds([optionId]);
    }
  }

  function finish(answer: Pick<AnswerResult, 'correct' | 'score' | 'selectedIds' | 'dosageAnswer' | 'gaveUp'>) {
    const partial = answer.correct && isSATA && sataCounts(question.options, answer.selectedIds) !== '';
    setOutcome({
      correct: answer.correct,
      partial,
      gaveUp: answer.gaveUp,
      note: answer.correct ? undefined : missNote?.(question),
    });

    onAnswer({
      questionId: question.id,
      ...answer,
      ...(partial && { partial }),
      ncjmmStep: question.ncjmmStep,
      topic: question.topic,
      questionType: question.type,
      timeTaken: Math.round((Date.now() - startTime) / 1000),
    });
  }

  function handleSubmit() {
    if (submitted) return;

    let correct = false;
    let score = 0;

    if (isDosage && question.calculation) {
      const numAnswer = parseFloat(dosageAnswer);
      correct = questionService.scoreDosage(
        numAnswer,
        question.calculation.correctAnswer,
        question.calculation.tolerance
      );
      score = correct ? 1 : 0;
    } else if (isSATA) {
      score = questionService.scoreSATA(selectedIds, question.options);
      correct = score >= 0.8; // 80% threshold for "correct" in SATA
    } else {
      correct = questionService.scoreMC(selectedIds[0], question.options);
      score = correct ? 1 : 0;
    }

    finish({ correct, score, selectedIds, ...(isDosage && { dosageAnswer }) });
  }

  const hasAnswer = isDosage ? !!dosageAnswer : selectedIds.length > 0;

  useImperativeHandle(voiceRef, () => ({
    select(ids) {
      if (submitted) return;
      const known = ids.filter((id) => question.options.some((o) => o.id === id));
      setSelectedIds(isSATA ? known : known.slice(0, 1));
    },
    setDosage(value) {
      if (!submitted) setDosageAnswer(value);
    },
    selection: () => selectedIds,
    dosage: () => dosageAnswer,
    taps: () => taps.current,
    giveUp() {
      if (submitted) return;
      setSelectedIds([]);
      setDosageAnswer('');
      finish({ correct: false, score: 0, selectedIds: [], gaveUp: true });
    },
    submit() {
      if (submitted || !hasAnswer) return false;
      handleSubmit();
      return true;
    },
  }));

  /** The colour and words for an option, once answered. */
  function mark(option: GeneratedQuestion['options'][number]): { state: string; label?: string } {
    const picked = selectedIds.includes(option.id);
    if (!submitted) return { state: picked ? 'selected' : '' };
    if (picked) return option.isCorrect ? { state: 'correct', label: 'You picked' } : { state: 'incorrect', label: 'Wrong pick' };
    if (!option.isCorrect) return { state: '' };
    return isSATA && !outcome.gaveUp ? { state: 'missed', label: 'You missed' } : { state: 'correct', label: 'Right answer' };
  }

  const ncjmmLabel = NCJMM_STEPS.find((s) => s.key === question.ncjmmStep)?.label || question.ncjmmStep;
  const source = question.source
    && `Source: ${question.source}${question.sourceKey !== question.topic ? ` (${question.sourceKey})` : ''}`;
  const addFlashcard = (
    <AddFlashcardButton
      topic={question.topic}
      rationale={question.rationale}
      stem={question.stem}
      source={question.source}
      label={quietFooter ? 'Add to flashcards' : undefined}
    />
  );
  const report = <ReportQuestion topic={question.topic} questionData={{ ...question }} short={quietFooter} />;
  const detail = [
    outcome?.gaveUp ? 'You gave up on this one.' : isSATA && submitted ? sataCounts(question.options, selectedIds) : '',
    outcome?.note,
  ].filter(Boolean).join(' ');

  return (
    <div className="question-card">
      {/* Always present, so that screen readers hear the result arrive. */}
      <div
        ref={resultRef}
        role="status"
        className={outcome ? `question-result ${outcome.partial ? 'partial' : outcome.correct ? 'right' : 'wrong'}` : undefined}
      >
        {outcome && <p className="question-result-title">{outcome.partial ? 'Partially correct' : outcome.correct ? 'Correct' : 'Not quite'}</p>}
        {detail && <p>{detail}</p>}
      </div>

      {/* Topic. The sub-topic can give the answer away, so it waits until after. */}
      <div className="question-topic">{question.topic}{submitted && question.subtopic ? ` \u203A ${question.subtopic}` : ''}</div>

      {/* Question stem */}
      <div className="question-stem">
        <p>{question.stem}</p>
        {isSATA && <p className="sata-instruction">Select all that apply.</p>}
      </div>

      {/* Options */}
      {!isDosage && (
        <div className="question-options">
          {question.options.map((option) => {
            const { state, label } = mark(option);
            return (
              <button
                key={option.id}
                className={`question-option${state ? ` ${state}` : ''}`}
                onClick={() => handleOptionClick(option.id)}
                disabled={submitted}
              >
                <span className="option-letter">{option.id}</span>
                <span className="option-text">{option.text}</span>
                {label && <span className="option-mark">{label}</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* Dosage calculation input */}
      {isDosage && (
        <div className="dosage-input">
          {!submitted && question.calculation?.formula && (
            <button type="button" className="formula-toggle" aria-expanded={formulaOpen} onClick={() => setFormulaOpen(!formulaOpen)}>
              {formulaOpen ? 'Hide formula' : 'Show formula'}
            </button>
          )}
          {(submitted || formulaOpen) && question.calculation?.formula && (
            <p className="dosage-formula">Formula: {question.calculation.formula}</p>
          )}
          <div className="dosage-answer-row">
            <input
              type="number"
              step="any"
              value={dosageAnswer}
              onChange={(e) => {
                taps.current++;
                setDosageAnswer(e.target.value);
              }}
              disabled={submitted}
              placeholder="Enter your answer"
              className="dosage-field"
            />
            {question.calculation && <span className="dosage-unit">{question.calculation.unit}</span>}
          </div>
          {submitted && question.calculation && (
            <p className="dosage-correct">
              Correct answer: {question.calculation.correctAnswer} {question.calculation.unit}
            </p>
          )}
        </div>
      )}

      {/* Submit button */}
      {!submitted && (
        <div className="question-submit">
          <button
            className="submit-btn"
            onClick={handleSubmit}
            disabled={!hasAnswer}
          >
            Submit Answer
          </button>
          {onSkip && (
            <button type="button" className="skip-btn" onClick={onSkip}>Skip</button>
          )}
        </div>
      )}

      {/* The section name can give the answer away, even where the rationale is forced open. */}
      {submitted && (
        <ReadChapterButton
          topic={question.topic}
          subtopic={question.subtopic}
          text={`${question.stem}\n${question.rationale}`}
          source={question.source}
          bare={quietFooter}
        />
      )}

      {/* Rationale */}
      {showRationale && (
        <div className="rationale">
          <h4>Why</h4>
          <p>{question.rationale}</p>
          {!quietFooter && addFlashcard}
        </div>
      )}

      {quietFooter ? (
        submitted && (
          <>
            <p className="question-source">
              {source && <span>{source}</span>}
              <span>{`${QUESTION_TYPE_LABELS[question.type]} \u00B7 ${DIFFICULTY_LABELS[question.difficulty]} \u00B7 ${ncjmmLabel}`}</span>
            </p>
            <div className="question-actions">
              {addFlashcard}
              {report}
            </div>
          </>
        )
      ) : (
        <>
          {/* Source attribution badge */}
          {showRationale && source && (
            <div className="source-attribution">
              <span className="source-badge">{source}</span>
            </div>
          )}

          {/* Badges wait, so that nothing comes before the question. */}
          {submitted && (
            <div className="question-badges">
              <span className="badge badge-type">{QUESTION_TYPE_LABELS[question.type]}</span>
              <span className="badge badge-difficulty">{DIFFICULTY_LABELS[question.difficulty]}</span>
              <span className="badge badge-ncjmm">{ncjmmLabel}</span>
            </div>
          )}

          {allowFlag !== false && <FlagQuestion questionId={question.id} source={question.source} />}

          {report}
        </>
      )}

      {submitted && footer}
    </div>
  );
}
