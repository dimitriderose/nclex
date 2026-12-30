/**
 * The server's built-in case studies, saved for offline use. Like the question bank, they are
 * shared content and not any one student's data.
 */

import type { NGNCaseStudy } from '../types/content';
import { apiFetch } from './session';

const CASES_KEY = 'nclex:offline_cases';

export const offlineCases = {
  getCases(): NGNCaseStudy[] {
    try {
      const cases = JSON.parse(localStorage.getItem(CASES_KEY) ?? '[]');
      return Array.isArray(cases) ? cases : [];
    } catch {
      return [];
    }
  },

  /** A failure keeps the cases already saved. Never rejects. */
  async refresh(): Promise<void> {
    try {
      const res = await apiFetch('/api/ngn/built-in', { credentials: 'include' });
      if (!res.ok) return;
      const cases: unknown = await res.json();
      // An empty list counts: every case may have been pulled.
      if (Array.isArray(cases)) localStorage.setItem(CASES_KEY, JSON.stringify(cases));
    } catch (e) {
      console.warn('Could not save case studies for offline use:', e);
    }
  },
};
