/**
 * The student's flags saved on this device, so that Review works offline. Changes that have yet
 * to reach the server are laid over both the server's answer and the saved copy.
 */

import type { FlaggedQuestion, StudentFlagCategory } from '../types';
import type { GeneratedQuestion, SyncQueueItem } from '../types/content';
import { api } from './api';
import { isViewingStudent } from './session';
import { regrade, type StandInGrade } from './sm2';
import { STUDENT_FLAG_STEPS, isMastered, isStudentFlag } from './student-flags';
import { isPendingMiss, pendingMissId, syncQueue } from './sync-queue';
import { getStudyDataUser, studyKey, watchForStudyDataClear } from './user-study-data';

const COPY_KEY = 'nclex:review_flags';
// Leaves room in storage for the sync queue.
const MAX_COPY_CHARS = 1_000_000;

export type ReviewColumns = Pick<
  FlaggedQuestion,
  'easinessFactor' | 'repetitionCount' | 'intervalDays' | 'nextReviewDate' | 'lastReviewedAt'
>;

interface SavedCopy {
  savedAt: string;
  flags: FlaggedQuestion[];
}

// A grade's columns, or null for a removed flag.
interface GradeChange {
  id: string;
  columns: ReviewColumns | null;
  // For a stand-in's grade, and the earlier ones it changes.
  grades?: StandInGrade[];
  replaces?: string[];
  // For the removal of a WRONG flag: a miss queued before it must not bring the question back.
  removedMiss?: string;
}

// The student's own flag on a bank question, set or removed (null).
interface FlagChange {
  questionId: string;
  category: StudentFlagCategory | null;
  changedAt: string;
}

// A missed bank question, which the server will put in Review.
interface MissChange {
  missed: FlaggedQuestion;
}

// A flag put back as it stood, where a grade now being changed had cleared it.
interface RestoreChange {
  restore: FlaggedQuestion;
}

type Change = GradeChange | FlagChange | MissChange | RestoreChange;

/** What a queued attempt carries so that a miss counts, and can be reviewed, before it is sent. */
export interface MissedQuestion {
  questionId: string;
  attemptedAt: string;
  question: GeneratedQuestion;
}

function missedFlag({ questionId, attemptedAt, question }: MissedQuestion): FlaggedQuestion {
  return {
    id: pendingMissId(questionId),
    questionId,
    category: 'WRONG',
    topic: question.topic,
    question: question as unknown as FlaggedQuestion['question'],
    createdAt: attemptedAt,
  } as FlaggedQuestion;
}

// For each fetch in flight: what was changed since it began, even if already sent and dequeued.
const watchers = new Set<{ student: string | null; changes: Change[] }>();

interface Refresh {
  done: Promise<void>;
  // The request has gone out, so it may not see what has changed since.
  sent: boolean;
  again: boolean;
}

const refreshing = new Map<string, Refresh>();

const copyListeners = new Set<() => void>();

/** Told when the saved copy changes, on this tab. */
export function onReviewCopyChange(listener: () => void): () => void {
  copyListeners.add(listener);
  return () => { copyListeners.delete(listener); };
}

/** In queue order. Of several choices for one question, only the last counts. */
function queuedChanges(queue: SyncQueueItem[]): Change[] {
  const items = new Map<string, SyncQueueItem>();
  for (const item of queue) {
    const key = item.type === 'question_flag' ? `question:${item.payload.questionId}` : item.id;
    items.delete(key);
    items.set(key, item);
  }
  return [...items.values()].flatMap((item): Change[] => {
    if (item.type === 'question_flag') {
      const { questionId, category } = item.payload as Omit<FlagChange, 'changedAt'>;
      return [{ questionId, category, changedAt: item.createdAt }];
    }
    if (item.type === 'attempt_record') {
      const { correct, question } = item.payload;
      return correct === false && question ? [{ missed: missedFlag(item.payload as unknown as MissedQuestion) }] : [];
    }
    if (item.type === 'flag_delete') {
      const { id, questionId } = item.payload as { id: string; questionId?: string };
      return [{ id, columns: null, removedMiss: questionId }];
    }
    if (item.type !== 'flag_review') return [];
    const { id, grades, replaces, ...columns } = item.payload as
      { id: string; grades?: StandInGrade[]; replaces?: string[] } & ReviewColumns;
    return [{ id, columns, grades, replaces }];
  });
}

