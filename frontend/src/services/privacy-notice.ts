/** What the app says about an announced privacy change, and which notices were closed here. */

import type { PrivacyChange } from '../data/privacy-change'
import type { AuthUser } from '../types'
import { daysBetween, formatDay, localDay } from './dates'
import { studyKey } from './user-study-data'

// How long Settings and the policy still mention a change that has taken effect.
const MENTIONED_AFTER_DAYS = 30
const CLOSED_KEY = 'nclex:privacy_notice'
// For when storage is full or blocked, so that the pop-up stays closed until a reload.
const closedThisLoad = new Set<string>()

export const hasTakenEffect = (change: PrivacyChange) => localDay() >= change.effectiveOn

export const longDate = (day: string) => formatDay(day, { month: 'long', day: 'numeric', year: 'numeric' })

export const noticeText = (change: PrivacyChange) => (hasTakenEffect(change) ? change.after : change.before)

/** Whether Settings and the policy page still mention the change. */
export const isMentioned = (change: PrivacyChange) =>
  daysBetween(change.effectiveOn, localDay()) <= MENTIONED_AFTER_DAYS

export function wasClosedHere(userId: string, change: PrivacyChange): boolean {
  const key = studyKey(CLOSED_KEY, userId)
  if (closedThisLoad.has(`${key} ${change.effectiveOn}`)) return true
  try {
    return localStorage.getItem(key) === change.effectiveOn
  } catch (e) {
    console.warn('Could not read whether the privacy notice was closed:', e)
    return false
  }
}

export function noteClosedHere(userId: string, change: PrivacyChange): void {
  const key = studyKey(CLOSED_KEY, userId)
  closedThisLoad.add(`${key} ${change.effectiveOn}`)
  try {
    localStorage.setItem(key, change.effectiveOn)
  } catch (e) {
    console.warn('Could not save that the privacy notice was closed:', e)
  }
}

/** Whether this student is owed the pop-up, wherever they are in the app. */
export function isNoticeDue(user: AuthUser, change: PrivacyChange): boolean {
  // With no creation date (a login saved by an earlier version), they may be new: wait for the server.
  if (!user.createdAt || localDay(new Date(user.createdAt)) >= change.announcedOn) return false
  return user.privacyNoticeDate !== change.effectiveOn && !wasClosedHere(user.userId, change)
}
