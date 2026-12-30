import { Fragment, useState, useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import type { ReviewFlag, ReviewItem } from '../types/content';
import type { Flashcard as FlashcardContent, FlaggedQuestion, StudentFlagCategory } from '../types';
import { isDueNow, isMastered, isStudentFlag, spacedRepetitionService } from '../services/spaced-repetition';
import { api } from '../services/api';
import { loadReviewFlags, patchReviewCopy } from '../services/review-store';
import { isTransient, syncQueue } from '../services/sync-queue';
import { getStudyDataUser, watchForStudyDataClear } from '../services/user-study-data';
import { QuestionCard } from './QuestionCard';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import { QuestionVoice } from './QuestionVoice';
import { Flashcard } from './Flashcard';
import { closeChapterDrawer } from './ChapterDrawer';
import { GRADES } from './voice/grades';
import { ReadChapterButton } from './ReadChapterButton';
import './ReviewQueue.css';

type Tab = 'questions' | 'flashcards';

const TABS: { id: Tab; label: string }[] = [
  { id: 'questions', label: 'Questions' },
  { id: 'flashcards', label: 'Flashcards' },
];

const FLAG_LABELS: Record<StudentFlagCategory, string> = {
  GUESSED: 'Guessed',
  CONFUSED: 'Confused',
  REVIEW: 'Review later',
};

const activeFlags = (item: ReviewItem) => item.flags.filter((f) => !isMastered(f.category, f.sm2));

function reasons(flags: ReviewFlag[]): string[] {
  const lines: string[] = [];
  for (const { category } of flags) {
    if (isStudentFlag(category)) lines.push(`You flagged this: ${FLAG_LABELS[category]}`);
  }
  if (flags.some((f) => f.category === 'WRONG')) lines.push('You missed this question');
  return lines;
}

async function deleteIfPresent(flagId: string) {
  try {
    await api.deleteFlag(flagId);
  } catch (e) {
    // Already gone, e.g. removed in another tab or by an earlier try.
    if ((e as { status?: number }).status !== 404) throw e;
  }
}

/** Offline, or when the server can't be reached, the removal is queued. */
async function removeFromReview(flagId: string) {
  const student = getStudyDataUser();
  const cleared = watchForStudyDataClear();
  let queue = !navigator.onLine;
  if (!queue) {
    try {
      await deleteIfPresent(flagId);
    } catch (e) {
      if (!isTransient(e)) throw e;
      queue = true;
    }
  }
  if (cleared()) return;
  if (queue) syncQueue.enqueue('flag_delete', { id: flagId }, student);
  syncQueue.removeFlagReview(flagId, student);
  patchReviewCopy(flagId, null, student);
}

const SAVED_TIME: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };

