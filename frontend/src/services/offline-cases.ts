/**
 * The server's built-in case studies, saved for offline use. Like the question bank, they are
 * shared content and not any one student's data.
 */

import type { NGNCaseStudy } from '../types/content';
import { offlineSaved } from './offline-saved';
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

  /**
   * Fetches the cases and saves them. Resolves to null on failure, which keeps the cases already
   * saved; the list is returned even when it cannot be saved. Never rejects.
   */
  refresh(): Promise<NGNCaseStudy[] | null> {
    return offlineSaved.during(fetchAndSave);
  },
};

async function fetchAndSave(): Promise<NGNCaseStudy[] | null> {
  let cases: NGNCaseStudy[];
  try {
    const res = await apiFetch('/api/ngn/built-in', { credentials: 'include' });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    // An empty list counts: every case may have been pulled.
    if (!Array.isArray(body)) return null;
    cases = body;
  } catch (e) {
    console.warn('Could not load the built-in case studies:', e);
    return null;
  }
  try {
    localStorage.setItem(CASES_KEY, JSON.stringify(cases));
  } catch (e) {
    console.warn('Could not save case studies for offline use:', e);
  }
  return cases;
}
