/**
 * Offline question bank management
 * Stores 85 pre-generated questions in localStorage for offline use. With the saved case studies
 * (offline-cases.ts), they make up the 100 of the PRD.
 */

import { ANY_TOPIC, PRACTICE_TOPICS } from '../types/content';
import type { GeneratedQuestion, NCJMMStep, QuestionType } from '../types/content';
import { api } from './api';
import { offlineCases } from './offline-cases';
import { offlineSaved } from './offline-saved';
import { questionService } from './question-service';
import { isViewingStudent } from './session';
import { getStudyDataUser, studyKey } from './user-study-data';

const BANK_KEY = 'nclex:offline_bank';
const BANK_META_KEY = 'nclex:offline_bank_meta';
const FAILED_AT_KEY = 'nclex:offline_bank_failed_at';
// The server's Claude allowance is hourly, so trying sooner could use up the next one too.
const RETRY_WAIT_MS = 60 * 60 * 1000;
// In a row. One may be about a single group, such as nginx's 504 for a slow one.
const MAX_REFUSALS = 2;
// Banks before version 2 held multiple choice only. Those before 3 may have "Oral Antidiabetics", since renamed.
const BANK_VERSION = 3;
// Signed-off policy (March 2026 PRD) is a 24-hour regeneration window —
// was previously mismatched at 7 days, leaving the bank stale far longer than playtesters agreed to.
const BANK_MAX_AGE_DAYS = 1;

const PHARMACOLOGY = ['Pharmacological Therapies'];
// PRD §5.11, less its case studies. `weakest` stands for the student's weakest topics.
const COMPOSITION: { type: QuestionType; count: number; topics: string[] | 'weakest' }[] = [
  { type: 'mc', count: 20, topics: 'weakest' },
  { type: 'sata', count: 20, topics: PRACTICE_TOPICS },
  { type: 'pharmacology', count: 15, topics: PHARMACOLOGY },
  { type: 'dosage', count: 15, topics: PHARMACOLOGY },
  { type: 'mc', count: 15, topics: PRACTICE_TOPICS },
];
const BANK_SIZE = COMPOSITION.reduce((total, slot) => total + slot.count, 0);
// Fewer answers than this say too little about a topic.
const MIN_ANSWERS_TO_RANK = 10;
const WEAKEST_TOPICS = 3;
// The server's limit, and the only form of id it accepts.
const MAX_EXCLUDE_IDS = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The server writes a batch's new questions one after another, two Claude calls each, and nginx
// gives up on a request after 120s. Small chunks (round-robin across PRACTICE_TOPICS per request)
// stay inside that while still reaching the whole bank.
const POPULATE_BATCH_SIZE = 5;

// "Beta-Blockers" and "beta blockers" are the same sub-topic.
const normalise = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

async function weakestTopics(): Promise<string[]> {
  if (getStudyDataUser() === null) return PRACTICE_TOPICS;
  try {
    const { topics } = await api.getProgress();
    const weakest = topics
      .filter((t) => t.total >= MIN_ANSWERS_TO_RANK && PRACTICE_TOPICS.includes(t.topic))
      .sort((a, b) => a.correct / a.total - b.correct / b.total)
      .slice(0, WEAKEST_TOPICS)
      .map((t) => t.topic);
    return weakest.length > 0 ? weakest : PRACTICE_TOPICS;
  } catch (e) {
    console.warn('Offline bank population: progress unavailable, using all topics', e);
    return PRACTICE_TOPICS;
  }
}

/** The old bank, less one question of the same type for each new one, then the new ones. */
function merge(old: GeneratedQuestion[], added: GeneratedQuestion[]): GeneratedQuestion[] {
  const ids = new Set(added.map((q) => q.id));
  const toDrop = new Map<string, number>();
  for (const { type } of added) toDrop.set(type, (toDrop.get(type) ?? 0) + 1);
  const kept = old.filter((q) => {
    if (ids.has(q.id)) return false;
    const drop = toDrop.get(q.type) ?? 0;
    if (drop === 0) return true;
    toDrop.set(q.type, drop - 1);
    return false;
  });
  return [...kept, ...added];
}

/** No answer from the server, or the 503 that session.ts and sw.js give in place of one. */
function isUnreachable(e: unknown): boolean {
  const { status } = (e ?? {}) as { status?: number };
  return status === undefined || status === 503;
}