/** As the server will have it once the choice arrives: a new schedule, from the day it was made. */
function restarted(flag: FlaggedQuestion, category: StudentFlagCategory, changedAt: string): FlaggedQuestion {
  const intervalDays = STUDENT_FLAG_STEPS[category][0];
  const next = new Date(changedAt);
  next.setDate(next.getDate() + intervalDays);
  next.setHours(0, 0, 0, 0);
  return { ...flag, category, repetitionCount: 0, intervalDays, nextReviewDate: next.toISOString(), lastReviewedAt: null };
}

// False when either is missing.
const isOlder = (a?: string | null, b?: string | null) => Date.parse(a ?? '') < Date.parse(b ?? '');

function apply(flags: FlaggedQuestion[], changes: Change[]): FlaggedQuestion[] {
  // The server replaces a changed flag, so a grade for the old one no longer counts.
  const replaced = new Set<string>();
  return changes.reduce((result, change) => {
    if ('restore' in change) {
      return result.some((f) => f.id === change.restore.id) ? result : [...result, change.restore];
    }
    if ('missed' in change) {
      // One flag per question, as on the server.
      const { questionId } = change.missed;
      const known = result.some((f) => f.questionId === questionId && f.category === 'WRONG');
      return known ? result : [...result, change.missed];
    }
    if ('questionId' in change) {
      const { questionId, category, changedAt } = change;
      return result.flatMap((f) => {
        if (f.questionId !== questionId || !isStudentFlag(f.category)) return [f];
        if (!category) return [];
        replaced.add(f.id);
        return [restarted(f, category, changedAt)];
      });
    }
    const { id, columns, grades, replaces, removedMiss } = change;
    // A stand-in's id also means the flag the server has since made for that miss.
    const isMiss = (f: FlaggedQuestion) =>
      f.category === 'WRONG' && !!f.questionId &&
      ((isPendingMiss(id) && pendingMissId(f.questionId) === id) || f.questionId === removedMiss);
    if (!columns) return result.filter((f) => f.id !== id && !isMiss(f));
    if (replaced.has(id)) return result;
    return result.map((f) => {
      if (f.id !== id && !isMiss(f)) return f;
      const next = f.id === id ? columns : regrade(f, columns, grades, replaces);
      return next && !isOlder(next.lastReviewedAt, f.lastReviewedAt) ? { ...f, ...next } : f;
    });
  }, flags);
}

function readCopy(student: string | null): SavedCopy | null {
  if (student === null) return null;
  try {
    const copy = JSON.parse(localStorage.getItem(studyKey(COPY_KEY, student)) ?? 'null');
    return typeof copy?.savedAt === 'string' && Array.isArray(copy.flags) ? copy : null;
  } catch {
    return null;
  }
}

function writeCopy(flags: FlaggedQuestion[], savedAt: string, student: string): void {
  const soonestFirst = flags
    .filter((f) => !isMastered(f.category, { repetitions: f.repetitionCount ?? 0 }))
    .sort((a, b) => (a.nextReviewDate ?? '').localeCompare(b.nextReviewDate ?? ''));
  const kept: FlaggedQuestion[] = [];
  let size = JSON.stringify({ savedAt, flags: [] }).length;
  for (const flag of soonestFirst) {
    size += JSON.stringify(flag).length + 1;
    if (size > MAX_COPY_CHARS) break;
    kept.push(flag);
  }
  try {
    // Only the last student to sign in can open the app offline, and the sync queues need the room.
    const own = studyKey(COPY_KEY, student);
    Object.keys(localStorage)
      .filter((key) => key.startsWith(`${COPY_KEY}:user:`) && key !== own)
      .forEach((key) => localStorage.removeItem(key));
    localStorage.setItem(own, JSON.stringify({ savedAt, flags: kept }));
  } catch (e) {
    console.warn('Could not save reviews for offline use:', e);
  }
  copyListeners.forEach((listener) => listener());
}

async function fetchFlags(student: string | null): Promise<FlaggedQuestion[]> {
  const cleared = watchForStudyDataClear();
  const watcher = { student, changes: [] as Change[] };
  watchers.add(watcher);
  try {
    // Read before and after: a flush may send an item while an older answer is in flight.
    const before = syncQueue.getQueue(student);
    const answer = await api.getFlags();
    // Another tab may have signed in as someone else, whose flags these then are.
    const theirs = student === null || answer.every((f) => !f.userId || f.userId === student);
    if (cleared() || getStudyDataUser() !== student || !theirs) throw new Error('The student has changed');
    const flags = apply(answer, [...queuedChanges([...before, ...syncQueue.getQueue(student)]), ...watcher.changes]);
    if (student !== null) writeCopy(flags, new Date().toISOString(), student);
    return flags;
  } finally {
    watchers.delete(watcher);
  }
}

