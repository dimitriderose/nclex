/**
 * The student's flags saved on this device, so that Review works offline. Changes that have yet
 * to reach the server are laid over both the server's answer and the saved copy.
 */

import type { FlaggedQuestion } from '../types';
import type { SyncQueueItem } from '../types/content';
import { api } from './api';
import { isMastered } from './student-flags';
import { syncQueue } from './sync-queue';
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
interface Change {
  id: string;
  columns: ReviewColumns | null;
}

// For each fetch in flight: what was changed since it began, even if already sent and dequeued.
const watchers = new Set<{ student: string | null; changes: Change[] }>();
const refreshing = new Map<string, Promise<void>>();

function queuedChanges(queue: SyncQueueItem[]): Change[] {
  return queue.flatMap((item): Change[] => {
    if (item.type === 'flag_delete') return [{ id: item.payload.id as string, columns: null }];
    if (item.type !== 'flag_review') return [];
    const { id, ...columns } = item.payload as { id: string } & ReviewColumns;
    return [{ id, columns }];
  });
}

function apply(flags: FlaggedQuestion[], changes: Change[]): FlaggedQuestion[] {
  return changes.reduce(
    (result, { id, columns }) =>
      columns
        ? result.map((f) => (f.id === id ? { ...f, ...columns } : f))
        : result.filter((f) => f.id !== id),
    flags
  );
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
    localStorage.setItem(studyKey(COPY_KEY, student), JSON.stringify({ savedAt, flags: kept }));
  } catch (e) {
    console.warn('Could not save reviews for offline use:', e);
  }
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
    const flags = apply(answer, [
      ...queuedChanges(before),
      ...queuedChanges(syncQueue.getQueue(student)),
      ...watcher.changes,
    ]);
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

/** Saves a fresh copy for offline use. Best-effort: never rejects. */
export function refreshReviewCopy(): Promise<void> {
  const student = getStudyDataUser();
  if (student === null || !navigator.onLine) return Promise.resolve();
  let run = refreshing.get(student);
  if (!run) {
    run = fetchFlags(student)
      .then(
        () => {},
        (e) => console.warn('Could not refresh the saved reviews:', e)
      )
      .finally(() => refreshing.delete(student));
    refreshing.set(student, run);
  }
  return run;
}

/** After a grade, or a removal (null), so that going offline does not undo it. Never throws. */
export function patchReviewCopy(id: string, columns: ReviewColumns | null, student = getStudyDataUser()): void {
  const change = { id, columns };
  watchers.forEach((watcher) => {
    if (watcher.student === student) watcher.changes.push(change);
  });
  const copy = readCopy(student);
  if (copy && student !== null) writeCopy(apply(copy.flags, [change]), copy.savedAt, student);
}
