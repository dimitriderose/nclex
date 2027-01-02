import type {
  AuthResponse,
  UserStats,
  FlaggedQuestion,
  FlagCategory,
  StudentFlagCategory,
  ClaudeMessage,
  ReadingPosition,
  BookmarkDTO,
  BookmarkSyncItem,
  HighlightDTO,
  HighlightSyncItem,
  StudyPlan,
  StudyPreferences,
  ForgotPasswordResponse,
  AccountDeletion,
  CancelDeletionRequest,
  Progress,
  CaseResultSubmission,
  QuestionMode,
  EmailChange,
  Passkey,
  PasskeyCeremony,
  PasskeyCreationOptions,
  PasskeyCredentialJson,
  PasskeyRequestOptions,
  AuthenticatorSetup,
  TwoFactorStatus,
  SecondStepProof,
} from '../types'
import type { ChapterQuery, TextbookChapter, TextbookSearch } from './textbook'
import {
  apiFetch,
  isLogoutPending,
  renewSession,
  resendPendingLogout,
  setLogoutPending,
  watchForLoginChange,
} from './session'
import { gatewayMessage, hasNoAnswer, SERVER_UNREACHABLE } from './unreachable'

const BASE_URL = '/api'
// The server's code for a passkey it no longer has.
export const UNKNOWN_PASSKEY = 'UnknownPasskeyException'
// The server's words for it. Other things are refused with a 400 too.
const WRONG_PASSWORD = 'Current password is incorrect'
export const isWrongPassword = (err: unknown) => {
  const { status, message } = (err ?? {}) as { status?: number; message?: string }
  return status === 400 && message === WRONG_PASSWORD
}
export class ApiError extends Error {
  status: number
  requestId?: string
  // The server's exception class name.
  code?: string
  // The message is the server's own, not a stand-in for a reply that had none.
  fromServer?: boolean

  constructor(message: string, status: number, requestId?: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.requestId = requestId
    this.code = code
  }
}

function backoff(attempt: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt - 1) * 1000))
}

// A retry goes out with whatever cookies are current by then, so none follows a change of login.
async function fetchWithRetry(url: string, options: RequestInit, maxAttempts = 3): Promise<Response> {
  const loginChanged = watchForLoginChange()
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= maxAttempts
    try {
      const response = await apiFetch(url, options)
      if (response.status < 500 || last) return response
      await backoff(attempt)
      if (loginChanged()) return response
    } catch (err) {
      // Network error - retry
      if (!(err instanceof TypeError) || last) throw err
      await backoff(attempt)
      if (loginChanged()) throw err
    }
  }
}

async function authedFetch(path: string, options: RequestInit = {}, maxAttempts?: number): Promise<Response> {
  const response = await fetchWithRetry(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  }, maxAttempts)

  if (response.status === 401) {
    const body = await response.json().catch(() => null)
    // The one 401 the caller has to tell apart, to say why and to tell the device.
    if (body?.error === UNKNOWN_PASSKEY) {
      throw new ApiError(body.message, 401, body.requestId, body.error)
    }
    throw new ApiError('Authentication required', 401)
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: undefined, fallback: gatewayMessage(response.status) }))
    const error = new ApiError(body.message || body.fallback || 'Request failed', response.status, body.requestId, body.error)
    // 'offline' is what the service worker and session.ts answer with in the server's place.
    error.fromServer = !!body.message && body.error !== 'offline'
    throw error
  }

  return response
}

// For requests that can't safely be repeated: if the first one worked and only the response
// was lost, a retry would report a failure for something that succeeded.
function authedFetchOnce(path: string, options: RequestInit): Promise<Response> {
  return authedFetch(path, options, 1)
}

// For passkey sign-in, where a lost connection must be told apart from the browser's own errors.
async function passkeyFetch(path: string, options: RequestInit) {
  try {
    return await (await authedFetchOnce(path, options)).json()
  } catch (err) {
    if (!hasNoAnswer(err)) throw err
    throw new ApiError(SERVER_UNREACHABLE, (err as ApiError).status ?? 0)
  }
}

// The server needs the student's zone to know which day "today" is.
function timeZoneQuery(): string {
  return `timeZone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`
}