export function ReviewQueue() {
  const [flags, setFlags] = useState<FlaggedQuestion[]>([]);
  const [allItems, setAllItems] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  // 'offline' when the load failed for want of a connection and nothing is saved.
  const [loadFailed, setLoadFailed] = useState<false | 'offline' | 'error'>(false);
  // Set when showing the copy saved on this device.
  const [saved, setSaved] = useState<{ at: string; offline: boolean } | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('questions');
  // A panel mounts on its first visit and then stays, so switching tabs keeps its session.
  const [visited, setVisited] = useState<Tab[]>([]);
  const [done, setDone] = useState<Record<Tab, number>>({ questions: 0, flashcards: 0 });

  useEffect(() => {
    async function loadFlags() {
      const student = getStudyDataUser();
      try {
        let { flags: flagsForQueue, savedAt } = await loadReviewFlags();
        // These are the flags of a student who has since signed out.
        if (getStudyDataUser() !== student) return;

        // One-time cutover: push any pre-existing localStorage-only SM-2 schedules to the
        // backend's durable columns before computing due items, so in-flight review
        // schedules survive the switch to backend-as-source-of-truth (see Phase 4 cutover
        // note in spaced-repetition.ts). Best-effort — getDueItems still falls back to the
        // localStorage cache if this fails, so a network hiccup here doesn't block review.
        // A saved copy may be out of date, so nothing is reconciled against it.
        if (savedAt === null) {
          try {
            await spacedRepetitionService.reconcileWithBackend(flagsForQueue);
            // Re-fetch so getDueItems hydrates from the just-reconciled backend SM-2 columns
            // rather than the pre-reconciliation snapshot.
            ({ flags: flagsForQueue, savedAt } = await loadReviewFlags());
          } catch (e) {
            console.warn('SM-2 reconciliation failed (will retry next load):', e);
          }
        }
        if (getStudyDataUser() !== student) return;

        const all = spacedRepetitionService.getDueItems(flagsForQueue);
        const items = all.filter((i) => i.dueToday);
        const cardIds = new Set(flagsForQueue.filter((f) => f.category === 'FLASHCARD').map((f) => f.id));
        const onlyCardsDue = items.length > 0 && items.every((i) => cardIds.has(i.flagId));
        const firstTab: Tab = onlyCardsDue ? 'flashcards' : 'questions';

        setSaved(savedAt === null ? null : { at: savedAt, offline: !navigator.onLine });
        setFlags(flagsForQueue);
        setAllItems(all);
        setActiveTab(firstTab);
        setVisited([firstTab]);
      } catch (e) {
        console.error('Failed to load flags:', e);
        setLoadFailed(navigator.onLine ? 'error' : 'offline');
      } finally {
        setLoading(false);
      }
    }
    loadFlags();
  }, []);

  if (loading) return <div className="review-loading">Loading review queue...</div>;

  if (loadFailed) {
    return (
      <div className="review-empty" role="alert">
        <h3>Couldn't load your reviews</h3>
        <p>
          {loadFailed === 'offline'
            ? 'Nothing is saved on this device yet. Open Review once while you\'re online.'
            : 'Check your connection and reload the page.'}
        </p>
      </div>
    );
  }

  const cardIds = new Set(flags.filter((f) => f.category === 'FLASHCARD').map((f) => f.id));
  const dueItems = allItems.filter((i) => i.dueToday);
  const itemsFor: Record<Tab, ReviewItem[]> = {
    questions: dueItems.filter((i) => !cardIds.has(i.flagId)),
    flashcards: dueItems.filter((i) => cardIds.has(i.flagId)),
  };
  const totals: Record<Tab, number> = {
    questions: allItems.filter((i) => !cardIds.has(i.flagId)).length,
    flashcards: cardIds.size,
  };

  function selectTab(tab: Tab) {
    if (tab !== activeTab) closeChapterDrawer();
    setActiveTab(tab);
    setVisited((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
  }

  function handleTabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next: Tab = activeTab === 'questions' ? 'flashcards' : 'questions';
    selectTab(next);
    document.getElementById(`review-tab-${next}`)?.focus();
  }

  return (
    <div className="review-queue">
      <div className="review-header">
        <h3>Spaced Review</h3>
      </div>

      {saved && (
        <p className="review-saved" role="status">
          {saved.offline ? "You're offline." : "Couldn't reach the server."} These reviews were saved on this device{' '}
          {new Date(saved.at).toLocaleString(undefined, SAVED_TIME)}. Your grades will sync when you're back online.
        </p>
      )}

      <div className="review-tabs" role="tablist" onKeyDown={handleTabKey}>
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`review-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls={`review-panel-${id}`}
            tabIndex={activeTab === id ? 0 : -1}
            className="review-tab"
            onClick={() => selectTab(id)}
          >
            {label} ({itemsFor[id].length - done[id]} due)
          </button>
        ))}
      </div>

      {TABS.map(({ id }) => (
        <div
          key={id}
          role="tabpanel"
          id={`review-panel-${id}`}
          aria-labelledby={`review-tab-${id}`}
          hidden={activeTab !== id}
        >
          {visited.includes(id) && (
            <ReviewSession
              kind={id}
              visible={activeTab === id}
              items={itemsFor[id]}
              total={totals[id]}
              onDone={() => setDone((prev) => ({ ...prev, [id]: prev[id] + 1 }))}
            />
          )}
        </div>
      ))}
    </div>
  );
}

interface ReviewSessionProps {
  kind: Tab;
  visible: boolean;
  items: ReviewItem[];
  /** All flags of this kind, due or not. */
  total: number;
  onDone: () => void;
}

function ReviewSession({ kind, visible, items, total, onDone }: ReviewSessionProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  // Whether the answer shown was correct; null until answered or flipped.
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const cardRef = useRef<QuestionCardHandle>(null);
  // nextReviewDate is null once nothing on the question is left to review.
  const [results, setResults] = useState<{ flagId: string; grade: number; nextReviewDate: string | null }[]>([]);
  const [removedCount, setRemovedCount] = useState(0);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(false);

  const isCards = kind === 'flashcards';
  const currentItem = items[currentIndex];
  const card = currentItem?.question as unknown as FlashcardContent;

  function advance() {
    setAnswer(null);
    setResult(null);
    setConfirmingRemove(false);
    setRemoveError(false);
    setCurrentIndex((prev) => prev + 1);
    onDone();
  }

  function handleGrade(grade: number) {
    const upcoming: string[] = [];
    for (const { id, category, sm2 } of activeFlags(currentItem)) {
      // Another flag on the question that isn't due yet keeps its own schedule.
      if (!isDueNow(sm2)) {
        upcoming.push(sm2.nextReviewDate);
        continue;
      }
      const student = isStudentFlag(category) ? { category, correct: answer === true } : undefined;
      const updated = spacedRepetitionService.reviewQuestion(id, grade, sm2, student);
      if (!isMastered(category, updated)) upcoming.push(updated.nextReviewDate);
    }
    const nextReviewDate = upcoming.sort()[0] ?? null;
    setResults((prev) => [...prev, { flagId: currentItem.flagId, grade, nextReviewDate }]);
    advance();
  }

  async function handleRemove() {
    setRemoving(true);
    setRemoveError(false);
    try {
      for (const { id } of currentItem.flags) await removeFromReview(id);
      // Or an unsent flag would bring the question back.
      if (!isCards) syncQueue.removeQuestionFlag(currentItem.question.id);
      setRemovedCount((prev) => prev + 1);
      advance();
    } catch (e) {
      console.warn('Failed to remove from review:', e);
      setRemoveError(true);
      setConfirmingRemove(false);
    } finally {
      setRemoving(false);
    }
  }

  // Nothing was due, or every due card was removed without grading any.
  if (!currentItem && results.length === 0) {
    const remaining = total - removedCount;
    if (isCards) {
      return (
        <div className="review-empty">
          <h3>No flashcards due today!</h3>
          <p>
            {remaining > 0
              ? remaining === 1
                ? "You have 1 flashcard. Its next review will appear when it's due."
                : `You have ${remaining} flashcards. Next reviews will appear when they're due.`
              : 'Add flashcards from any rationale to build your deck.'}
          </p>
        </div>
      );
    }
    return (
      <div className="review-empty">
        <h3>No reviews due today!</h3>
        <p>
          {remaining > 0
            ? remaining === 1
              ? "You have 1 flagged question. Its next review will appear when it's due."
              : `You have ${remaining} flagged questions. Next reviews will appear when they're due.`
            : 'Flag questions during practice to build your review queue.'}
        </p>
      </div>
    );
  }

  if (!currentItem) {
    const avgGrade = results.reduce((s, r) => s + r.grade, 0) / results.length;
    return (
      <div className="review-summary">
        <h2>Review Complete!</h2>
        <div className="summary-stats">
          <div className="summary-stat">
            <span className="stat-value">{results.length}</span>
            <span className="stat-label">Reviewed</span>
          </div>
          <div className="summary-stat">
            <span className="stat-value">{avgGrade.toFixed(1)}</span>
            <span className="stat-label">Avg Grade</span>
          </div>
        </div>
        <div className="summary-details">
          {results.map((r, i) => (
            <div key={r.flagId} className="summary-row">
              <span>{isCards ? 'Card' : 'Question'} {i + 1}</span>
              <span className={`grade grade-${r.grade >= 3 ? 'pass' : 'fail'}`}>Grade: {r.grade}</span>
              <span className="next-review">
                {r.nextReviewDate ? `Next: ${new Date(r.nextReviewDate).toLocaleDateString()}` : 'Mastered'}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="review-progress">{currentIndex + 1} / {items.length}</div>

      {!isCards && (
        <QuestionVoice
          question={currentItem.question}
          questionKey={currentItem.flagId}
          questionNumber={currentIndex + 1}
          result={result}
          card={cardRef}
          active={visible}
          inReview
          onGrade={answer !== null && !removing ? handleGrade : undefined}
        />
      )}

      {isCards ? (
        <Fragment key={currentItem.flagId}>
          <Flashcard card={card} onReveal={() => setAnswer(true)} />
          {/* Only once the back has been seen: the section name can give it away. */}
          {answer !== null && (
            <ReadChapterButton topic={currentItem.question.topic} text={`${card.front}\n${card.back}`} source={card.source} />
          )}
        </Fragment>
      ) : (
        <Fragment key={currentItem.flagId}>
          {reasons(activeFlags(currentItem)).map((line) => (
            <p key={line} className="review-reason">{line}</p>
          ))}
          <QuestionCard
            question={currentItem.question}
            onAnswer={(result) => {
              setAnswer(result.correct);
              setResult(result);
            }}
            allowFlag={false}
            voiceRef={cardRef}
          />
        </Fragment>
      )}

      {answer !== null && (
        <div className="grading-panel">
          <p>How well did you know this?</p>
          <div className="grade-buttons">
            {GRADES.map((label, grade) => (
              <button key={label} className={`grade-btn grade-${grade}`} disabled={removing} onClick={() => handleGrade(grade)}>
                {grade}{'\n'}{label}
              </button>
            ))}
          </div>
          <div className="sm2-info">
            <span>Ease: {currentItem.sm2.easeFactor.toFixed(2)}</span>
            <span>Interval: {currentItem.sm2.interval}d</span>
            <span>Reps: {currentItem.sm2.repetitions}</span>
          </div>
        </div>
      )}

      <div className="remove-card">
        {confirmingRemove ? (
          <>
            <span>{isCards ? 'Remove this card?' : 'Remove from review?'}</span>
            <button type="button" disabled={removing} onClick={handleRemove}>Yes</button>
            <button type="button" disabled={removing} onClick={() => setConfirmingRemove(false)}>Cancel</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirmingRemove(true)}>
            {isCards ? 'Remove card' : 'Remove from review'}
          </button>
        )}
        {removeError && <p role="alert">Couldn't remove the {isCards ? 'card' : 'question'}. Please try again.</p>}
      </div>
    </>
  );
}
