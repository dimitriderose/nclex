/**
 * The last login the server confirmed in this browser, so that the app can be opened offline.
 * It holds no credentials. Nothing here throws: storage may be blocked or hold junk.
 */

import type { AuthUser, QuestionMode } from '../types'
import { isLogoutPending } from './session'
import { SAVED_LOGIN_KEY } from './user-study-data'

const DAY_MS = 24 * 60 * 60 * 1000
// The lifetime of the server's refresh login.
const MAX_AGE_MS = 7 * DAY_MS
const QUESTION_MODES: QuestionMode[] = ['MC', 'MIXED', 'NGN']

function read(): (AuthUser & { confirmedAt: string }) | null {
  try {
    const { userId, email, role, confirmedAt, displayName, questionMode, createdAt, privacyNoticeDate } =
      JSON.parse(localStorage.getItem(SAVED_LOGIN_KEY) ?? 'null') ?? {}
    if ([userId, email, role, confirmedAt].some((value) => typeof value !== 'string' || !value)) return null
    return {
      authenticated: true,
      userId,
      email,
      role,
      confirmedAt,
      // Optional, so a missing or odd value is left out rather than spoiling the login.
      ...((typeof displayName === 'string' || displayName === null) && { displayName }),
      ...(QUESTION_MODES.includes(questionMode) && { questionMode }),
      ...(typeof createdAt === 'string' && { createdAt }),
      ...((typeof privacyNoticeDate === 'string' || privacyNoticeDate === null) && { privacyNoticeDate }),
    }
  } catch {
    return null
  }
}

export function saveLogin(user: AuthUser): void {
  const { userId, email, role, displayName, questionMode, createdAt, privacyNoticeDate } = user
  try {
    const confirmedAt = new Date().toISOString()
    const login = { userId, email, role, displayName, questionMode, createdAt, privacyNoticeDate, confirmedAt }
    localStorage.setItem(SAVED_LOGIN_KEY, JSON.stringify(login))
  } catch (e) {
    console.warn('Could not save the login:', e)
  }
}

export function loadSavedLogin(): AuthUser | null {
  const saved = read()
  if (!saved || isLogoutPending()) return null
  const { confirmedAt, ...user } = saved
  const age = Date.now() - Date.parse(confirmedAt)
  // A date well in the future means that the clock or the entry is wrong. NaN fails both.
  if (!(age <= MAX_AGE_MS && age >= -DAY_MS)) return null
  return user
}

/** With `userId`, a login saved for someone else is kept: another tab may just have saved it. */
export function clearSavedLogin(userId?: string): void {
  if (userId !== undefined && read()?.userId !== userId) return
  try {
    localStorage.removeItem(SAVED_LOGIN_KEY)
  } catch (e) {
    console.warn('Could not remove the saved login:', e)
  }
}
