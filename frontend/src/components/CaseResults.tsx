import { useId, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { Link } from 'react-router-dom';
import { NCJMM_STEPS } from '../types/content';
import type { NGNCaseStudy, NGNCaseQuestion } from '../types/content';
import {
  HIGHLIGHT_SLOT,
  TREND_SLOT,
  conditionSlot,
  markNGNQuestion,
  parameterSlot,
  parseNGNQuestion,
  stepKey,
  weakestSteps,
} from '../services/ngn-scoring';
import type {
  BowTieQuestion,
  ClozeQuestion,
  HighlightSegment,
  HighlightTableQuestion,
  MarkedSlot,
  MatrixQuestion,
  NGNMarking,
  ParsedNGNQuestion,
  StepScore,
  TrendQuestion,
} from '../services/ngn-scoring';
import { formatScore } from '../services/format-score';
import { AddFlashcardButton } from './AddFlashcardButton';
import { AnswerMark, answerRowClass } from './AnswerMark';
import type { AnswerMarkKind } from './AnswerMark';
import type { CaseQuestionResult } from './NGNCaseStudy';
import { ReadChapterButton } from './ReadChapterButton';
import { ReportQuestion } from './ReportQuestion';
import { ScrollTable } from './ScrollTable';
import { StudyIcon } from './StudyIcons';

interface CaseResultsProps {
  caseStudy: NGNCaseStudy;
  results: CaseQuestionResult[];
  headingRef: RefObject<HTMLHeadingElement>;
  reportData: (q: NGNCaseQuestion) => Parameters<typeof ReportQuestion>[0]['questionData'];
}

const points = (score: number, maxScore: number) =>
  `${formatScore(score)} of ${formatScore(maxScore)} ${maxScore === 1 ? 'point' : 'points'}`;

/** What was asked, what the student did, what was right and why, question by question. */
export function CaseResults({ caseStudy, results, headingRef, reportData }: CaseResultsProps) {
  const totalScore = results.reduce((sum, r) => sum + r.score, 0);
  const maxTotal = results.reduce((sum, r) => sum + r.maxScore, 0);
  const weakest = weakestSteps(results);
  return (
    <>
      <h2 ref={headingRef} tabIndex={-1} className="results-title">{caseStudy.title}: Results</h2>
      <div className="case-summary">
        <p className="summary-score">{maxTotal > 0 ? points(totalScore, maxTotal) : 'No scored questions'}</p>
        {weakest.length > 0 && <WeakestSteps steps={weakest} />}
        <ReadChapterButton subtopic={caseStudy.topic} />
        {results.map((result, i) => (
          <ResultQuestion
            key={i}
            number={i + 1}
            result={result}
            question={caseStudy.questions[i]}
            isWeakest={result.scored && weakest.some((w) => w.step === stepKey(result.ncjmmStep))}
          >
            <div className="result-actions">
              {result.scored && (
                <AddFlashcardButton
                  topic={caseStudy.topic}
                  rationale={caseStudy.questions[i].rationale}
                  stem={caseStudy.questions[i].prompt}
                  source={caseStudy.source}
                />
              )}
              <ReportQuestion topic={caseStudy.topic} questionData={reportData(caseStudy.questions[i])} />
            </div>
          </ResultQuestion>
        ))}
      </div>
    </>
  );
}

function WeakestSteps({ steps }: { steps: StepScore[] }) {
  const id = useId();
  const tied = steps.length > 1;
  return (
    <div className="weakest-steps">
      {tied && <p className="weakest-heading">Weakest steps</p>}
      <ul>
        {steps.map(({ step, score, maxScore }) => {
          const known = NCJMM_STEPS.find((s) => s.key === step);
          return (
            <li key={step}>
              <span id={`${id}-${step}`} className="weakest-name">
                {tied ? '' : 'Weakest step: '}
                {known?.label ?? step.replace(/_/g, ' ')} ({points(score, maxScore)})
              </span>
              {known && (
                <Link to={`/?step=${step}`} aria-describedby={`${id}-${step}`}>Practice this step</Link>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ResultQuestion({ number, result, question, isWeakest, children }: {
  number: number;
  result: CaseQuestionResult;
  question: NGNCaseQuestion;
  isWeakest: boolean;
  /** The buttons under the explanation. */
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // The same reading of the question that scored it.
  const parsed = result.scored ? parseNGNQuestion(question) : null;
  const marking = parsed && markNGNQuestion(parsed, result.answers);
  // Nothing to learn from a question with every point, so it starts as one row.
  const full = result.scored && result.maxScore > 0 && result.score === result.maxScore;
  const title = result.scored ? `Question ${number} · ${points(result.score, result.maxScore)}` : `Question ${number}`;

  return (
    <section className={`summary-question${isWeakest ? ' weakest' : ''}`} aria-labelledby={id}>
      <h3 id={id} className="result-heading">
        {full ? (
          <button
            type="button"
            className="result-fold"
            aria-expanded={open}
            aria-controls={`${id}-body`}
            onClick={() => setOpen(!open)}
          >
            <span>{title}</span>
            <span className={`result-fold-toggle${open ? ' open' : ''}`}>
              {open ? 'Hide' : 'Show'}
              <StudyIcon name="down" size={18} />
            </span>
          </button>
        ) : (
          title
        )}
      </h3>
      <div id={`${id}-body`} hidden={full && !open}>
        {parsed && marking ? (
          <>
            <p className="result-step">
              <span className="badge badge-ncjmm">{result.ncjmmStep.replace(/_/g, ' ')}</span>
              {isWeakest && <span className="summary-weakest">Weakest step</span>}
            </p>
            <p className="result-prompt">
              {parsed.kind === 'cloze' ? withBlanks(question.prompt, marking, blankOrder(parsed, question.prompt)) : question.prompt}
            </p>
            <Answers question={parsed} prompt={question.prompt} marking={marking} />
            {question.rationale?.trim() && (
              <div className="result-why">
                <h4>Why</h4>
                <p className="summary-rationale">{question.rationale}</p>
              </div>
            )}
          </>
        ) : (
          <p className="ngn-unscored">This question couldn't be scored.</p>
        )}
        {children}
      </div>
    </section>
  );
}

function Answers({ question, prompt, marking }: { question: ParsedNGNQuestion; prompt: string; marking: NGNMarking }) {
  switch (question.kind) {
    case 'matrix':
      return <MatrixAnswers question={question} marking={marking} />;
    case 'cloze':
      return <ClozeAnswers question={question} prompt={prompt} marking={marking} />;
    case 'highlight_text':
      return (
        <>
          {!marking.slots[HIGHLIGHT_SLOT].answered && <NoAnswer />}
          <div className="result-passage">
            {question.segments.map((segment) => (
              <Segment key={segment.id} segment={segment} slot={marking.slots[HIGHLIGHT_SLOT]} />
            ))}
          </div>
        </>
      );
    case 'highlight_table':
      return <TableAnswers question={question} slot={marking.slots[HIGHLIGHT_SLOT]} />;
    case 'bow_tie':
      return <BowTieAnswers question={question} marking={marking} />;
    case 'trend':
      return <TrendAnswers question={question} slot={marking.slots[TREND_SLOT]} />;
  }
}

function Pick({ mark, children }: { mark?: AnswerMarkKind; children: ReactNode }) {
  return (
    <div className={`answer-pick ${answerRowClass(mark)}`}>
      {mark && <AnswerMark kind={mark} />}
      <span>{children}</span>
    </div>
  );
}

function NoAnswer() {
  return (
    <div className="answer-pick answer-none">
      <span className="answer-mark">
        <span aria-hidden="true">— </span>No answer
      </span>
    </div>
  );
}

/** One slot: what was picked there, then the right choice if it was left out. */
function SlotAnswers({ slot, text = (value) => value }: { slot: MarkedSlot; text?: (value: string) => string }) {
  return (
    <>
      {!slot.answered && slot.choices.length > 0 && <NoAnswer />}
      {!slot.answered && slot.choices.length === 0 && <p className="result-note">Nothing to pick here</p>}
      {slot.choices.map((choice) => (
        <Pick key={choice.value} mark={choice.mark}>{text(choice.value)}</Pick>
      ))}
    </>
  );
}

function MatrixAnswers({ question, marking }: { question: MatrixQuestion; marking: NGNMarking }) {
  return (
    <>
      {question.rows.map((row) => (
        <div key={row} className="result-card">
          <h4>{row}</h4>
          <SlotAnswers slot={marking.slots[row]} />
        </div>
      ))}
    </>
  );
}

/** Blank ids in the order the student reads them. */
function blankOrder(question: ClozeQuestion, prompt: string): string[] {
  const shown = `${question.text}\n${prompt}`.toLowerCase();
  const at = (id: string) => shown.indexOf(`[${id.toLowerCase()}]`);
  return question.blanks.map((b) => b.id).sort((a, b) => at(a) - at(b));
}

/** Puts a numbered blank, holding the student's pick, where each [ID] marker stands. */
function withBlanks(text: string, marking: NGNMarking, numbers: string[]): ReactNode {
  return text.split(/(\[[^\]]+\])/).map((part, i) => {
    const id = numbers.find((b) => part.toLowerCase() === `[${b.toLowerCase()}]`);
    if (id === undefined) return part;
    const slot = marking.slots[id];
    const pick = slot.answered ? slot.choices[0] : undefined;
    return (
      <span key={i} className={`result-blank ${pick ? answerRowClass(pick.mark) : 'answer-none'}`}>
        <span className="sr-only">Blank </span>
        <span className="result-blank-number">{numbers.indexOf(id) + 1}</span>{' '}
        {pick ? pick.value : <><span aria-hidden="true">______</span><span className="sr-only">no answer</span></>}
      </span>
    );
  });
}

function ClozeAnswers({ question, prompt, marking }: { question: ClozeQuestion; prompt: string; marking: NGNMarking }) {
  // The markers are usually in the text, and now and then in the prompt.
  const order = blankOrder(question, prompt);
  return (
    <>
      {question.text && <p className="result-sentence">{withBlanks(question.text, marking, order)}</p>}
      {order.map((id, i) => (
        <div key={id} className="result-card">
          <h4>Blank {i + 1}</h4>
          <SlotAnswers slot={marking.slots[id]} />
        </div>
      ))}
    </>
  );
}

function Segment({ segment, slot }: { segment: HighlightSegment; slot: MarkedSlot }) {
  const mark = slot.choices.find((c) => c.value === segment.id)?.mark;
  return <Pick mark={mark}>{segment.text}</Pick>;
}

function TableAnswers({ question, slot }: { question: HighlightTableQuestion; slot: MarkedSlot }) {
  return (
    <>
      {!slot.answered && <NoAnswer />}
      <ScrollTable label="Table of findings">
        <table className="matrix-table data-table result-table">
          <thead>
            <tr>{question.columns.map((col, i) => <th key={i}>{col}</th>)}</tr>
          </thead>
          <tbody>
            {question.rows.map((row, i) => (
              <tr key={i}>
                <td className="row-label">{row.label}</td>
                {row.cells.map((cell) => (
                  <td key={cell.id}>{cell.text && <Segment segment={cell} slot={slot} />}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
    </>
  );
}

function BowTieAnswers({ question, marking }: { question: BowTieQuestion; marking: NGNMarking }) {
  return (
    <>
      {question.actions.map((action) => {
        if (question.links[action]) {
          return (
            <div key={action} className="result-card">
              <h4>{action}</h4>
              <p className="result-label">Condition</p>
              <SlotAnswers slot={marking.slots[conditionSlot(action)]} />
              <p className="result-label">Monitor</p>
              <SlotAnswers slot={marking.slots[parameterSlot(action)]} />
            </div>
          );
        }
        const link = marking.unneeded.find((u) => u.action === action);
        return link ? (
          <div key={action} className="result-card">
            <h4>{action}</h4>
            <p className="answer-mark answer-mark-wrong">
              <StudyIcon name="close" size={14} />
              Not needed: 1 point off
            </p>
            <p className="result-label">You linked</p>
            <Pick mark="wrong">{[link.condition, link.parameter].filter(Boolean).join(' · ')}</Pick>
          </div>
        ) : null;
      })}
    </>
  );
}

function TrendAnswers({ question, slot }: { question: TrendQuestion; slot: MarkedSlot }) {
  return (
    <>
      <ScrollTable label="Findings over time">
        <table className="matrix-table data-table result-table">
          <thead>
            <tr>
              <th></th>
              {question.times.map((time, i) => <th key={i}>{time}</th>)}
            </tr>
          </thead>
          <tbody>
            {question.measures.map((measure) => (
              <tr key={measure.name}>
                <td className="row-label">{measure.name}</td>
                {measure.values.map((value, i) => <td key={i}>{value}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollTable>
      <p className="result-question">{question.question || 'Select one answer.'}</p>
      {!slot.answered && <NoAnswer />}
      {question.options.map((option) => (
        <Pick key={option} mark={slot.choices.find((c) => c.value === option)?.mark}>{option}</Pick>
      ))}
    </>
  );
}
