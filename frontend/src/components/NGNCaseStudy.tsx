import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { NCJMM_STEPS } from '../types/content';
import type { NGNCaseStudy as CaseStudyType, NGNCaseQuestion, NGNQuestionType } from '../types/content';
import {
  HIGHLIGHT_SLOT,
  TREND_SLOT,
  conditionSlot,
  parameterSlot,
  parseNGNQuestion,
  scoreNGNQuestion,
  stepKey,
  weakestSteps,
} from '../services/ngn-scoring';
import type {
  BowTieQuestion,
  ClozeQuestion,
  HighlightSegment,
  HighlightTableQuestion,
  HighlightTextQuestion,
  MatrixQuestion,
  NGNAnswers,
  StepScore,
  TrendQuestion,
} from '../services/ngn-scoring';
import { formatScore } from '../services/format-score';
import { AddFlashcardButton } from './AddFlashcardButton';
import { ReadChapterButton } from './ReadChapterButton';
import { ReportQuestion } from './ReportQuestion';
import './NGNCaseStudy.css';

const TYPE_LABELS: Record<NGNQuestionType, string> = {
  matrix_multiple_choice: 'Matrix',
  matrix_multiple_response: 'Matrix',
  multiple_response_grouping: 'Grouping',
  cloze_drop_down: 'Drop-down',
  drop_down_cloze: 'Drop-down',
  drop_down_rationale: 'Drop-down',
  drop_down_table: 'Drop-down table',
  drag_and_drop_cloze: 'Drag and drop',
  drag_and_drop_rationale: 'Drag and drop',
  enhanced_hot_spot: 'Hot spot',
  highlight_text: 'Highlight text',
  highlight_table: 'Highlight table',
  bow_tie: 'Bow-tie',
  trend: 'Trend',
};

type CaseView = 'chart' | 'question';

interface NGNCaseStudyProps {
  caseStudy: CaseStudyType;
  /** Called as each question is submitted, so a case left halfway keeps what was answered. */
  onAnswer: (result: CaseQuestionResult) => void;
  /** Adds a button to the results for moving on to another case. */
  onStartAnother?: () => void;
}

export interface CaseQuestionResult {
  questionId: string;
  /** False when the question couldn't be scored; score and maxScore are then 0. */
  scored: boolean;
  score: number;
  maxScore: number;
  ncjmmStep: string;
}