/** `added`, with old questions of each type that came up short filling the gap. */
function topUp(old: GeneratedQuestion[], added: GeneratedQuestion[]): GeneratedQuestion[] {
  const ids = new Set(added.map((q) => q.id));
  const missing = new Map<string, number>();
  for (const { type, count } of COMPOSITION) missing.set(type, (missing.get(type) ?? 0) + count);
  for (const { type } of added) missing.set(type, (missing.get(type) ?? 0) - 1);
  const kept = old.filter((q) => {
    const short = missing.get(q.type) ?? 0;
    if (short <= 0 || ids.has(q.id)) return false;
    missing.set(q.type, short - 1);
    return true;
  });
  return [...kept, ...added];
}

function waitingToRetry(): boolean {
  try {
    const since = Date.now() - Date.parse(localStorage.getItem(studyKey(FAILED_AT_KEY)) ?? '');
    // False for no time or an unreadable one (NaN), and for one in the future.
    return since >= 0 && since < RETRY_WAIT_MS;
  } catch {
    return false;
  }
}

/** Null forgets the last failed refill. Never throws. */
function setFailedAt(time: string | null): void {
  try {
    if (time) localStorage.setItem(studyKey(FAILED_AT_KEY), time);
    else localStorage.removeItem(studyKey(FAILED_AT_KEY));
  } catch (e) {
    console.warn('Could not save when the offline bank refill failed:', e);
  }
}

let regenerating: Promise<boolean> | null = null;
// The early fill under way, which a refill waits for.
let filling: Promise<boolean> | null = null;
// By student. Not saved, so each is filled once every time the app is opened. A run that failed
// or was interrupted is forgotten, so that the next call tries again.
const earlyFills = new Map<string, Promise<boolean>>();

interface BankMeta {
  generatedAt: string;
  count: number;
  topics: string[];
  version: number;
}

