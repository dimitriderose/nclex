import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { NCJMM_STEPS, PRACTICE_TOPICS } from '../types/content';
import type { FlaggedQuestion, Progress, StudentFlagCategory } from '../types';
import { PracticeByWeek } from './PracticeByWeek';
import { QuestionVolume } from './QuestionVolume';
import { StudyCalendar } from './StudyCalendar';
import { spacedRepetitionService } from '../services/spaced-repetition';
import { api } from '../services/api';
import { formatScore } from '../services/format-score';
import { examCaption } from '../services/dates';
import { logger } from '../services/logger';
import './ProgressDashboard.css';

const percent = ({ correct, total }: { correct: number; total: number }) =>
  total > 0 ? Math.round((correct / total) * 100) : 0;

// Too few answers in a step or topic say little about it.
const MIN_ANSWERS = 10;
const needsWork = (s: { correct: number; total: number }) => s.total >= MIN_ANSWERS && percent(s) < 80;

const practiceTopicPath = (topic: string) => `/?${new URLSearchParams({ topic })}`;

const accuracyColor = (pct: number) => (pct >= 75 ? '#22c55e' : pct >= 60 ? '#f59e0b' : '#ef4444');

const FLAG_ROWS: [StudentFlagCategory, string][] = [
  ['CONFUSED', 'Confused'],
  ['GUESSED', 'Guessed'],
  ['REVIEW', 'Review later'],
];

function FlaggedSummary() {
  const [flags, setFlags] = useState<FlaggedQuestion[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.getFlags()
      .then(setFlags)
      .catch((err) => {
        logger.error('Failed to load flagged questions', { error: String(err) });
        setFailed(true);
      });
  }, []);

  if (!flags && !failed) return null;

  const itemsIn = (category: FlaggedQuestion['category']) =>
    spacedRepetitionService.getDueItems((flags ?? []).filter((f) => f.category === category));
  const rows = FLAG_ROWS.map(([category, label]) => {
    const items = itemsIn(category);
    return { label, total: items.length, due: items.filter((i) => i.dueToday).length };
  });
  const cards = itemsIn('FLASHCARD');
  const empty = cards.length === 0 && rows.every((r) => r.total === 0);

  return (
    <section className="section flagged-summary" aria-labelledby="flagged-summary-title">
      <h3 id="flagged-summary-title">Flagged Questions</h3>
      {failed ? (
        <p role="alert">Could not load your flagged questions.</p>
      ) : empty ? (
        <p>No flagged questions yet. Flag questions while drilling to build your review queue.</p>
      ) : (
        <>
          <ul>
            {rows.map((r) => (
              <li key={r.label}>{r.label}: {r.total} ({r.due} due for review)</li>
            ))}
            <li>Flashcards due: {cards.filter((i) => i.dueToday).length}</li>
          </ul>
          <Link to="/review" className="flagged-start">Start review session</Link>
        </>
      )}
    </section>
  );
}