export const api = {
  // Auth
  /** Whether creating an account needs the private sign-up link. */
  async getSignUpInfo(): Promise<{ linkRequired: boolean }> {
    const res = await authedFetchOnce('/auth/signup', {})
    return res.json()
  },

  /** `signUpCode` is the one from the private sign-up link. */
  async register(email: string, password: string, signUpCode?: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/auth/register', {
      method: 'POST',
      // The form sends nothing until the box is ticked.
      body: JSON.stringify({ email, password, ageConfirmed: true, signUpCode }),
    })
    return res.json()
  },

  async login(email: string, password: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    return res.json()
  },

  /** Finishes a password sign-in with a code from the authenticator app. */
  async secondStep(ticket: string, code: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/auth/second-step', { method: 'POST', body: JSON.stringify({ ticket, code }) })
    return res.json()
  },

  async secondStepRecovery(ticket: string, code: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/auth/second-step/recovery', {
      method: 'POST',
      body: JSON.stringify({ ticket, code }),
    })
    return res.json()
  },

  async logout(): Promise<AuthResponse> {
    setLogoutPending(true)
    // A single attempt: a late retry could sign out whoever has signed in since.
    const res = await authedFetchOnce('/auth/logout', { method: 'POST' })
    return res.json()
  },

  async getMe(): Promise<Record<string, unknown>> {
    if (isLogoutPending()) {
      await resendPendingLogout()
      if (isLogoutPending()) return { authenticated: false }
    }
    const me = await (await authedFetch('/auth/me')).json()
    if (me.authenticated || !me.renewable) return me
    // The login cookie has expired but can be renewed, e.g. the app was reopened later.
    for (let attempt = 1; ; attempt++) {
      const renewal = await renewSession()
      if (renewal === 'renewed') return (await authedFetch('/auth/me')).json()
      // No longer renewable, which tells a finished login from an unreachable server.
      if (renewal === 'over') return { ...me, renewable: false }
      if (attempt === 3) return me
      await backoff(attempt)
    }
  },

  // Account
  async forgotPassword(email: string): Promise<ForgotPasswordResponse> {
    const res = await authedFetch('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    })
    return res.json()
  },

  async resetPassword(token: string, newPassword: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    })
    return res.json()
  },

  async changePassword(currentPassword: string, newPassword: string): Promise<AuthResponse> {
    const res = await authedFetchOnce('/account/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    })
    return res.json()
  },

  async changeEmail(currentPassword: string, newEmail: string): Promise<EmailChange> {
    const res = await authedFetchOnce('/account/email', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newEmail }),
    })
    return res.json()
  },

  async updateProfile(displayName: string): Promise<{ displayName: string | null }> {
    const res = await authedFetch('/account/profile', {
      method: 'PUT',
      body: JSON.stringify({ displayName }),
    })
    return res.json()
  },

  async closePrivacyNotice(date: string): Promise<{ privacyNoticeDate: string }> {
    const res = await authedFetch('/account/privacy-notice', {
      method: 'PUT',
      body: JSON.stringify({ date }),
    })
    return res.json()
  },

  async updateQuestionMode(questionMode: QuestionMode): Promise<{ questionMode: QuestionMode }> {
    const res = await authedFetch('/account/question-mode', {
      method: 'PUT',
      body: JSON.stringify({ questionMode }),
    })
    return res.json()
  },

  async deleteAccount(confirmEmail: string): Promise<AccountDeletion> {
    const res = await authedFetchOnce('/account/delete', {
      method: 'POST',
      body: JSON.stringify({ confirmEmail }),
    })
    return res.json()
  },

  async cancelDeletion(request: CancelDeletionRequest): Promise<AuthResponse> {
    const res = await authedFetchOnce('/account/cancel-deletion', {
      method: 'POST',
      body: JSON.stringify(request),
    })
    return res.json()
  },

  // Passkeys. None of these is retried: a ceremony can only be answered once.
  async passkeyLoginOptions(): Promise<PasskeyCeremony<PasskeyRequestOptions>> {
    return passkeyFetch('/auth/passkey/options', { method: 'POST' })
  },

  async passkeyLogin(ceremonyId: string, credential: PasskeyCredentialJson): Promise<AuthResponse> {
    return passkeyFetch('/auth/passkey/login', {
      method: 'POST',
      body: JSON.stringify({ ceremonyId, credential }),
    })
  },

  async listPasskeys(): Promise<Passkey[]> {
    const res = await authedFetch('/account/passkeys')
    return res.json()
  },

  async passkeyRegistrationOptions(
    currentPassword: string,
    label: string
  ): Promise<PasskeyCeremony<PasskeyCreationOptions>> {
    const res = await authedFetchOnce('/account/passkeys/options', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, label }),
    })
    return res.json()
  },

  async registerPasskey(ceremonyId: string, credential: PasskeyCredentialJson, label: string): Promise<Passkey> {
    const res = await authedFetchOnce('/account/passkeys', {
      method: 'POST',
      body: JSON.stringify({ ceremonyId, credential, label }),
    })
    return res.json()
  },

  async renamePasskey(id: string, label: string): Promise<Passkey> {
    const res = await authedFetchOnce(`/account/passkeys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    })
    return res.json()
  },

  async removePasskey(id: string): Promise<void> {
    await authedFetchOnce(`/account/passkeys/${id}`, { method: 'DELETE' })
  },

  // Two-factor sign-in. Only the status is retried: a code works once, and new codes replace old ones.
  async getTwoFactor(): Promise<TwoFactorStatus> {
    const res = await authedFetch('/account/two-factor')
    return res.json()
  },

  async startAuthenticator(currentPassword: string): Promise<AuthenticatorSetup> {
    const res = await authedFetchOnce('/account/two-factor/app', {
      method: 'POST',
      body: JSON.stringify({ currentPassword }),
    })
    return res.json()
  },

  async confirmAuthenticator(setupId: string, code: string): Promise<TwoFactorStatus> {
    const res = await authedFetchOnce('/account/two-factor/app/confirm', {
      method: 'POST',
      body: JSON.stringify({ setupId, code }),
    })
    return res.json()
  },

  /** Replaces any codes made before. */
  async createRecoveryCodes(currentPassword: string): Promise<{ codes: string[] }> {
    const res = await authedFetchOnce('/account/two-factor/recovery-codes', {
      method: 'POST',
      body: JSON.stringify({ currentPassword }),
    })
    return res.json()
  },

  /** `recoveryCode` is one of those just shown. */
  async completeTwoFactor(recoveryCode: string): Promise<TwoFactorStatus> {
    const res = await authedFetchOnce('/account/two-factor/complete', {
      method: 'POST',
      body: JSON.stringify({ recoveryCode }),
    })
    return res.json()
  },

  async turnOffTwoFactor(proof: SecondStepProof): Promise<TwoFactorStatus> {
    const res = await authedFetchOnce('/account/two-factor/turn-off', { method: 'POST', body: JSON.stringify(proof) })
    return res.json()
  },

  // Stats
  async getStats(): Promise<UserStats> {
    const res = await authedFetch('/stats')
    return res.json()
  },

  async updateStats(data: Partial<UserStats>): Promise<UserStats> {
    const res = await authedFetch('/stats', {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    return res.json()
  },

  async updateStreak(streak: number): Promise<UserStats> {
    const res = await authedFetch('/stats/streak', {
      method: 'PATCH',
      body: JSON.stringify({ streak }),
    })
    return res.json()
  },

  async appendHistory(entry: Record<string, unknown>): Promise<UserStats> {
    const res = await authedFetch('/stats/history', {
      method: 'PATCH',
      body: JSON.stringify(entry),
    })
    return res.json()
  },

  // Progress
  async getProgress(): Promise<Progress> {
    const res = await authedFetch(`/progress?${timeZoneQuery()}`)
    return res.json()
  },

  async saveCaseResult(result: CaseResultSubmission): Promise<void> {
    await authedFetch('/ngn/results', {
      method: 'POST',
      body: JSON.stringify(result),
    })
  },

  // Study plan
  async getStudyPlan(): Promise<StudyPlan> {
    const res = await authedFetch(`/study-plan?${timeZoneQuery()}`)
    return res.json()
  },

  async updateStudyPreferences(preferences: StudyPreferences): Promise<StudyPlan> {
    const res = await authedFetch(`/study-plan/preferences?${timeZoneQuery()}`, {
      method: 'PUT',
      body: JSON.stringify(preferences),
    })
    return res.json()
  },

  // Flagged questions
  async getFlags(params?: { category?: FlagCategory; topic?: string }): Promise<FlaggedQuestion[]> {
    const searchParams = new URLSearchParams()
    if (params?.category) searchParams.set('category', params.category)
    if (params?.topic) searchParams.set('topic', params.topic)
    searchParams.set('size', '100') // the server's maximum page size
    const flags: FlaggedQuestion[] = []
    for (let page = 0; ; page++) {
      searchParams.set('page', String(page))
      const res = await authedFetch(`/flags?${searchParams.toString()}`)
      const body: { content: FlaggedQuestion[]; last: boolean } = await res.json()
      flags.push(...body.content)
      if (body.last || body.content.length === 0) return flags
    }
  },

  // Makes a flashcard from a rationale. A single attempt: each try can be a paid Claude call
  // that the student waits on.
  async createFlashcard(data: {
    topic: string
    rationale: string
    stem?: string
    source?: string
  }): Promise<{ card: FlaggedQuestion; created: boolean }> {
    const res = await authedFetch(`/flashcards?${timeZoneQuery()}`, {
      method: 'POST',
      body: JSON.stringify(data),
    }, 1)
    return { card: await res.json(), created: res.status === 201 }
  },

  async createFlag(data: {
    topic: string
    question: Record<string, unknown>
    category: FlagCategory
    notes?: string
  }): Promise<FlaggedQuestion> {
    const res = await authedFetch('/flags', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    return res.json()
  },

  async updateFlag(id: string, data: { category?: FlagCategory; notes?: string }): Promise<FlaggedQuestion> {
    const res = await authedFetch(`/flags/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    })
    return res.json()
  },

  // Phase 4: durable SM-2 — pushes spaced-repetition review state to the backend so it
  // becomes the source of truth (PATCH /api/flags/{id}/review). Dates are passed as
  // ISO strings (or null) per the backend contract.
  async updateFlagReview(
    id: string,
    data: {
      easinessFactor: number
      repetitionCount: number
      intervalDays: number
      nextReviewDate: string | null
      lastReviewedAt: string | null
    }
  ): Promise<FlaggedQuestion> {
    const res = await authedFetch(`/flags/${id}/review`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
    return res.json()
  },

  async deleteFlag(id: string): Promise<void> {
    await authedFetch(`/flags/${id}`, { method: 'DELETE' })
  },

  // The student's own flag on a bank question
  async getQuestionFlag(questionId: string): Promise<{ category: StudentFlagCategory | null }> {
    const res = await authedFetch(`/flags/questions/${encodeURIComponent(questionId)}`)
    return res.json()
  },

  async setQuestionFlag(questionId: string, category: StudentFlagCategory): Promise<FlaggedQuestion> {
    const res = await authedFetch(`/flags/questions/${encodeURIComponent(questionId)}?${timeZoneQuery()}`, {
      method: 'PUT',
      body: JSON.stringify({ category }),
    })
    return res.json()
  },

  async clearQuestionFlag(questionId: string): Promise<void> {
    await authedFetch(`/flags/questions/${encodeURIComponent(questionId)}`, { method: 'DELETE' })
  },

  // Question reports
  async submitReport(data: {
    questionTopic: string
    questionData: Record<string, unknown>
    reportReason: string
    userNotes?: string
  }): Promise<Record<string, unknown>> {
    const res = await authedFetch('/reports', {
      method: 'POST',
      body: JSON.stringify(data),
    })
    return res.json()
  },

  // Claude chat
  async chatWithClaude(messages: ClaudeMessage[]): Promise<Record<string, unknown>> {
    const res = await authedFetch('/claude/chat', {
      method: 'POST',
      body: JSON.stringify({ messages }),
    })
    return res.json()
  },

  // Textbook sections that cover a question
  async findTextbookChapters(query: ChapterQuery): Promise<TextbookChapter[]> {
    const res = await authedFetch('/textbook/chapters', {
      method: 'POST',
      body: JSON.stringify(query),
    })
    return res.json()
  },

  // The Library's search box, over all the books
  async searchTextbooks(q: string): Promise<TextbookSearch> {
    const res = await authedFetch(`/textbook/search?${new URLSearchParams({ q })}`)
    return res.json()
  },

  // Reading positions
  async getReadingPositions(): Promise<ReadingPosition[]> {
    const res = await authedFetch('/reading-positions')
    return res.json()
  },

  async getReadingPosition(contentKey: string): Promise<ReadingPosition | null> {
    const res = await authedFetch(`/reading-positions/${encodeURIComponent(contentKey)}`)
    // No saved place is a 200 with nothing in it. Anything else must be JSON: a Wi-Fi sign-in
    // page answers HTML, and that is a failure.
    const body = await res.text()
    return body ? JSON.parse(body) : null
  },

  async setReadingPosition(contentKey: string, position: Record<string, unknown>): Promise<ReadingPosition> {
    const res = await authedFetch('/reading-positions', {
      method: 'PUT',
      body: JSON.stringify({ contentKey, position }),
    })
    return res.json()
  },

  // Annotations - Bookmarks
  async syncBookmarks(items: BookmarkSyncItem[], signal?: AbortSignal, maxAttempts?: number): Promise<{ bookmarks: BookmarkDTO[]; serverTime: string }> {
    const res = await authedFetch('/annotations/bookmarks/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
      signal,
    }, maxAttempts)
    return res.json()
  },

  // Annotations - Highlights
  async syncHighlights(items: HighlightSyncItem[], signal?: AbortSignal, maxAttempts?: number): Promise<{ highlights: HighlightDTO[]; serverTime: string }> {
    const res = await authedFetch('/annotations/highlights/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
      signal,
    }, maxAttempts)
    return res.json()
  },

  // Delta sync
  async getAnnotationChanges(since: string, signal?: AbortSignal): Promise<{ bookmarks: BookmarkDTO[]; highlights: HighlightDTO[]; serverTime: string }> {
    const res = await authedFetch(`/annotations/changes?since=${encodeURIComponent(since)}`, { signal })
    return res.json()
  },
}
