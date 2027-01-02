import { Fragment, useState, useEffect, useId, useRef } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import type { ReviewFlag, ReviewItem } from '../types/content';
import type { Flashcard as FlashcardContent, FlaggedQuestion, StudentFlagCategory } from '../types';
import { isStudentFlag, spacedRepetitionService } from '../services/spaced-repetition';
import { activeFlags, gradeReview } from '../services/graded-review';
import type { GradedReview } from '../services/graded-review';
import { api } from '../services/api';
import { loadReviewFlags, patchReviewCopy, restoreToReviewCopy, sendQueuedMiss } from '../services/review-store';
import { isPendingMiss, isTransient, syncQueue } from '../services/sync-queue';
import { getStudyDataUser, watchForStudyDataClear } from '../services/user-study-data';
import { QuestionCard } from './QuestionCard';
import type { AnswerResult, QuestionCardHandle } from './QuestionCard';
import { QuestionVoice } from './QuestionVoice';
import { Flashcard } from './Flashcard';
import { FlashcardVoice } from './voice/FlashcardVoice';
import { closeChapterDrawer } from './ChapterDrawer';
import { PillNav } from './PillNav';
import { ReadChapterButton } from './ReadChapterButton';
import { CARD_GRADES, NOT_KNOWN, QUESTION_GRADES, whenBack } from './voice/grades';
import './ReviewQueue.css';

type Tab = 'questions' | 'flashcards';

const TABS: { id: Tab; label: string; one: string; many: string }[] = [
  { id: 'questions', label: 'Questions', one: 'question', many: 'questions' },
  { id: 'flashcards', label: 'Flashcards', one: 'flashcard', many: 'flashcards' },
];

const FLAG_LABELS: Record<StudentFlagCategory, string> = {
  GUESSED: 'Guessed',
  CONFUSED: 'Confused',
  REVIEW: 'Review later',
};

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

/**
 * Offline, or when the server can't be reached, the removal is queued. `missed` is the question's
 * id when the flag is for a miss.
 */
async function removeFromReview(flagId: string, missed?: string) {
  const student = getStudyDataUser();
  const cleared = watchForStudyDataClear();
  // A miss the server has yet to hear of has no id to delete there; the queue finds it.
  let queue = !navigator.onLine || isPendingMiss(flagId);
  if (!queue) {
    try {
      await deleteIfPresent(flagId);
    } catch (e) {
      if (!isTransient(e)) throw e;
      queue = true;
    }
  }
  if (cleared()) return;
  if (queue) syncQueue.enqueue('flag_delete', { id: flagId, ...(missed && { questionId: missed }) }, student);
  syncQueue.removeFlagReview(flagId, student);
  patchReviewCopy(flagId, null, student, { removedMiss: missed });
  if (isPendingMiss(flagId) && navigator.onLine) sendQueuedMiss(student);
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

  const header = (
    <header className="review-header">
      <h2>Review</h2>
      <p>Questions you missed or flagged, and your flashcards.</p>
    </header>
  );

  if (loading) {
    return (
      <div className="review-queue">
        {header}
        <p className="review-loading">Loading review queue...</p>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="review-queue">
        {header}
        <div className="review-empty" role="alert">
          <h3>Couldn't load your reviews</h3>
          <p>
            {loadFailed === 'offline'
              ? 'Nothing is saved on this device yet. Open Review once while you\'re online.'
              : 'Check your connection and reload the page.'}
          </p>
        </div>
      </div>
    );
  }

  const cardIds = new Set(flags.filter((f) => f.category === 'FLASHCARD').map((f) => f.id));
  const dueItems = allItems.filter((i) => i.dueToday);
  const isCardItem = (i: ReviewItem) => cardIds.has(i.flagId);
  const itemsFor: Record<Tab, ReviewItem[]> = {
    questions: dueItems.filter((i) => !isCardItem(i)),
    flashcards: dueItems.filter(isCardItem),
  };
  const totals: Record<Tab, number> = {
    questions: allItems.filter((i) => !isCardItem(i)).length,
    flashcards: cardIds.size,
  };
  const left = (tab: Tab) => itemsFor[tab].length - done[tab];

  function selectTab(tab: Tab) {
    if (tab !== activeTab) closeChapterDrawer();
    setActiveTab(tab);
    setVisited((prev) => (prev.includes(tab) ? prev : [...prev, tab]));
  }

  function handlePillKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next: Tab = activeTab === 'questions' ? 'flashcards' : 'questions';
    selectTab(next);
    e.currentTarget.querySelectorAll('button')[TABS.findIndex((t) => t.id === next)]?.focus();
  }

  const savedNote = saved && (
    <p className="review-saved" role="status">
      <Icon path={OFFLINE_ICON} />
      <span>
        {saved.offline ? "You're offline." : "Couldn't reach the server."} These reviews were saved on this device{' '}
        {new Date(saved.at).toLocaleString(undefined, SAVED_TIME)}. Your grades will sync when you're back online.
      </span>
    </p>
  );

  // Nothing due at all: one message for the page, with nothing to switch between.
  if (dueItems.length === 0) {
    const later = TABS.filter(({ id }) => totals[id] > 0)
      .map(({ id, one, many }) => `${totals[id]} ${totals[id] === 1 ? one : many}`);
    return (
      <div className="review-queue">
        {header}
        {savedNote}
        {flags.length === 0 ? (
          <Empty title="Nothing to review yet." icon={FLAG_ICON}>Questions you miss or flag come here.</Empty>
        ) : (
          <Empty title="Nothing to review today." icon={CHECK_ICON}>
            {later.length > 0 && `You have ${later.join(' and ')} coming back later.`}
          </Empty>
        )}
      </div>
    );
  }

  return (
    <div className="review-queue">
      {header}

      <div onKeyDown={handlePillKey}>
        <PillNav
          label="What to review"
          pills={TABS.map(({ id, label }) => ({
            label,
            count: left(id) > 0 ? left(id) : undefined,
            active: activeTab === id,
            onClick: () => selectTab(id),
          }))}
        />
      </div>

      {savedNote}

      {TABS.map(({ id, label }) => (
        <section key={id} aria-label={label} hidden={activeTab !== id}>
          {visited.includes(id) && (
            <ReviewSession
              kind={id}
              visible={activeTab === id}
              items={itemsFor[id]}
              flags={flags}
              total={totals[id]}
              onDone={() => setDone((prev) => ({ ...prev, [id]: prev[id] + 1 }))}
              cardsLeft={id === 'questions' ? left('flashcards') : 0}
              onCards={() => selectTab('flashcards')}
            />
          )}
        </section>
      ))}
    </div>
  );
}