export function ProgressDashboard() {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    api.getProgress()
      .then(setProgress)
      .catch((err) => {
        logger.error('Failed to load progress', { error: String(err) });
        setFailed(true);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="dashboard-loading">Loading progress...</div>;
  if (failed || !progress) return <div className="dashboard-empty" role="alert">Could not load your progress. Please try again.</div>;
  const { questionsAnswered, streak, ncjmmSteps, activity, today } = progress;
  // The backend deploys separately, so an older one can briefly answer without these fields.
  const exam = today && progress.examDate && <p>{examCaption(today, progress.examDate)}</p>;
  const weekly = today && activity.every((a) => a.correct !== undefined) && <PracticeByWeek activity={activity} today={today} />;
  const calendar = today && <StudyCalendar activity={activity} today={today} streak={streak} />;

  if (!questionsAnswered) {
    return (
      <div className="progress-dashboard">
        <div className="dashboard-empty">
          No study data yet. Start answering questions!
          {exam}
        </div>
        {weekly}
        {calendar}
        <FlaggedSummary />
      </div>
    );
  }

  const topics = [...progress.topics].sort((a, b) => a.correct / a.total - b.correct / b.total);
  const right = topics.reduce((sum, t) => sum + t.correct, 0);
  const answered = topics.reduce((sum, t) => sum + t.total, 0);
  const toWorkOn = topics.filter(needsWork).slice(0, 3);
  const focusStep = ncjmmSteps
    .filter((s) => needsWork(s) && NCJMM_STEPS.some((info) => info.key === s.step))
    .sort((a, b) => a.correct / a.total - b.correct / b.total)[0];

  return (
    <div className="progress-dashboard">
      <h2>Progress Dashboard</h2>

      <div className="practice-summary">
        <h3>Your practice so far</h3>
        <div className="practice-total">{formatScore(right)} of {answered} right</div>
        {toWorkOn.length > 0 ? (
          <>
            <p>Topics to work on:</p>
            <ul>
              {toWorkOn.map((t) => {
                const line = `${t.topic} (${formatScore(t.correct)} of ${t.total} right)`;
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
        {exam}
      </div>

      {weekly}

      {/* Quick stats */}
      <div className="stats-row">
        <div className="stat-card">
          <div className="stat-value">{questionsAnswered}</div>
          <div className="stat-label">Questions Answered</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{streak}</div>
          <div className="stat-label">Day Streak</div>
        </div>
        <div className="stat-card">
          <div className="stat-value">{topics.length}</div>
          <div className="stat-label">Topics Covered</div>
        </div>
      </div>

      <QuestionVolume progress={progress} />

      {/* Topic Accuracy */}
      <div className="section">
        <h3>Topic Accuracy</h3>
        <div className="topic-bars">
          {topics.map((t, i) => {
            const pct = percent(t);
            const row = (
              <>
                <div className="topic-name">{t.topic}</div>
                <div className="topic-bar-container">
                  <div className="topic-bar-fill" style={{ width: `${pct}%`, background: accuracyColor(pct) }} />
                </div>
                <div className="topic-pct" id={`topic-pct-${i}`}>{pct}%</div>
                <div className="topic-count" id={`topic-count-${i}`}>({formatScore(t.correct)}/{t.total})</div>
              </>
            );
            return PRACTICE_TOPICS.includes(t.topic) ? (
              <Link
                key={t.topic}
                className="topic-row practice-link"
                to={practiceTopicPath(t.topic)}
                aria-label={`Practice ${t.topic}`}
                aria-describedby={`topic-pct-${i} topic-count-${i}`}
              >
                {row}
              </Link>
            ) : (
              <div key={t.topic} className="topic-row">{row}</div>
            );
          })}
        </div>
      </div>

      {/* NCJMM Step Analytics */}
      <div className="section">
        <h3>Clinical Judgment (NCJMM) Steps</h3>
        {focusStep && (
          <p className="focus-callout">
            Focus area: {NCJMM_STEPS.find((info) => info.key === focusStep.step)?.label} ({percent(focusStep)}%){' '}
            <Link to={`/?step=${focusStep.step}`}>Practice this step</Link>
          </p>
        )}
        <div className="ncjmm-grid">
          {ncjmmSteps.map((s) => {
            const pct = percent(s);
            const stepInfo = NCJMM_STEPS.find((info) => info.key === s.step);
            const card = (
              <>
                <div className="ncjmm-label">{stepInfo?.label || s.step}</div>
                <div className="ncjmm-pct" id={`step-pct-${s.step}`} style={{ color: accuracyColor(pct) }}>
                  {s.total > 0 ? `${pct}%` : '--'}
                </div>
                <div className="ncjmm-count" id={`step-count-${s.step}`}>{formatScore(s.correct)}/{s.total}</div>
              </>
            );
            return stepInfo ? (
              <Link
                key={s.step}
                className="ncjmm-card practice-link"
                to={`/?step=${s.step}`}
                aria-label={`Practice ${stepInfo.label}`}
                aria-describedby={`step-pct-${s.step} step-count-${s.step}`}
              >
                {card}
              </Link>
            ) : (
              <div key={s.step} className="ncjmm-card">{card}</div>
            );
          })}
        </div>
      </div>

      <FlaggedSummary />

      {calendar}
    </div>
  );
}