export function NGNCaseStudyComponent({ caseStudy, onAnswer, onStartAnother }: NGNCaseStudyProps) {
  const [activeTab, setActiveTab] = useState(caseStudy.tabs[0]?.id || '');
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [results, setResults] = useState<CaseQuestionResult[]>([]);
  const [showSummary, setShowSummary] = useState(false);
  // Which half of the case a phone shows; wider screens show both.
  const [view, setView] = useState<CaseView>('chart');
  const scrollRef = useRef<Record<CaseView, number>>({ chart: 0, question: 0 });
  const moveRef = useRef<{ top: number; focusQuestion: boolean } | null>(null);
  const counterRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  // Other parts of the app can hide things that would get in the way of answering.
  useEffect(() => {
    if (showSummary) return;
    const root = document.documentElement;
    root.classList.add('case-in-progress');
    return () => root.classList.remove('case-in-progress');
  }, [showSummary]);

  // Runs once the new view is on screen, because a hidden element can't take focus.
  useEffect(() => {
    const move = moveRef.current;
    moveRef.current = null;
    if (!move) return;
    window.scrollTo(0, move.top);
    if (move.focusQuestion) counterRef.current?.focus({ preventScroll: true });
  }, [view]);

  // The submit button is gone with the old question, so focus moves to what replaced it.
  useEffect(() => {
    if (currentQuestion === 0 && !showSummary) return;
    const target = showSummary ? resultsRef.current : counterRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.();
  }, [currentQuestion, showSummary]);

  function showView(next: CaseView, focusQuestion = false) {
    if (next === view) return;
    scrollRef.current[view] = window.scrollY;
    // "Go to question" starts at the top; the switch returns to where the student was.
    moveRef.current = { top: focusQuestion ? 0 : scrollRef.current[next], focusQuestion };
    setView(next);
  }

  const tab = caseStudy.tabs.find((t) => t.id === activeTab);
  const question = caseStudy.questions[currentQuestion];

  const safetyWarning = !caseStudy.safetyValidated && (
    <div className="safety-warning">This case study has not been safety-validated. Content may contain inaccuracies.</div>
  );

  function reportData(q: NGNCaseQuestion) {
    const { scenario, title: caseTitle, tabs } = caseStudy;
    // A report needs a stem, and the prompt can be blank.
    const stem = [q.prompt, q.data?.question, q.data?.text].find(
      (s): s is string => typeof s === 'string' && s.trim() !== '',
    ) ?? caseTitle;
    return { ...q, stem, scenario, caseTitle, tabs };
  }

  function handleQuestionComplete(result: CaseQuestionResult) {
    onAnswer(result);
    setResults([...results, result]);

    if (currentQuestion < caseStudy.questions.length - 1) {
      scrollRef.current.question = 0;
      setView('question');
      setCurrentQuestion((prev) => prev + 1);
    } else {
      setShowSummary(true);
    }
  }

  if (showSummary) {
    const totalScore = results.reduce((sum, r) => sum + r.score, 0);
    const maxTotal = results.reduce((sum, r) => sum + r.maxScore, 0);
    const weakest = weakestSteps(results);
    return (
      <div className="ngn-case-study">
        <h2 ref={resultsRef} tabIndex={-1}>{caseStudy.title} — Results</h2>
        <div className="case-summary">
          <div className="summary-score">
            {maxTotal > 0
              ? `${totalScore} / ${maxTotal} (${Math.round((totalScore / maxTotal) * 100)}%)`
              : 'No scored questions'}
          </div>
          {weakest.length > 0 && <WeakestSteps steps={weakest} />}
          <ReadChapterButton subtopic={caseStudy.topic} />
          {results.map((r, i) => {
            const isWeakest = r.scored && weakest.some((w) => w.step === stepKey(r.ncjmmStep));
            const { type } = caseStudy.questions[i];
            return (
              <div key={i} className={`summary-question${isWeakest ? ' weakest' : ''}`}>
                <div className="summary-row">
                  <span>Question {i + 1}</span>
                  <span className="summary-type">{TYPE_LABELS[type] ?? String(type).replace(/_/g, ' ')}</span>
                  <span>{r.scored ? `${r.score}/${r.maxScore}` : 'Not scored'}</span>
                  <span className="badge badge-ncjmm">{r.ncjmmStep.replace(/_/g, ' ')}</span>
                  {isWeakest && <span className="summary-weakest">Weakest step</span>}
                </div>
                <p className="summary-rationale">{caseStudy.questions[i].rationale}</p>
                <AddFlashcardButton
                  topic={caseStudy.topic}
                  rationale={caseStudy.questions[i].rationale}
                  stem={caseStudy.questions[i].prompt}
                  source={caseStudy.source}
                />
                <ReportQuestion topic={caseStudy.topic} questionData={reportData(caseStudy.questions[i])} />
              </div>
            );
          })}
        </div>
        {safetyWarning}
        {onStartAnother && (
          <button type="button" className="submit-btn start-another" onClick={onStartAnother}>
            Start Another Case
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="ngn-case-study in-progress" data-view={view}>
      <div className="view-switch" role="group" aria-label="Case view">
        <button type="button" aria-pressed={view === 'chart'} onClick={() => showView('chart')}>
          Patient chart
        </button>
        <button type="button" aria-pressed={view === 'question'} onClick={() => showView('question')}>
          Question
        </button>
      </div>

      <div className="case-header">
        <h2>{caseStudy.title}</h2>
        <div className="case-meta">
          <span className="badge badge-type">NGN Case Study</span>
          <span className="badge badge-ncjmm">{caseStudy.topic}</span>
          <span className="case-source">Source: {caseStudy.source}</span>
        </div>
      </div>

      {safetyWarning}

      <div className="case-chart">
        <div className="case-scenario">
          <p>{caseStudy.scenario}</p>
        </div>

        {/* Tabs */}
        <div className="case-tabs">
          {caseStudy.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`tab-btn${t.id === activeTab ? ' active' : ''}`}
              aria-pressed={t.id === activeTab}
              onClick={() => setActiveTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="tab-content">
          {tab && <pre className="tab-text">{tab.content}</pre>}
        </div>

        <button type="button" className="submit-btn go-to-question" onClick={() => showView('question', true)}>
          Go to question
        </button>
      </div>

      {/* Current question */}
      <div className="case-question-area">
        <div className="question-counter" ref={counterRef} tabIndex={-1}>
          Question {currentQuestion + 1} of {caseStudy.questions.length}
        </div>
        {question && <NGNQuestionRenderer key={currentQuestion} question={question} onComplete={handleQuestionComplete} />}
        {question && <ReportQuestion key={`report-${currentQuestion}`} topic={caseStudy.topic} questionData={reportData(question)} />}
      </div>
    </div>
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
                {known?.label ?? step.replace(/_/g, ' ')} ({formatScore(score)} of {formatScore(maxScore)}{' '}
                {maxScore === 1 ? 'point' : 'points'})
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

function NGNQuestionRenderer({ question, onComplete }: { question: NGNCaseQuestion; onComplete: (r: CaseQuestionResult) => void }) {
  const [answers, setAnswers] = useState<NGNAnswers>({});
  const parsed = useMemo(() => parseNGNQuestion(question), [question]);
  // Also stops the second click of a double-click from submitting the next question blank
  const hasAnswer = Object.values(answers).some((picks) => picks.length > 0);

  function handleSubmit() {
    const result = parsed ? scoreNGNQuestion(parsed, answers) : { score: 0, maxScore: 0 };
    onComplete({
      questionId: question.id,
      scored: parsed !== null,
      ...result,
      ncjmmStep: question.ncjmmStep,
    });
  }

  const inputProps: AnswerProps = {
    answers,
    onSelect: (slot, value) => setAnswers((prev) => ({ ...prev, [slot]: value ? [value] : [] })),
    onToggle: (slot, value) =>
      setAnswers((prev) => {
        const picks = prev[slot] ?? [];
        return {
          ...prev,
          [slot]: picks.includes(value) ? picks.filter((p) => p !== value) : [...picks, value],
        };
      }),
  };

  return (
    <div className="ngn-question">
      <p className="ngn-prompt">{question.prompt}</p>
      <span className="badge badge-ncjmm">{question.ncjmmStep.replace(/_/g, ' ')}</span>

      {parsed?.kind === 'matrix' && <MatrixInput question={parsed} {...inputProps} />}
      {parsed?.kind === 'cloze' && <ClozeInput question={parsed} {...inputProps} />}
      {parsed?.kind === 'highlight_text' && <HighlightTextInput question={parsed} {...inputProps} />}
      {parsed?.kind === 'highlight_table' && <HighlightTableInput question={parsed} {...inputProps} />}
      {parsed?.kind === 'bow_tie' && <BowTieInput question={parsed} {...inputProps} />}
      {parsed?.kind === 'trend' && <TrendInput question={parsed} {...inputProps} />}
      {!parsed && (
        <p className="ngn-unscored">
          This question can't be displayed or scored correctly, so it won't count toward your score.
        </p>
      )}

      <div className="submit-bar">
        <button type="button" className="submit-btn" onClick={handleSubmit} disabled={parsed !== null && !hasAnswer}>
          {parsed ? 'Submit Answer' : 'Skip Question'}
        </button>
      </div>
    </div>
  );
}

interface AnswerProps {
  answers: NGNAnswers;
  /** Sets the only pick in a slot. An empty value clears it. */
  onSelect: (slot: string, value: string) => void;
  /** Adds or removes one of several picks in a slot. */
  onToggle: (slot: string, value: string) => void;
}

function MatrixInput({ question, answers, onSelect, onToggle }: AnswerProps & { question: MatrixQuestion }) {
  return (
    <div className="matrix-container">
      {question.multiple && <p className="ngn-hint">Select all that apply in each row.</p>}
      <table className="matrix-table">
        <thead>
          <tr>
            <th></th>
            {question.columns.map((col) => <th key={col}>{col}</th>)}
          </tr>
        </thead>
        <tbody>
          {question.rows.map((row) => (
            <tr key={row}>
              <td className="row-label">{row}</td>
              {question.columns.map((col) => (
                <td key={col} className="matrix-cell">
                  <label className="matrix-choice">
                    <input
                      type={question.multiple ? 'checkbox' : 'radio'}
                      name={`matrix-${row}`}
                      aria-label={`${row}: ${col}`}
                      checked={answers[row]?.includes(col) ?? false}
                      onChange={() => (question.multiple ? onToggle : onSelect)(row, col)}
                    />
                    <span className="matrix-choice-name">{col}</span>
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function OptionSelect({ id, label, slot, options, answers, onSelect }: Pick<AnswerProps, 'answers' | 'onSelect'> & {
  id?: string;
  label?: string;
  slot: string;
  options: string[];
}) {
  return (
    <select
      id={id}
      aria-label={label}
      value={answers[slot]?.[0] ?? ''}
      onChange={(e) => onSelect(slot, e.target.value)}
    >
      <option value="">Select...</option>
      {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
    </select>
  );
}

function ClozeInput({ question, answers, onSelect }: AnswerProps & { question: ClozeQuestion }) {
  return (
    <div className="cloze-container">
      {question.text && <p className="cloze-text">{question.text}</p>}
      {question.blanks.map((blank) => (
        <div key={blank.id} className="cloze-blank">
          <label htmlFor={`cloze-${blank.id}`}>{blank.id}:</label>
          <OptionSelect
            id={`cloze-${blank.id}`}
            slot={blank.id}
            options={blank.options}
            answers={answers}
            onSelect={onSelect}
          />
        </div>
      ))}
    </div>
  );
}

function HighlightButton({ segment, answers, onToggle }: Pick<AnswerProps, 'answers' | 'onToggle'> & { segment: HighlightSegment }) {
  const highlighted = answers[HIGHLIGHT_SLOT]?.includes(segment.id) ?? false;
  return (
    <button
      type="button"
      className={`highlight-phrase${highlighted ? ' highlighted' : ''}`}
      aria-pressed={highlighted}
      onClick={() => onToggle(HIGHLIGHT_SLOT, segment.id)}
    >
      {segment.text}
    </button>
  );
}

function HighlightTextInput({ question, answers, onToggle }: AnswerProps & { question: HighlightTextQuestion }) {
  return (
    <div className="highlight-container">
      {question.segments.map((segment) => (
        <HighlightButton key={segment.id} segment={segment} answers={answers} onToggle={onToggle} />
      ))}
    </div>
  );
}

/** A table that says so when it is too wide to see all at once. */
function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    // Also fires when a hidden view is shown, which is when the widths first exist.
    const observer = new ResizeObserver(() => setOverflows(box.scrollWidth > box.clientWidth + 1));
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      {overflows && <p className="swipe-hint">Swipe the table to see more</p>}
      {/* Focusable only when it scrolls, so a keyboard can scroll it. */}
      <div
        ref={ref}
        className="matrix-container"
        {...(overflows ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
      >
        {children}
      </div>
    </>
  );
}

function HighlightTableInput({ question, answers, onToggle }: AnswerProps & { question: HighlightTableQuestion }) {
  return (
    <ScrollTable label="Table of findings">
      <table className="matrix-table data-table">
        <thead>
          <tr>{question.columns.map((col, i) => <th key={i}>{col}</th>)}</tr>
        </thead>
        <tbody>
          {question.rows.map((row, i) => (
            <tr key={i}>
              <td className="row-label">{row.label}</td>
              {row.cells.map((cell) => (
                <td key={cell.id}>
                  {cell.text && <HighlightButton segment={cell} answers={answers} onToggle={onToggle} />}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollTable>
  );
}

function BowTieInput({ question, answers, onSelect }: AnswerProps & { question: BowTieQuestion }) {
  const id = useId();
  return (
    <div className="bowtie">
      <p className="ngn-hint">
        For each action the patient needs, choose the condition and what to monitor. Leave the other
        actions blank. Linking an action that isn't needed loses a point.
      </p>
      <div className="bowtie-head" aria-hidden="true">
        <span>Condition</span>
        <span>Action</span>
        <span>Monitor</span>
      </div>
      {question.actions.map((action, i) => (
        <div key={action} className="bowtie-card" role="group" aria-labelledby={`${id}-${i}`}>
          <h3 className="bowtie-action" id={`${id}-${i}`}>{action}</h3>
          {[
            { name: 'Condition', slot: conditionSlot(action), options: question.conditions },
            { name: 'Monitor', slot: parameterSlot(action), options: question.parameters },
          ].map(({ name, slot, options }) => (
            <div key={name} className={`bowtie-field bowtie-${name.toLowerCase()}`}>
              <span className="bowtie-label" aria-hidden="true">{name}</span>
              <OptionSelect
                label={`${name} for ${action}`}
                slot={slot}
                options={options}
                answers={answers}
                onSelect={onSelect}
              />
              {/* A half-width select on a phone cuts long choices off. */}
              {answers[slot]?.[0] && (
                <span className="bowtie-picked" aria-hidden="true">{answers[slot][0]}</span>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function TrendInput({ question, answers, onSelect }: AnswerProps & { question: TrendQuestion }) {
  return (
    <div className="trend">
      <ScrollTable label="Findings over time">
        <table className="matrix-table data-table">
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
      <fieldset className="trend-options">
        <legend>{question.question || 'Select one answer.'}</legend>
        {question.options.map((option) => (
          <label key={option} className="trend-option">
            <input
              type="radio"
              name="trend"
              checked={answers[TREND_SLOT]?.[0] === option}
              onChange={() => onSelect(TREND_SLOT, option)}
            />
            {option}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