export const offlineBank = {
  getBank(): GeneratedQuestion[] {
    try {
      const raw = localStorage.getItem(BANK_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  setBank(
    questions: GeneratedQuestion[],
    stamp = { generatedAt: new Date().toISOString(), version: BANK_VERSION }
  ): void {
    try {
      localStorage.setItem(BANK_KEY, JSON.stringify(questions));
      const meta: BankMeta = {
        ...stamp,
        count: questions.length,
        topics: [...new Set(questions.map((q) => q.topic))],
      };
      localStorage.setItem(BANK_META_KEY, JSON.stringify(meta));
    } catch (e) {
      console.warn('Failed to save offline bank (quota?):', e);
    }
    offlineSaved.changed();
  },

  getMeta(): BankMeta | null {
    try {
      const raw = localStorage.getItem(BANK_META_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  /**
   * Determine if the offline bank needs regeneration
   * Reasons: empty, too old, too small, version mismatch
   */
  shouldRegenerateBank(): boolean {
    const meta = this.getMeta();
    if (!meta) return true;

    // Bank is too small
    if (meta.count < BANK_SIZE * 0.5) return true;

    // Bank is too old
    const age = Date.now() - new Date(meta.generatedAt).getTime();
    const maxAge = BANK_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
    if (age > maxAge) return true;

    // Version mismatch
    if (meta.version < BANK_VERSION) return true;

    return false;
  },

  /**
   * Get a random question from the offline bank, optionally filtered by topic, clinical
   * judgment step and sub-topic. A question type is preferred, not required: an unshown question
   * of another type beats a repeat. shownIds (oldest first) are repeated only when nothing else is left.
   */
  getRandomQuestion(
    topic?: string,
    shownIds: string[] = [],
    { ncjmmStep, subtopic, questionType }: { ncjmmStep?: NCJMMStep; subtopic?: string; questionType?: QuestionType } = {},
  ): GeneratedQuestion | null {
    let bank = this.getBank();
    if (topic && topic !== ANY_TOPIC) {
      bank = bank.filter((q) => q.topic.toLowerCase().includes(topic.toLowerCase()));
    }
    if (ncjmmStep) {
      bank = bank.filter((q) => q.ncjmmStep === ncjmmStep);
    }
    if (subtopic) {
      bank = bank.filter((q) => normalise(q.subtopic ?? '') === normalise(subtopic));
    }
    if (bank.length === 0) return null;
    const ofType = bank.filter((q) => q.type === questionType);
    const shown = new Set(shownIds);
    let pool = ofType.filter((q) => !shown.has(q.id));
    if (pool.length === 0) pool = bank.filter((q) => !shown.has(q.id));
    if (pool.length === 0) {
      const repeats = ofType.length > 0 ? ofType : bank;
      pool = repeats.filter((q) => q.id !== shownIds[shownIds.length - 1]);
      if (pool.length === 0) pool = repeats;
    }
    return pool[Math.floor(Math.random() * pool.length)];
  },

  /**
   * Remove a question from the bank (used questions)
   */
  removeQuestion(questionId: string): void {
    const bank = this.getBank().filter((q) => q.id !== questionId);
    this.setBank(bank);
  },

  getBankSize(): number {
    return this.getBank().length;
  },

  /**
   * Populate the offline bank per PRD §5.11: fetch BANK_SIZE questions in the composition
   * above (bank-first server-side, so this mostly reuses existing generated_questions rows
   * rather than spending fresh Claude calls). Intended to run on session end when
   * shouldRegenerateBank() is true (see useOnlineStatus's session-end trigger).
   *
   * The tab is often closed part way, so each batch is saved as it arrives. A refused
   * request ends its part of the composition, and a second in a row ends the run. A part also
   * ends once every topic in it has given nothing new. If the run got to the end with at least
   * half the target, the old questions go, except where a type came up short. A run that
   * leaves the bank due is noted, so that maybeRegenerateBank waits before the next.
   *
   * The run stops, with nothing noted, when the server can't be reached, the signed-in student
   * changes or an admin starts viewing one.
   */
  async populateBank(): Promise<GeneratedQuestion[]> {
    const student = getStudyDataUser();
    const interrupted = () => getStudyDataUser() !== student || isViewingStudent();
    const old = this.getBank();
    const meta = this.getMeta();
    const stale = { generatedAt: meta?.generatedAt ?? new Date(0).toISOString(), version: meta?.version ?? 0 };
    const weakest = await weakestTopics();
    const collected: GeneratedQuestion[] = [];
    const taken = new Set<string>();
    let stopped = false;
    let refusals = 0;

    slots: for (const slot of COMPOSITION) {
      const pool = slot.topics === 'weakest' ? weakest : slot.topics;
      let topicsWithNothing = 0;
      for (let asked = 0; asked < slot.count; asked += POPULATE_BATCH_SIZE) {
        if (interrupted()) {
          stopped = true;
          break slots;
        }
        const count = Math.min(POPULATE_BATCH_SIZE, slot.count - asked);
        const topics = Array.from(
          { length: Math.min(count, pool.length) },
          (_, i) => pool[(asked + i) % pool.length]
        );
        const excludeIds = [...taken].filter((id) => UUID.test(id)).slice(-MAX_EXCLUDE_IDS);
        try {
          const batch = await questionService.generateBatch({
            topics,
            count,
            questionTypes: [slot.type],
            difficulty: 'medium',
            background: true,
            ...(excludeIds.length > 0 ? { excludeIds } : {}),
          });
          refusals = 0;
          const fresh = batch.filter((q) => {
            if (taken.has(q.id)) return false;
            taken.add(q.id);
            return true;
          });
          if (fresh.length === 0) {
            topicsWithNothing += topics.length;
            if (topicsWithNothing >= pool.length) break;
            continue;
          }
          topicsWithNothing = 0;
          collected.push(...fresh);
          this.setBank(merge(old, collected), stale);
        } catch (e) {
          console.warn('Offline bank population: batch failed, keeping what we have', e);
          stopped = isUnreachable(e);
          if (stopped || ++refusals === MAX_REFUSALS) break slots;
          break;
        }
      }
    }

    if (stopped || interrupted()) return collected;
    if (refusals < MAX_REFUSALS && collected.length >= BANK_SIZE * 0.5) {
      this.setBank(topUp(old, collected));
    }
    setFailedAt(this.shouldRegenerateBank() ? new Date().toISOString() : null);
    return collected;
  },

  /**
   * For soon after the app opens, as signal may be lost before the tab is ever hidden: gives a
   * bank that is empty or under half full what the server already has saved, and saves the case
   * studies. No Claude calls are made. Once per student; later calls share that run, unless it
   * failed or was interrupted. Resolves to whether anything was saved, and never rejects.
   */
  fillFromSaved(): Promise<boolean> {
    const student = getStudyDataUser();
    if (student === null || isViewingStudent()) return Promise.resolve(false);
    const known = earlyFills.get(student);
    if (known) return known;

    const earlier = [filling, regenerating];
    const interrupted = () => getStudyDataUser() !== student || isViewingStudent();
    let clean = false;
    // Set only when there are questions to save, so that the saving sign is not up for nothing.
    let done: (() => void) | undefined;
    const fill: Promise<boolean> = (async () => {
      await Promise.allSettled(earlier);
      if (interrupted()) return false;
      const small = this.getBankSize() < BANK_SIZE * 0.5;
      const cases = small || offlineCases.getCases().length === 0 ? offlineCases.refresh() : undefined;
      let saved = false;
      let failed = false;
      if (small) {
        done = offlineSaved.begin();
        const weakest = await weakestTopics();
        const old = this.getBank();
        // Dated as never refilled, so that the full refill is still due.
        const stamp = { generatedAt: new Date(0).toISOString(), version: this.getMeta()?.version ?? BANK_VERSION };
        const collected: GeneratedQuestion[] = [];
        for (const slot of COMPOSITION) {
          if (interrupted()) {
            failed = true;
            break;
          }
          const excludeIds = collected.map((q) => q.id).filter((id) => UUID.test(id));
          try {
            // One request a slot: saved questions come at once.
            const batch = await questionService.generateBatch({
              topics: slot.topics === 'weakest' ? weakest : slot.topics,
              count: slot.count,
              questionTypes: [slot.type],
              difficulty: 'medium',
              savedOnly: true,
              ...(excludeIds.length > 0 ? { excludeIds } : {}),
            });
            if (batch.length === 0) continue;
            collected.push(...batch);
            this.setBank(merge(old, collected), stamp);
            saved = true;
          } catch (e) {
            console.warn('Could not save questions for offline use:', e);
            failed = true;
            break;
          }
        }
        // Old questions go only once every part has been asked for, and never to leave fewer.
        if (saved && !failed && !interrupted()) {
          const filled = topUp(old, collected);
          if (filled.length >= old.length) this.setBank(filled, stamp);
        }
      }
      // Undefined when not asked for, null when the request failed.
      const refreshed = await cases;
      clean = !failed && refreshed !== null && !interrupted();
      return Boolean(refreshed) || saved;
    })()
      .catch((e) => {
        console.warn('Could not save questions for offline use:', e);
        return false;
      })
      .finally(() => {
        done?.();
        if (filling === fill) filling = null;
        if (!clean) earlyFills.delete(student);
      });
    filling = fill;
    earlyFills.set(student, fill);
    return fill;
  },

  /**
   * Convenience wrapper: regenerate the bank only if it's due (per shouldRegenerateBank),
   * and save the case studies with it, or when none are saved. Safe to call opportunistically
   * (e.g., on session end / going offline): it does nothing when signed out or while an admin
   * is viewing a student, and for an hour after a refill that left the bank due it fetches no
   * questions. Calls that arrive during a run share it. An early fill under way goes first.
   */
  maybeRegenerateBank(): Promise<boolean> {
    if (getStudyDataUser() === null || isViewingStudent()) return Promise.resolve(false);
    regenerating ??= (async () => {
      if (filling) {
        await filling;
        if (getStudyDataUser() === null || isViewingStudent()) return false;
      }
      const due = this.shouldRegenerateBank() && !waitingToRetry();
      // Alongside the bank, so that closing the tab part way still leaves them saved.
      const cases = due || offlineCases.getCases().length === 0 ? offlineCases.refresh() : undefined;
      const added = due ? await offlineSaved.during(() => this.populateBank()) : [];
      await cases;
      return added.length > 0;
    })().finally(() => {
      regenerating = null;
    });
    return regenerating;
  },

  clearBank(): void {
    localStorage.removeItem(BANK_KEY);
    localStorage.removeItem(BANK_META_KEY);
    setFailedAt(null);
    offlineSaved.changed();
  },
};
