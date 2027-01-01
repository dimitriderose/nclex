import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { NCJMM_STEPS, PRACTICE_TOPICS } from '../types/content';
import type { FlaggedQuestion, Progress, StudentFlagCategory } from '../types';
import { PracticeByWeek } from './PracticeByWeek';
import { QuestionVolume } from './QuestionVolume';
import { StudyCalendar } from './StudyCalendar';
import { Fold } from './Fold';
import { NotLoaded } from './NotLoaded';
import { useProblem } from '../hooks/useProblem';
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect';
import { connectionLoss } from '../services/connection';
import { waitBriefly } from '../services/answer-saves';
import { syncQueue } from '../services/sync-queue';
import { getStudyDataUser } from '../services/user-study-data';
import { spacedRepetitionService } from '../services/spaced-repetition';
import { api } from '../services/api';
import { formatScore } from '../services/format-score';
import { examCaption } from '../services/dates';
import { logger } from '../services/logger';
import './ProgressDashboard.css';

type Score = { correct: number; total: number };

const percent = ({ correct, total }: Score) => (total > 0 ? Math.round((correct / total) * 100) : 0);

const share = ({ correct, total }: Score) => (total > 0 ? correct / total : Infinity);

const rightOf = ({ correct, total }: Score) => `${formatScore(correct)} of ${total} right`;

// Too few answers in a step or topic say little about it.
const MIN_ANSWERS = 10;
const needsWork = (s: Score) => s.total >= MIN_ANSWERS && percent(s) < 80;

const practiceTopicPath = (topic: string) => `/?${new URLSearchParams({ topic })}`;

// With too few answers a bar is neutral. The count beside it says what the colour does.
const barColor = (s: Score) => {
  if (s.total < MIN_ANSWERS) return '#64748b';
  const pct = percent(s);
  return pct >= 75 ? '#16a34a' : pct >= 60 ? '#d97706' : '#dc2626';
};

interface ScoreRowProps {
  name: string;
  score: Score;
  countId: string;
  /** Where to practice it, if it can be. */
  to?: string;
}

function ScoreRow({ name, score, countId, to }: ScoreRowProps) {
  const row = (
    <>
      <div className="topic-name">{name}</div>
      <div className="topic-bar-container" aria-hidden="true">
        <div className="topic-bar-fill" style={{ width: `${percent(score)}%`, background: barColor(score) }} />
      </div>
      <div className={`topic-count${score.total ? '' : ' none'}`} id={countId}>
        {score.total ? rightOf(score) : 'Not practiced yet'}
      </div>
    </>
  );
  return to ? (
    <Link className="topic-row practice-link" to={to} aria-label={`Practice ${name}`} aria-describedby={countId}>
      {row}
    </Link>
  ) : (
    <div className="topic-row">{row}</div>
  );
}

const FLAG_ROWS: [StudentFlagCategory, string][] = [
  ['CONFUSED', 'Confused'],
  ['GUESSED', 'Guessed'],
  ['REVIEW', 'Review later'],
];

function FlaggedSummary() {
  const [flags, setFlags] = useState<FlaggedQuestion[] | null>(null);
  const [problem, setProblem, lost] = useProblem();
  // Also when it is no longer said: the fold still has nothing to show.
  const failed = !!problem || lost;

  const load = useCallback(() => {
    api.getFlags().then(
      (loaded) => {
        setFlags(loaded);
        setProblem('');
      },
      (err) => {
        logger.error('Failed to load flagged questions', { error: String(err) });
        setProblem('Could not load', err);
      },
    );
  }, [setProblem]);
  useEffect(load, [load]);
  useReloadOnReconnect(lost, load);

  if (!flags && !failed) return null;

  const itemsIn = (category: FlaggedQuestion['category']) =>
    spacedRepetitionService.getDueItems((flags ?? []).filter((f) => f.category === category));
  const rows = FLAG_ROWS.map(([category, label]) => {
    const items = itemsIn(category);
    return { label, total: items.length, due: items.filter((i) => i.dueToday).length };
  });
  const cards = itemsIn('FLASHCARD');
  const cardsDue = cards.filter((i) => i.dueToday).length;
  const due = rows.reduce((sum, r) => sum + r.due, cardsDue);
  const empty = cards.length === 0 && rows.every((r) => r.total === 0);
  const line = failed ? (
    <span className="fold-failed" role="alert">Could not load</span>
  ) : empty ? 'None yet' : `${due} due`;

  return (
    <Fold title="Flagged questions" line={line} className="flagged-summary">
      {failed ? (
        <p>Could not load your flagged questions.</p>
      ) : empty ? (
        <p>No flagged questions yet. Flag questions while drilling to build your review queue.</p>
      ) : (
        <>
          <ul>
            {rows.map((r) => (
              <li key={r.label}>{r.label}: {r.total} ({r.due} due for review)</li>
            ))}
            <li>Flashcards due: {cardsDue}</li>
          </ul>
          <Link to="/review" className="flagged-start">Start review session</Link>
        </>
      )}
    </Fold>
  );
}

