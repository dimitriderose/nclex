/**
 * Sync queue for offline operations
 * Queues stats/flags operations when offline, flushes on reconnect
 */

import type { AuthUser, FlaggedQuestion } from '../types';
import type { SyncQueueItem } from '../types/content';
import type { StudentFlagCategory } from '../types';
import { api } from './api';
import { regrade, type StandInGrade, type toColumns } from './sm2';
import { questionService } from './question-service';
import { endSession, withTimeout } from './session';
import { getStudyDataUser, studyKey, watchForStudyDataClear } from './user-study-data';

const QUEUE_KEY = 'nclex:sync_queue';
const MAX_RETRIES = 3;
const CHECK_TIMEOUT_MS = 90_000;

/** Stands in for the id of the flag the server will make for a miss it has yet to hear of. */
const PENDING_MISS = 'missed:';
export const pendingMissId = (questionId: string) => `${PENDING_MISS}${questionId}`;
export const isPendingMiss = (flagId: string) => flagId.startsWith(PENDING_MISS);

// The server's flag for a miss as it was before this tab first sent it a grade, for changing that grade.
const beforeGrade = new Map<string, FlaggedQuestion>();

const inFlight = new Map<string, Promise<{ success: number; failed: number }>>();

/**
 * Tabs share cookies, so this tab may still show a student after another has signed in as
 * someone else. Ask the server before sending what was stored for them. If it says that
 * someone else or nobody is signed in, this tab's session is over.
 */
export async function isSignedInAs(userId: string): Promise<AuthUser | null> {
  try {
    // A request that never settles would hold up every later sync.
    const me = await withTimeout(CHECK_TIMEOUT_MS, (signal) =>
      Promise.race([
        api.getMe(),
        new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
      ])
    );
    if (me.authenticated === true && me.userId === userId) return me as unknown as AuthUser;
    // Still renewable means that the server could not be reached to renew it.
    if (!me.renewable && getStudyDataUser() === userId) endSession();
  } catch {
    // Unreachable: the login may well be fine.
  }
  return null;
}

// A timeout, an expired login or an unreachable server says nothing about the item itself.
export function isTransient(e: unknown): boolean {
  const { status, name } = (e ?? {}) as { status?: number; name?: string };
  // SyntaxError: a Wi-Fi sign-in page answered instead of the server.
  return e instanceof TypeError || e instanceof SyntaxError || name === 'AbortError' || status === 401 || status === 403 || status === 503;
}

// A queued item outlives a server fault or a busy server, so neither counts against it.
export function keepsQueued(e: unknown): boolean {
  const { status = 0 } = (e ?? {}) as { status?: number };
  return isTransient(e) || status >= 500 || status === 408 || status === 429;
}

const queueListeners = new Set<() => void>();

/** Told when this tab changes a queue. */
export function onSyncQueueChange(listener: () => void): () => void {
  queueListeners.add(listener);
  return () => { queueListeners.delete(listener); };
}

const doneListeners = new Set<(id: string, sent: boolean) => void>();

/** Told when a flush is finished with an item: sent, or given up on. */
export function onSyncItemDone(listener: (id: string, sent: boolean) => void): () => void {
  doneListeners.add(listener);
  return () => { doneListeners.delete(listener); };
}

const itemDone = (id: string, sent: boolean) => doneListeners.forEach((listener) => listener(id, sent));

