import { useState, useEffect } from 'react';
import type { KeyboardEvent } from 'react';
import type { ReviewItem, SM2Data } from '../types/content';
import type { Flashcard as FlashcardContent, FlaggedQuestion } from '../types';
import { spacedRepetitionService } from '../services/spaced-repetition';
import { api } from '../services/api';
import { getStudyDataUser } from '../services/user-study-data';
import { QuestionCard } from './QuestionCard';
import { Flashcard } from './Flashcard';
import './ReviewQueue.css';

type Tab = 'questions' | 'flashcards';

const TABS: { id: Tab; label: string }[] = [
  { id: 'questions', label: 'Questions' },
  { id: 'flashcards', label: 'Flashcards' },
];

const GRADES = ['Blackout', 'Wrong', 'Barely', 'Hard', 'Good', 'Perfect'];

export function ReviewQueue() {
  const [flags, setFlags] = useState<FlaggedQuestion[]>([]);
  const [dueItems, setDueItems] = useState<ReviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>('questions');
  // A panel mounts on its first visit and then stays, so switching tabs keeps its session.
  const [visited, setVisited] = useState<Tab[]>([]);
  const [done, setDone] = useState<Record<Tab, number>>({ questions: 0, flashcards: 0 });

  useEffect(() => {
    async function loadFlags() {
      const student = getStudyDataUser();
      try {
        const allFlags = await api.getFlags();
        // These are the flags of a student who has since signed out.
        if (getStudyDataUser() !== student) return;

        // One-time cutover: push any pre-existing localStorage-only SM-2 schedules to the
        // backend's durable columns before computing due items, so in-flight review
        // schedules survive the switch to backend-as-source-of-truth (see Phase 4 cutover
        // note in spaced-repetition.ts). Best-effort — getDueItems still falls back to the
        // localStorage cache if this fails, so a network hiccup here doesn't block review.
        let flagsForQueue = allFlags;
        try {
          await spacedRepetitionService.reconcileWithBackend(allFlags);
          // Re-fetch so getDueItems hydrates from the just-reconciled backend SM-2 columns
          // rather than the pre-reconciliation snapshot.
          flagsForQueue = await api.getFlags();
        } catch (e) {
          console.warn('SM-2 reconciliation failed (will retry next load):', e);
        }

        const items = spacedRepetitionService.getDueItems(flagsForQueue).filter((i) => i.dueToday);
        const cardIds = new Set(flagsForQueue.filter((f) => f.category === 'FLASHCARD').map((f) => f.id));
        const onlyCardsDue = items.length > 0 && items.every((i) => cardIds.has(i.flagId));
        const firstTab: Tab = onlyCardsDue ? 'flashcards' : 'questions';

        setFlags(flagsForQueue);
        setDueItems(items);
        setActiveTab(firstTab);
        setVisited([firstTab]);
      } catch (e) {
        console.error('Failed to load flags:', e);
        setLoadFailed(true);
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
        <p>Check your connection and reload the page.</p>
      </div>
    );
  }

  const cardIds = new Set(flags.filter((f) => f.category === 'FLASHCARD').map((f) => f.id));
  const itemsFor: Record<Tab, ReviewItem[]> = {
    questions: dueItems.filter((i) => !cardIds.has(i.flagId)),
    flashcards: dueItems.filter((i) => cardIds.has(i.flagId)),
  };
  const totals: Record<Tab, number> = {
    questions: flags.length - cardIds.size,
    flashcards: cardIds.size,
  };

  function selectTab(tab: Tab) {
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
  items: ReviewItem[];
  /** All flags of this kind, due or not. */
  total: number;
  onDone: () => void;
}

function ReviewSession({ kind, items, total, onDone }: ReviewSessionProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showGrading, setShowGrading] = useState(false);
  const [results, setResults] = useState<{ flagId: string; grade: number; sm2: SM2Data }[]>([]);
  const [removedCount, setRemovedCount] = useState(0);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(false);

  const isCards = kind === 'flashcards';
  const currentItem = items[currentIndex];

  function advance() {
    setShowGrading(false);
    setConfirmingRemove(false);
    setRemoveError(false);
    setCurrentIndex((prev) => prev + 1);
    onDone();
  }

  function handleGrade(grade: number) {
    const sm2 = spacedRepetitionService.reviewQuestion(currentItem.flagId, grade, currentItem.sm2);
    setResults((prev) => [...prev, { flagId: currentItem.flagId, grade, sm2 }]);
    advance();
  }

  async function handleRemove() {
    setRemoving(true);
    setRemoveError(false);
    try {
      await api.deleteFlag(currentItem.flagId);
      setRemovedCount((prev) => prev + 1);
      advance();
    } catch (e) {
      console.warn('Failed to remove flashcard:', e);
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
              <span className="next-review">Next: {new Date(r.sm2.nextReviewDate).toLocaleDateString()}</span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="review-progress">{currentIndex + 1} / {items.length}</div>

      {isCards ? (
        <Flashcard
          key={currentItem.flagId}
          card={currentItem.question as unknown as FlashcardContent}
          onReveal={() => setShowGrading(true)}
        />
      ) : (
        <QuestionCard
          key={currentItem.flagId}
          question={currentItem.question}
          onAnswer={() => setShowGrading(true)}
        />
      )}

      {showGrading && (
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

      {isCards && (
        <div className="remove-card">
          {confirmingRemove ? (
            <>
              <span>Remove this card?</span>
              <button type="button" disabled={removing} onClick={handleRemove}>Yes</button>
              <button type="button" disabled={removing} onClick={() => setConfirmingRemove(false)}>Cancel</button>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmingRemove(true)}>Remove card</button>
          )}
          {removeError && <p role="alert">Couldn't remove the card. Please try again.</p>}
        </div>
      )}
    </>
  );
}