export function ProgressDashboard() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ lost: ReturnType<typeof connectionLoss> } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    // Answers on their way count too, though a slow send must not hold the page up.
    await waitBriefly(syncQueue.settled(getStudyDataUser()));
    try {
      setProgress(await api.getProgress());
      setFailure(null);
    } catch (err) {
      logger.error('Failed to load progress', { error: String(err) });
      setFailure({ lost: connectionLoss(err) });
    }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useReloadOnReconnect(failure?.lost, load);

  if (loading) return <div className="dashboard-loading">Loading progress...</div>;
  if (failure?.lost) return <NotLoaded what="progress" lost={failure.lost} onRetry={load} />;
  if (failure || !progress) return <div className="dashboard-empty" role="alert">Could not load your progress. Please try again.</div>;
  const { questionsAnswered, streak, ncjmmSteps, activity, today } = progress;
  // The backend deploys separately, so an older one can briefly answer without these fields.
  const exam = today && progress.examDate && <p>{examCaption(today, progress.examDate)}</p>;

  if (!questionsAnswered) {
    return (
      <div className="progress-dashboard">
        <div className="dashboard-empty">
          No study data yet. Start answering questions!
          {exam}
        </div>
        <FlaggedSummary />
      </div>
    );
  }

  // Unpracticed topics go last.
  const topics = [...progress.topics].sort((a, b) => (share(a) === share(b) ? 0 : share(a) - share(b)));
  const right = topics.reduce((sum, t) => sum + t.correct, 0);
  const answered = topics.reduce((sum, t) => sum + t.total, 0);
  const toWorkOn = topics.filter(needsWork).slice(0, 3);
  const focusStep = ncjmmSteps
    .filter((s) => needsWork(s) && NCJMM_STEPS.some((info) => info.key === s.step))
    .sort((a, b) => share(a) - share(b))[0];
  const stepLabel = (step: string) => NCJMM_STEPS.find((info) => info.key === step)?.label;

  return (
    <div className="progress-dashboard">
      <h2>Progress Dashboard</h2>

      <div className="practice-summary">
        <h3>Your practice so far</h3>
        <div className="practice-total">{formatScore(right)} of {answered} right</div>
        {streak > 0 && <p className="practice-streak">{streak}-day streak</p>}
        {exam}
        {toWorkOn.length > 0 ? (
          <>
            <p>Topics to work on:</p>
            <ul>
              {toWorkOn.map((t) => {
                const line = `${t.topic} (${rightOf(t)})`;
                return (
                  <li key={t.topic}>
                    {PRACTICE_TOPICS.includes(t.topic) ? (
                      <Link to={practiceTopicPath(t.topic)} aria-label={`Practice ${line}`}>{line}</Link>
                    ) : line}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p>
            Topics to work on:{' '}
            {topics.some((t) => t.total >= MIN_ANSWERS) ? 'none stand out right now' : 'Not enough questions yet'}
          </p>
        )}
      </div>

      <section className="section" aria-labelledby="topics-title">
        <h3 id="topics-title">Your topics</h3>
        <div className="topic-bars">
          {topics.map((t, i) => (
            <ScoreRow
              key={t.topic}
              name={t.topic}
              score={t}
              countId={`topic-count-${i}`}
              to={PRACTICE_TOPICS.includes(t.topic) ? practiceTopicPath(t.topic) : undefined}
            />
          ))}
        </div>
      </section>

      {today && activity.every((a) => a.correct !== undefined) && <PracticeByWeek activity={activity} today={today} />}

      <QuestionVolume progress={progress} />

      <Fold title="Clinical judgment steps" line={focusStep && `Focus: ${stepLabel(focusStep.step)}`}>
        {focusStep && (
          <p className="focus-callout">
            Focus area: {stepLabel(focusStep.step)} ({rightOf(focusStep)}){' '}
            <Link to={`/?step=${focusStep.step}`}>Practice this step</Link>
          </p>
        )}
        <div className="topic-bars">
          {ncjmmSteps.map((s) => (
            <ScoreRow
              key={s.step}
              name={stepLabel(s.step) ?? s.step}
              score={s}
              countId={`step-count-${s.step}`}
              to={stepLabel(s.step) ? `/?step=${s.step}` : undefined}
            />
          ))}
        </div>
      </Fold>

      <FlaggedSummary />

      {today && <StudyCalendar activity={activity} today={today} streak={streak} />}
    </div>
  );
}