/** `savedAt` is when the copy was saved, or null for the server's own answer. */
export async function loadReviewFlags(): Promise<{ flags: FlaggedQuestion[]; savedAt: string | null }> {
  const student = getStudyDataUser();
  const cleared = watchForStudyDataClear();
  let failure: unknown = new TypeError('Offline');
  if (navigator.onLine) {
    try {
      return { flags: await fetchFlags(student), savedAt: null };
    } catch (e) {
      failure = e;
    }
  }
  const copy = cleared() || getStudyDataUser() !== student ? null : readCopy(student);
  if (!copy) throw failure;
  return { flags: apply(copy.flags, queuedChanges(syncQueue.getQueue(student))), savedAt: copy.savedAt };
}

/** The copy on this device, with unsent changes. No request is made. Null when there is none. */
export function savedReviewFlags(): FlaggedQuestion[] | null {
  const student = getStudyDataUser();
  const copy = readCopy(student);
  return copy ? apply(copy.flags, queuedChanges(syncQueue.getQueue(student))) : null;
}

/**
 * Saves a fresh copy for offline use. Best-effort: never rejects. A call made once a run's request
 * has gone out has it fetch once more, and waits for that too.
 */
export function refreshReviewCopy(): Promise<void> {
  const student = getStudyDataUser();
  if (student === null || !navigator.onLine) return Promise.resolve();
  const running = refreshing.get(student);
  if (running) {
    if (running.sent) running.again = true;
    return running.done;
  }
  const run: Refresh = { done: Promise.resolve(), sent: false, again: false };
  refreshing.set(student, run);
  const cleared = watchForStudyDataClear();
  run.done = (async () => {
    do {
      run.sent = run.again = false;
      // Callers reacting to the same event join first. A timer, as each event listener's microtasks run before the next listener.
      await new Promise((resolve) => setTimeout(resolve));
      if (cleared() || getStudyDataUser() !== student) break;
      // The answer would be the viewed student's flags, not this admin's.
      if (isViewingStudent()) break;
      run.sent = true;
      try {
        await fetchFlags(student);
      } catch (e) {
        console.warn('Could not refresh the saved reviews:', e);
      }
    } while (run.again);
    refreshing.delete(student);
  })();
  return run.done;
}

function patch(change: Change, student: string | null): void {
  watchers.forEach((watcher) => {
    if (watcher.student === student) watcher.changes.push(change);
  });
  const copy = readCopy(student);
  if (copy && student !== null) writeCopy(apply(copy.flags, [change]), copy.savedAt, student);
}

/** After a grade, or a removal (null), so that going offline does not undo it. Never throws. */
export function patchReviewCopy(
  id: string, columns: ReviewColumns | null, student = getStudyDataUser(),
  more?: Pick<GradeChange, 'grades' | 'replaces' | 'removedMiss'>
): void {
  patch({ id, columns, ...more }, student);
}

/**
 * Sends a change to a stand-in, after the miss it depends on. Then fetches the flags again, so
 * that the saved copy holds the server's flag in the stand-in's place.
 */
export async function sendQueuedMiss(student: string | null): Promise<void> {
  // A flush already running may have begun before the change was queued.
  await syncQueue.settled(student).catch(() => {});
  await syncQueue.flush().catch(() => {});
  await refreshReviewCopy();
}

/** After a miss, so that it counts as due at once, offline too. Never throws. */
export function addMissToReviewCopy(miss: MissedQuestion, student = getStudyDataUser()): void {
  patch({ missed: missedFlag(miss) }, student);
}

/** Before a grade is changed: a flag the grade cleared is no longer in the copy. */
export function restoreToReviewCopy(flag: FlaggedQuestion, student = getStudyDataUser()): void {
  patch({ restore: flag }, student);
}

/** After the student sets or removes (null) their own flag, so that the count follows at once. */
export function patchReviewCopyChoice(
  questionId: string, category: StudentFlagCategory | null, student = getStudyDataUser()
): void {
  patch({ questionId, category, changedAt: new Date().toISOString() }, student);
}