interface ReviewSessionProps {
  /** As loaded, before any grade. */
  flags: FlaggedQuestion[];
  kind: Tab;
  visible: boolean;
  items: ReviewItem[];
  /** All flags of this kind, due or not. */
  total: number;
  onDone: () => void;
  /** Flashcards still due, offered once the questions are done. */
  cardsLeft: number;
  onCards: () => void;
}

interface Result {
  flagId: string;
  label: string;
  right: boolean;
  /** Null once nothing on the question is left to review. */
  nextReviewDate: string | null;
}

function ReviewSession({ kind, visible, items, flags, total, onDone, cardsLeft, onCards }: ReviewSessionProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  // Whether the answer shown was wholly right; null until answered or shown.
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [result, setResult] = useState<AnswerResult | null>(null);
  const cardRef = useRef<QuestionCardHandle>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [removedCount, setRemovedCount] = useState(0);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState(false);
  // By flag id: when each saved question comes back, and which are behind us. So that two
  // presses, or a press and a spoken "next", save one review and list it once.
  const saved = useRef(new Map<string, string | null>());
  const passed = useRef(new Set<string>());
  // The last grade given, which can be changed until the next answer is submitted.
  const [graded, setGraded] = useState<{ item: ReviewItem; index: number; grade: number; review: GradedReview } | null>(null);
  // Hands-free has graded the last one, and stays up a little in case that is to be changed.
  const [closing, setClosing] = useState(false);
  const positionRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  const isCards = kind === 'flashcards';
  const currentItem = items[currentIndex];
  const card = currentItem?.question as unknown as FlashcardContent;

  // Moves focus to what is new, unless it is somewhere that is still there, such as Voice.
  useEffect(() => {
    if (currentIndex === 0 || document.activeElement !== document.body) return;
    (positionRef.current ?? doneRef.current)?.focus();
  }, [currentIndex]);

  function advance() {
    setClosing(false);
    setAnswer(null);
    setResult(null);
    setConfirmingRemove(false);
    setRemoveError(false);
    setCurrentIndex((prev) => prev + 1);
  }

  function save(grade: number, right: boolean) {
    if (saved.current.has(currentItem.flagId)) return;
    const review = gradeReview(currentItem, grade, right);
    saved.current.set(currentItem.flagId, review.nextReviewDate);
    // A miss is never graded, so there is nothing to change.
    if (right) setGraded({ item: currentItem, index: currentIndex, grade, review });
    onDone();
  }

  /** Lists the saved question for the finish. False where it already is. */
  function list() {
    const { flagId } = currentItem;
    if (passed.current.has(flagId)) return false;
    passed.current.add(flagId);
    const nextReviewDate = saved.current.get(flagId) ?? null;
    const label = isCards ? card.front : currentItem.question.stem;
    setResults((prev) => [...prev, { flagId, label, right: answer === true, nextReviewDate }]);
    return true;
  }

  function moveOn() {
    if (list()) advance();
  }

  function handleGrade(grade: number) {
    save(grade, answer === true);
    moveOn();
  }

  function handleVoiceGrade(grade: number) {
    if (currentIndex < items.length - 1) {
      handleGrade(grade);
      return;
    }
    save(grade, true);
    if (list()) setClosing(true);
  }

  function changeGrade(grade: number) {
    if (!graded) return;
    flags.filter((f) => graded.review.due.some((due) => due.id === f.id)).forEach((f) => restoreToReviewCopy(f));
    const review = gradeReview(graded.item, grade, true, graded.review);
    const { flagId } = graded.item;
    saved.current.set(flagId, review.nextReviewDate);
    setResults((prev) => prev.map((r) => (r.flagId === flagId ? { ...r, nextReviewDate: review.nextReviewDate } : r)));
    setGraded({ ...graded, grade, review });
  }

  async function handleRemove() {
    setRemoving(true);
    setRemoveError(false);
    try {
      for (const { id, category } of currentItem.flags) {
        await removeFromReview(id, category === 'WRONG' ? currentItem.question.id : undefined);
      }
      // Or an unsent flag would bring the question back.
      if (!isCards) syncQueue.removeQuestionFlag(currentItem.question.id);
      setRemovedCount((prev) => prev + 1);
      // A miss was counted as done when it was saved.
      if (!saved.current.has(currentItem.flagId)) onDone();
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
    const { one, many } = TABS.find((t) => t.id === kind)!;
    if (remaining === 0 && isCards) {
      return <Empty title="Nothing to review yet." icon={FLAG_ICON}>Add flashcards from any explanation to build your deck.</Empty>;
    }
    if (remaining === 0) {
      return <Empty title="Nothing to review yet." icon={FLAG_ICON}>Questions you miss or flag come here.</Empty>;
    }
    return (
      <Empty title="Nothing to review today." icon={CHECK_ICON}>
        {`You have ${remaining} ${remaining === 1 ? one : many} coming back later.`}
      </Empty>
    );
  }

  if (!currentItem) {
    const count = results.length;
    const right = results.filter((r) => r.right).length;
    return (
      <div className="review-summary">
        <h3 ref={doneRef} tabIndex={-1}>
          Review done. {isCards ? `${count} ${count === 1 ? 'card' : 'cards'} reviewed.` : `${right} of ${count} right.`}
        </h3>
        <h4>When you'll see them again</h4>
        <ul>
          {results.map((r) => (
            <li key={r.flagId}>
              {isCards ? (
                <Icon path={CARD_ICON} />
              ) : (
                <span className={`review-mark ${r.right ? 'right' : 'wrong'}`} role="img" aria-label={r.right ? 'Right' : 'Wrong'}>
                  <Icon path={r.right ? CHECK_ICON : CROSS_ICON} />
                </span>
              )}
              <span className="review-what">{r.label}</span>
              <span className="review-when">{whenBack(r.nextReviewDate)}</span>
            </li>
          ))}
        </ul>
        {cardsLeft > 0 && (
          <button type="button" className="review-primary" onClick={onCards}>
            Review {cardsLeft} {cardsLeft === 1 ? 'flashcard' : 'flashcards'}
          </button>
        )}
      </div>
    );
  }

  const savedGrade = graded ? {
    value: graded.grade,
    nextReviewDate: graded.review.nextReviewDate,
    text: isCards ? (graded.item.question as unknown as FlashcardContent).front : graded.item.question.stem,
    topic: graded.item.question.topic,
    number: graded.index + 1,
  } : undefined;

  // The last grade can no longer be changed once the next answer is in sight.
  function reveal() {
    setGraded(null);
    setAnswer(true);
  }

  // A wrong or partly right answer is not graded: it was saved when it was submitted.
  const missed = !isCards && answer === false;

  const grading = answer !== null && !missed && !closing && (
    <div className="review-grading" role="group" aria-label="How well did you know this?">
      <p aria-hidden="true">How well did you know this?</p>
      {(isCards ? CARD_GRADES : QUESTION_GRADES).map(({ label, value }) => (
        <button key={label} type="button" disabled={removing} onClick={() => handleGrade(value)}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="review-session">
      <div className="review-row">
        <div ref={positionRef} className="review-position" tabIndex={-1}>
          <strong>{currentIndex + 1} of {items.length}</strong>
          {isCards
            ? <span>Flashcard</span>
            : reasons(activeFlags(currentItem)).map((line) => <span key={line}>{line}</span>)}
        </div>

        {!isCards && (
          <QuestionVoice
            question={currentItem.question}
            questionKey={currentItem.flagId}
            questionNumber={currentIndex + 1}
            result={result}
            card={cardRef}
            active={visible}
            inReview
            onGrade={answer === true && !removing && !closing ? handleVoiceGrade : undefined}
            saved={savedGrade}
            onChangeGrade={changeGrade}
            finished={closing}
            onFinished={advance}
            onNext={missed && !removing ? moveOn : undefined}
          />
        )}

        {isCards && (
          <FlashcardVoice
            card={card}
            cardKey={currentItem.flagId}
            topic={currentItem.question.topic}
            number={currentIndex + 1}
            total={items.length}
            shown={answer !== null}
            visible={visible}
            onReveal={reveal}
            onGrade={answer !== null && !removing && !closing ? handleVoiceGrade : undefined}
            saved={savedGrade}
            onChangeGrade={changeGrade}
            finished={closing}
            onFinished={advance}
          />
        )}

        <MoreMenu
          key={currentItem.flagId}
          buttonRef={menuRef}
          item={isCards ? 'Remove card' : 'Remove from review'}
          onChoose={() => setConfirmingRemove(true)}
        />
      </div>

      {confirmingRemove && (
        <div className="review-confirm" role="group" aria-label={isCards ? 'Remove this card?' : 'Remove from review?'}>
          <strong>{isCards ? 'Remove this card?' : 'Remove from review?'}</strong>
          <button type="button" className="review-yes" disabled={removing} onClick={handleRemove}>Yes</button>
          <button
            type="button"
            autoFocus
            disabled={removing}
            onClick={() => {
              setConfirmingRemove(false);
              menuRef.current?.focus();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {removeError && (
        <p className="review-error" role="alert">Couldn't remove the {isCards ? 'card' : 'question'}. Please try again.</p>
      )}

      {isCards ? (
        <Flashcard key={currentItem.flagId} card={card} revealed={answer !== null} onReveal={reveal}>
          {/* Only once the answer is shown: the section name can give it away. */}
          <ReadChapterButton topic={currentItem.question.topic} text={`${card.front}\n${card.back}`} source={card.source} bare />
          {grading}
        </Flashcard>
      ) : (
        <Fragment key={currentItem.flagId}>
          <QuestionCard
            question={currentItem.question}
            onAnswer={(result) => {
              setGraded(null);
              setAnswer(result.correct);
              setResult(result);
              // At once, so that leaving before Next doesn't lose the miss.
              if (!result.correct) save(NOT_KNOWN, false);
            }}
            allowFlag={false}
            voiceRef={cardRef}
            quietFooter
            footer={grading}
          />
        </Fragment>
      )}

      {missed && (
        <div className="review-next">
          <p role="status">We'll bring this back soon.</p>
          <button type="button" className="review-primary" disabled={removing} onClick={moveOn}>Next</button>
        </div>
      )}
    </div>
  );
}

/** The "…" button and its one choice. */
function MoreMenu({ item, onChoose, buttonRef }: { item: string; onChoose: () => void; buttonRef: RefObject<HTMLButtonElement> }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    // Not blur alone: Safari does not focus a tapped button.
    const onPointerDown = (e: Event) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="review-more"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        setOpen(false);
        buttonRef.current?.focus();
      }}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={buttonRef} type="button" aria-label="More options" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Icon path="M5 12h.01M12 12h.01M19 12h.01" />
      </button>
      {open && (
        <div id={id} className="review-menu">
          <button
            type="button"
            autoFocus
            onClick={() => {
              setOpen(false);
              onChoose();
            }}
          >
            <Icon path={CROSS_ICON} />
            {item}
          </button>
        </div>
      )}
    </div>
  );
}

const CHECK_ICON = 'M5 13l4 4L19 7';
const CROSS_ICON = 'M6 6l12 12M18 6L6 18';
const FLAG_ICON = 'M5 21V4h13l-3 4.5 3 4.5H5';
const CARD_ICON = 'M9 9h11v11H9zM5 15H4V4h11v1';
const OFFLINE_ICON = 'M3 3l18 18M5 12.5a10 10 0 0 1 5-2.7M19 12.5a10 10 0 0 0-4-2.4M8.5 16a5 5 0 0 1 7 0M12 20h.01';

function Icon({ path }: { path: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function Empty({ title, icon, children }: { title: string; icon: string; children: ReactNode }) {
  return (
    <div className="review-empty">
      <span className="review-empty-icon"><Icon path={icon} /></span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
