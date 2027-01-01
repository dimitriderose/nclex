/**
 * Frontend question generation service
 * Interfaces with backend /api/questions endpoints and manages question state
 */

import type { GeneratedQuestion, QuestionType, NCJMMStep } from '../types/content';
import { ApiError } from './api';
import { apiFetch } from './session';
import { gatewayMessage } from './unreachable';
import { selectAllTally } from './select-all';

const BASE_URL = '/api';

async function authedFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await apiFetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const error = new ApiError(
      body ? body.message || `Request failed: ${response.status}` : gatewayMessage(response.status) ?? 'Request failed',
      response.status
    );
    // 'offline' is what the service worker and session.ts answer with in the server's place.
    error.fromServer = !!body?.message && body.error !== 'offline';
    throw error;
  }
  return response;
}

export interface GenerateOptions {
  topic: string;
  questionType?: QuestionType;
  difficulty?: 'easy' | 'medium' | 'hard';
  ncjmmStep?: NCJMMStep;
  subtopic?: string;
  context?: Record<string, unknown>;
  /** Bank questions not to return. The server refuses more than 500, or any that isn't a UUID. */
  excludeIds?: string[];
}

export interface BatchGenerateOptions {
  topics: string[];
  count?: number;
  questionTypes?: QuestionType[];
  difficulty?: 'easy' | 'medium' | 'hard';
  ncjmmStep?: NCJMMStep;
  subtopic?: string;
  excludeIds?: string[];
  /** Not asked for by the student: the server leaves part of their hourly Claude allowance unused. */
  background?: boolean;
  /** Only questions already in the bank, possibly none: quick, and no Claude calls. */
  savedOnly?: boolean;
}

export const questionService = {
  async generate(options: GenerateOptions): Promise<GeneratedQuestion> {
    const res = await authedFetch('/questions/generate', {
      method: 'POST',
      body: JSON.stringify({
        topic: options.topic,
        questionType: options.questionType || 'mc',
        difficulty: options.difficulty || 'medium',
        ncjmmStep: options.ncjmmStep,
        subtopic: options.subtopic,
        context: options.context,
        excludeIds: options.excludeIds,
      }),
    });
    return res.json();
  },

  async generateBatch(options: BatchGenerateOptions): Promise<GeneratedQuestion[]> {
    const res = await authedFetch('/questions/generate/batch', {
      method: 'POST',
      body: JSON.stringify({
        topics: options.topics,
        count: options.count || 5,
        questionTypes: options.questionTypes || ['mc'],
        difficulty: options.difficulty || 'medium',
        ncjmmStep: options.ncjmmStep,
        subtopic: options.subtopic,
        excludeIds: options.excludeIds,
        background: options.background,
        savedOnly: options.savedOnly,
      }),
    });
    return res.json();
  },

  async getSubtopics(topic: string): Promise<string[]> {
    const res = await authedFetch(`/questions/subtopics?${new URLSearchParams({ topic })}`);
    return res.json();
  },

  /**
   * Records a Practice-mode attempt on a bank question (POST /api/questions/{id}/attempt).
   * Drives both attempt-history and server-side auto-flagging of wrong answers — the
   * client doesn't need to duplicate that logic. A repeat with the same `attemptedAt` is
   * ignored by the server. Questions served from the offline bank/fallback path may lack a
   * bank id the server recognizes, which it answers with 404 or 400.
   */
  async recordAttempt(questionId: string, correct: boolean, attemptedAt: string, credit?: number): Promise<void> {
    const res = await authedFetch(`/questions/${questionId}/attempt`, {
      method: 'POST',
      // Missing on an answer queued before credit was sent: the server goes by `correct`.
      body: JSON.stringify({ correct, attemptedAt, credit }),
    });
    // A Wi-Fi sign-in page answers 200 with HTML: reading it fails, so the answer is kept.
    await res.json();
  },

  /** A select-all answer's credit, 0 to 1: see selectAllTally. */
  scoreSATA(selectedIds: string[], options: { id: string; isCorrect: boolean }[]): number {
    const { points, of } = selectAllTally(options.filter((o) => o.isCorrect).map((o) => o.id), selectedIds);
    return of ? points / of : 0;
  },

  /**
   * Score a dosage calculation answer. Never accepts one more than 5% off, so that the
   * default tolerance can't pass a wrong small dose. The exam's gradeAnswer has the same rule.
   */
  scoreDosage(answer: number, correct: number, tolerance?: number): boolean {
    const tol = Math.min(tolerance || 0.1, 0.05 * correct);
    return Math.abs(answer - correct) <= tol + 1e-9;
  },

  /**
   * Score a standard MC question
   */
  scoreMC(selectedId: string, options: { id: string; isCorrect: boolean }[]): boolean {
    const selected = options.find((o) => o.id === selectedId);
    return selected?.isCorrect ?? false;
  },
};