export const syncQueue = {
  getQueue(student = getStudyDataUser()): SyncQueueItem[] {
    try {
      const raw = localStorage.getItem(studyKey(QUEUE_KEY, student));
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  saveQueue(queue: SyncQueueItem[], student = getStudyDataUser()): void {
    localStorage.setItem(studyKey(QUEUE_KEY, student), JSON.stringify(queue));
    queueListeners.forEach((listener) => listener());
  },

  /**
   * Add an operation to the sync queue of the student who did the work. After an await, pass
   * the student captured before it. Returns the item's id.
   */
  enqueue(type: SyncQueueItem['type'], payload: Record<string, unknown>, student = getStudyDataUser()): string {
    const queue = this.getQueue(student);
    const item: SyncQueueItem = {
      id: crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      type,
      payload,
      createdAt: new Date().toISOString(),
      retries: 0,
    };
    queue.push(item);
    this.saveQueue(queue, student);
    return item.id;
  },

  /** Take out an operation that has been sent by other means. */
  remove(id: string, student: string | null): void {
    const queue = this.getQueue(student);
    const remaining = queue.filter((item) => item.id !== id);
    // Writing when nothing matched would recreate the key of a cleared account.
    if (remaining.length < queue.length) this.saveQueue(remaining, student);
  },

  /** The question's flag change that has yet to be sent, if any. */
  queuedQuestionFlag(questionId: string, student = getStudyDataUser()): SyncQueueItem | undefined {
    return this.getQueue(student).find(
      (item) => item.type === 'question_flag' && item.payload.questionId === questionId
    );
  },

  removeQuestionFlag(questionId: string, student = getStudyDataUser()): void {
    const queued = this.queuedQuestionFlag(questionId, student);
    if (queued) this.remove(queued.id, student);
  },

  /** The flag's review that has yet to be sent, if any. */
  queuedFlagReview(flagId: string, student = getStudyDataUser()): SyncQueueItem | undefined {
    return this.getQueue(student).find((item) => item.type === 'flag_review' && item.payload.id === flagId);
  },

  /** A flag has one queued review: this one replaces any older one. Returns the item's id. */
  enqueueFlagReview(payload: { id: string } & Record<string, unknown>, student = getStudyDataUser()): string {
    const older = this.queuedFlagReview(payload.id, student);
    const id = this.enqueue('flag_review', payload, student);
    if (older) this.remove(older.id, student);
    return id;
  },

  removeFlagReview(flagId: string, student = getStudyDataUser()): void {
    const queued = this.queuedFlagReview(flagId, student);
    if (queued) this.remove(queued.id, student);
  },

  /**
   * Flush the queue - process all pending operations
   * Returns number of successful operations.
   * Callers that arrive while the same student's flush is running share its result.
   */
  flush(): Promise<{ success: number; failed: number }> {
    const student = getStudyDataUser();
    if (student === null) return Promise.resolve({ success: 0, failed: 0 });
    let run = inFlight.get(student);
    if (!run) {
      run = this.sendQueued(student).finally(() => inFlight.delete(student));
      inFlight.set(student, run);
    }
    return run;
  },

  /** Waits for the student's running flush, if any. */
  async settled(student: string | null): Promise<void> {
    if (student !== null) await inFlight.get(student);
  },

  async sendQueued(student: string): Promise<{ success: number; failed: number }> {
    const queue = this.getQueue(student);
    if (queue.length === 0) return { success: 0, failed: 0 };

    let success = 0;
    let failed = 0;
    const done = new Set<string>();
    const retried = new Map<string, number>();

    const cleared = watchForStudyDataClear();
    if (!(await isSignedInAs(student))) return { success, failed };

    for (const item of queue) {
      // The account was deleted mid-flush: send and save nothing more.
      if (cleared()) return { success, failed };
      // The rest waits until this student is signed in again.
      if (getStudyDataUser() !== student) break;
      // A newer choice or grade has replaced this one since the flush began.
      const replaceable = item.type === 'question_flag' || item.type === 'flag_review';
      if (replaceable && !this.getQueue(student).some((q) => q.id === item.id)) continue;

      try {
        await this.processItem(item, student);
        success++;
        done.add(item.id);
        itemDone(item.id, true);
      } catch (e) {
        console.warn(`Sync failed for ${item.type}:`, e);
        const { status } = (e ?? {}) as { status?: number };
        // The flag is gone, so there is nothing left to send.
        const flagItem = item.type === 'flag_review' || item.type === 'flag_delete';
        if (flagItem && status === 404 && getStudyDataUser() === student) {
          done.add(item.id);
          if (item.type === 'flag_delete') success++;
          continue;
        }
        // Nor does a refusal that arrives after the student has changed.
        if (!keepsQueued(e) && getStudyDataUser() === student) {
          const retries = item.retries + 1;
          // An attempt on a question that the server does not have will never be taken.
          const refused = item.type === 'attempt_record' && (status === 400 || status === 404);
          if (!refused && retries < MAX_RETRIES) {
            retried.set(item.id, retries);
          } else {
            done.add(item.id);
            itemDone(item.id, false);
          }
        }
        failed++;
      }
    }

    if (cleared()) return { success, failed };
    // Read again: items may have been enqueued while we were sending.
    const remaining = this.getQueue(student)
      .filter((item) => !done.has(item.id))
      .map((item) => ({ ...item, retries: retried.get(item.id) ?? item.retries }));
    this.saveQueue(remaining, student);
    return { success, failed };
  },

  /** The server's flag for a miss that was graded or removed before the server had heard of it. */
  async serverMissFlag(id: string, student: string | null): Promise<FlaggedQuestion> {
    const questionId = id.slice(PENDING_MISS.length);
    const flags = await api.getFlags();
    // Bank questions are shared, so another student may have a flag on this one.
    const theirs = flags.every((f) => !f.userId || f.userId === student);
    const changed = () => new TypeError('The student has changed');
    if (getStudyDataUser() !== student || !theirs) throw changed();
    const flag = flags.find((f) => f.questionId === questionId && f.category === 'WRONG');
    if (flag) return flag;
    const unsent = this.getQueue(student).some((i) => i.type === 'attempt_record' && i.payload.questionId === questionId);
    // Waits for the attempt; with none left to send, there is no flag to change.
    if (unsent) throw new TypeError('The miss has not been sent');
    // An empty answer may be another student's, with no flags to give them away.
    if (student === null || !(await isSignedInAs(student))) throw changed();
    throw Object.assign(new Error('No such flag'), { status: 404 });
  },

  /**
   * Process a single queue item
   */
  async processItem(item: SyncQueueItem, student = getStudyDataUser()): Promise<void> {
    switch (item.type) {
      case 'stats_update':
        await api.updateStats(item.payload);
        break;
      case 'flag_create':
        await api.createFlag(item.payload as Parameters<typeof api.createFlag>[0]);
        break;
      case 'flag_update': {
        const { id, ...data } = item.payload as { id: string } & Record<string, unknown>;
        await api.updateFlag(id, data);
        break;
      }
      case 'flag_delete': {
        const id = item.payload.id as string;
        await api.deleteFlag(isPendingMiss(id) ? (await this.serverMissFlag(id, student)).id : id);
        break;
      }
      case 'flag_review': {
        const { id, grades, replaces, ...data } = item.payload as
          { id: string; grades?: StandInGrade[]; replaces?: string[] } & ReturnType<typeof toColumns>;
        if (!isPendingMiss(id)) {
          await api.updateFlagReview(id, data);
          break;
        }
        const flag = await this.serverMissFlag(id, student);
        // A retry after a lost answer finds the flag already graded, which is not "before".
        const held = Date.parse(flag.lastReviewedAt ?? '');
        if (!replaces && !grades?.some(([, at]) => Date.parse(at) === held)) beforeGrade.set(flag.id, flag);
        const columns = regrade(flag, data, grades, replaces, beforeGrade.get(flag.id));
        if (columns) await api.updateFlagReview(flag.id, columns);
        break;
      }
      case 'history_append':
        await api.appendHistory(item.payload);
        break;
      case 'report_create':
        await api.submitReport(item.payload as Parameters<typeof api.submitReport>[0]);
        break;
      case 'case_result':
        await api.saveCaseResult(item.payload as Parameters<typeof api.saveCaseResult>[0]);
        break;
      case 'question_flag': {
        const { questionId, category } = item.payload as { questionId: string; category: StudentFlagCategory | null };
        if (category) await api.setQuestionFlag(questionId, category);
        else await api.clearQuestionFlag(questionId);
        break;
      }
      case 'attempt_record': {
        const { questionId, correct, attemptedAt, credit } = item.payload as { questionId: string; correct: boolean; attemptedAt: string; credit?: number };
        await questionService.recordAttempt(questionId, correct, attemptedAt, credit);
        break;
      }
      default:
        console.warn('Unknown sync queue item type:', item.type);
    }
  },

  getQueueLength(): number {
    return this.getQueue().length;
  },

  clearQueue(): void {
    localStorage.removeItem(studyKey(QUEUE_KEY));
  },
};
