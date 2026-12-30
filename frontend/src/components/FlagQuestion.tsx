import { useEffect, useRef, useState } from 'react';
import { api } from '../services/api';
import { patchReviewCopyChoice, refreshReviewCopy } from '../services/review-store';
import { STUDENT_FLAG_STEPS } from '../services/spaced-repetition';
import { isTransient, syncQueue } from '../services/sync-queue';
import { getStudyDataUser, watchForStudyDataClear } from '../services/user-study-data';
import type { StudentFlagCategory } from '../types';
import './FlagQuestion.css';

const REASONS: [StudentFlagCategory, string][] = [
  ['GUESSED', 'Guessed'],
  ['CONFUSED', 'Confused'],
  ['REVIEW', 'Review later'],
];

const QUEUED = "Saved. It will sync when you're back online.";

function savedMessage(category: StudentFlagCategory | null): string {
  if (!category) return 'Flag removed.';
  const days = STUDENT_FLAG_STEPS[category][0];
  return `Back for review in ${days} ${days === 1 ? 'day' : 'days'}.`;
}

interface FlagQuestionProps {
  questionId: string;
  source?: string;
}

export function FlagQuestion({ questionId, source }: FlagQuestionProps) {
  // 'Error' is only used for the placeholder returned when question generation fails.
  if (!questionId || source === 'Error') return null;
  // Keyed, so that nothing carries over to the next question.
  return <FlagButtons key={questionId} questionId={questionId} />;
}

function queuedCategory(questionId: string): StudentFlagCategory | null | undefined {
  return syncQueue.queuedQuestionFlag(questionId)?.payload.category as StudentFlagCategory | null | undefined;
}

function FlagButtons({ questionId }: { questionId: string }) {
  const [category, setCategory] = useState(() => queuedCategory(questionId) ?? null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // Once the student has chosen, a late initial load is out of date.
  const chosen = useRef(false);
  // State updates too late to stop a second click in the same tick.
  const inFlight = useRef(false);

  useEffect(() => {
    // An unsent choice is newer than what the server has.
    if (queuedCategory(questionId) !== undefined) return;
    let current = true;
    api.getQuestionFlag(questionId)
      .then((flag) => {
        if (current && !chosen.current) setCategory(flag.category);
      })
      .catch((e) => console.warn('Could not load the question flag:', e));
    return () => {
      current = false;
    };
  }, [questionId]);

  async function choose(reason: StudentFlagCategory) {
    if (inFlight.current) return;
    inFlight.current = true;
    chosen.current = true;
    const previous = category;
    const next = reason === previous ? null : reason;
    setCategory(next);
    setSaving(true);
    setMessage('');
    setError('');

    const student = getStudyDataUser();
    const cleared = watchForStudyDataClear();
    const older = syncQueue.queuedQuestionFlag(questionId, student);
    syncQueue.removeQuestionFlag(questionId, student);
    try {
      if (navigator.onLine) {
        try {
          // A flush may be sending the older choice, and it must not land last.
          if (older) await syncQueue.settled(student);
          if (next) await api.setQuestionFlag(questionId, next);
          else await api.clearQuestionFlag(questionId);
          setMessage(savedMessage(next));
          patchReviewCopyChoice(questionId, next, student);
          refreshReviewCopy();
          return;
        } catch (e) {
          if (!isTransient(e)) throw e;
        }
      }
      if (!cleared()) syncQueue.enqueue('question_flag', { questionId, category: next }, student);
      setMessage(QUEUED);
    } catch (e) {
      if (older && !cleared()) syncQueue.enqueue('question_flag', older.payload, student);
      setCategory(previous);
      // Server messages are readable; other errors' messages are not.
      const detail = e instanceof Error && e.name === 'ApiError' ? ` ${e.message}` : '';
      setError(`Your flag couldn't be saved.${detail}`);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="flag-question">
      <div role="group" aria-label="Flag this question" className="flag-buttons">
        <span aria-hidden="true">Flag this question:</span>
        {REASONS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={category === value}
            disabled={saving}
            onClick={() => choose(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="flag-message" role="status">{message}</p>
      {error && <p className="flag-message flag-error" role="alert">{error}</p>}
    </div>
  );
}
