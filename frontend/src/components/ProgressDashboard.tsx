import { useState, useEffect } from 'react';
import { NCJMM_STEPS } from '../types/content';
import type { Progress, ReadinessBand } from '../types';
import { api } from '../services/api';
import { formatScore } from '../services/format-score';
import { logger } from '../services/logger';
import './ProgressDashboard.css';

const BANDS: Record<ReadinessBand, { label: string; color: string }> = {
  Low: { label: 'Low (<60)', color: '#ef4444' },
  Borderline: { label: 'Borderline (60-74)', color: '#f59e0b' },
  High: { label: 'High (75-89)', color: '#22c55e' },
  'Very High': { label: 'Very High (90+)', color: '#059669' },
};

const percent = ({ correct, total }: { correct: number; total: number }) =>
  total > 0 ? Math.round((correct / total) * 100) : 0;

const accuracyColor = (pct: number) => (pct >= 75 ? '#22c55e' : pct >= 60 ? '#f59e0b' : '#ef4444');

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
  if (failed) return <div className="dashboard-empty" role="alert">Could not load your progress. Please try again.</div>;
  if (!progress?.questionsAnswered) return <div className="dashboard-empty">No study data yet. Start answering questions!</div>;

  const { readiness, readinessUnlock: unlock, questionsAnswered, streak, ncjmmSteps, activity } = progress;
  const band = readiness && BANDS[readiness.band];
  const topics = [...progress.topics].sort((a, b) => a.correct / a.total - b.correct / b.total);

  return (
    <div className="progress-dashboard">
      <h2>Progress Dashboard</h2>

      {/* Readiness Score */}
      {readiness && band && (
        <div className="readiness-card" style={{ borderColor: band.color }}>
          <div className="readiness-score" style={{ color: band.color }}>
            {/* Rounding down keeps the number inside its band's range */}
            {Math.floor(readiness.score)}%
          </div>
          <div className="readiness-band">{band.label}</div>
          <p className="readiness-rec">{readiness.recommendation}</p>
        </div>
      )}
      {unlock && (
        <div className="readiness-card" style={{ borderColor: '#cbd5e1' }}>
          <div className="readiness-band">
            Answer {unlock.questionsNeeded} questions across {unlock.topicsNeeded} topics to unlock your Readiness Score.
          </div>
          <p className="readiness-rec">
            {Math.min(unlock.questionsAnswered, unlock.questionsNeeded)} of {unlock.questionsNeeded} questions,{' '}
            {Math.min(unlock.topicsCovered, unlock.topicsNeeded)} of {unlock.topicsNeeded} topics
          </p>
        </div>
      )}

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

      {/* Topic Accuracy */}
      <div className="section">
        <h3>Topic Accuracy</h3>
        <div className="topic-bars">
          {topics.map((t) => {
            const pct = percent(t);
            return (
              <div key={t.topic} className="topic-row">
                <div className="topic-name">{t.topic}</div>
                <div className="topic-bar-container">
                  <div className="topic-bar-fill" style={{ width: `${pct}%`, background: accuracyColor(pct) }} />
                </div>
                <div className="topic-pct">{pct}%</div>
                <div className="topic-count">({formatScore(t.correct)}/{t.total})</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* NCJMM Step Analytics */}
      <div className="section">
        <h3>Clinical Judgment (NCJMM) Steps</h3>
        <div className="ncjmm-grid">
          {ncjmmSteps.map((s) => {
            const pct = percent(s);
            const stepInfo = NCJMM_STEPS.find((info) => info.key === s.step);
            return (
              <div key={s.step} className="ncjmm-card">
                <div className="ncjmm-label">{stepInfo?.label || s.step}</div>
                <div className="ncjmm-pct" style={{ color: accuracyColor(pct) }}>
                  {s.total > 0 ? `${pct}%` : '--'}
                </div>
                <div className="ncjmm-count">{formatScore(s.correct)}/{s.total}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Study Session History */}
      <div className="section">
        <h3>Study Activity (Last 30 Days)</h3>
        <div className="session-chart">
          {activity.map((s) => (
            <div key={s.date} className="session-bar-wrapper">
              <div
                className="session-bar"
                style={{ height: `${Math.min(s.count * 4, 100)}px` }}
                title={`${s.date}: ${s.count} questions`}
              />
              <div className="session-date">{s.date.slice(5)}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
