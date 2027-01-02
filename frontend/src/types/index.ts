import type { TextbookChapter } from '../services/textbook'

import type { NCJMMStep } from './content'

// Auth types
export type QuestionMode = 'MC' | 'MIXED' | 'NGN'

export interface AuthUser {
  authenticated: true
  userId: string
  email: string
  role: string
  // Missing from logins saved by earlier versions.
  displayName?: string | null
  questionMode?: QuestionMode
  // True after an admin issued a temporary password, until the student chooses their own.
  mustChangePassword?: boolean
  // True until the student has set up two-factor sign-in. The server refuses everything else.
  twoFactorSetupRequired?: boolean
  // These two are missing from logins saved by earlier versions.
  createdAt?: string
  // The effective date of the last privacy change notice the student closed.
  privacyNoticeDate?: string | null
}

export interface EmailChange {
  message: string
  email: string
  emailAvailable: boolean
}

export interface AuthResponse {
  message: string
  email?: string
  /** The account was made but an admin has to approve it; nobody was signed in. */
  waitingForApproval?: boolean
  /** The password was right, but nobody is signed in until the second step. */
  secondStep?: SecondStepChallenge | null
}

// Two-factor sign-in
export interface SecondStepChallenge {
  ticket: string
  // Empty when only recovery codes are left.
  methods: ('APP' | 'PASSKEY')[]
}

export interface TwoFactorStatus {
  setUp: boolean
  appSetUpAt: string | null
  passkeyReady: boolean
  recoveryCodesLeft: number
  // Everyone must have it, and nobody can turn it off.
  required: boolean
}

/** The second step given again by someone signed in: exactly one of the three ways. */
export type SecondStepProof =
  | { code: string }
  | { recoveryCode: string }
  | { ceremonyId: string; credential: PasskeyCredentialJson }

export interface AuthenticatorSetup {
  setupId: string
  secret: string
  uri: string
}

// Account
export interface ForgotPasswordResponse {
  message: string
  // False when the server has no email provider, so nothing was sent.
  emailAvailable: boolean
}

export interface AccountDeletion {
  deletionScheduledAt: string
  emailAvailable: boolean
}

export type CancelDeletionRequest = { token: string } | { email: string; password: string }

// Stats types
export interface UserStats {
  id: string
  userId: string
  topicScores: Record<string, number>
  history: HistoryEntry[]
  streak: number
  readinessScore: number
  ncjmmScores: Record<string, number>
  lastActiveAt: string | null
  createdAt: string
  updatedAt: string
}

export interface HistoryEntry {
  topic: string
  correct: boolean
  timestamp: string
  [key: string]: unknown
}

// Progress
// `correct` can be fractional: a case question is worth its score out of its maximum.
export interface Progress {
  questionsAnswered: number
  streak: number
  topics: { topic: string; correct: number; total: number }[]
  ncjmmSteps: { step: NCJMMStep; correct: number; total: number }[]
  activity: { date: string; count: number; correct: number }[]
  // Days are yyyy-mm-dd in the student's timezone.
  today: string
  examDate: string | null
  // Missing from an older backend.
  questionTypes?: { type: 'mc' | 'sata' | 'ngn' | 'dosage'; correct: number; total: number }[]
  sessions?: number
}

// One scored case study question. A type, not an interface, so it can go in the sync queue.
export type CaseResultSubmission = {
  caseId: string
  questionId: string
  topic: string
  category?: string
  ncjmmStep: string
  score: number
  maxScore: number
  answeredAt: string
}

// Study plan
export type StudyPlanLevel = 'PRIORITY' | 'EXPLORE' | 'REINFORCE' | 'REVIEW'

export interface StudyPlanAccuracy {
  name: string
  correct: number
  answered: number
  percent: number
}

export interface StudyPlanItem {
  topic: string
  level: StudyPlanLevel
  questionCount: number
  estimatedMinutes: number
  correct: number
  answered: number
  // Null until the student has answered enough questions in the topic.
  accuracyPercent: number | null
  focusAreas: StudyPlanAccuracy[]
  reading?: TextbookChapter | null
}

export interface StudyPlan {
  examDate: string | null
  examStatus: 'NOT_SET' | 'UPCOMING' | 'TODAY' | 'PAST'
  daysToExam: number | null
  dailyStudyMinutes: number
  dailyQuestionGoal: number
  answeredToday: number
  // Missing from an older backend.
  firstAnsweredOn?: string | null
  enoughHistory: boolean
  estimatedMinutes: number
  weakestStep: StudyPlanAccuracy | null
  items: StudyPlanItem[]
}

export interface StudyPreferences {
  examDate: string | null
  dailyStudyMinutes: number
}

// Flagged questions
// The flags a student puts on a question card. REVIEW is "Review later".
export type StudentFlagCategory = 'GUESSED' | 'CONFUSED' | 'REVIEW'

export type FlagCategory = StudentFlagCategory | 'WRONG' | 'BOOKMARK' | 'HARD' | 'FLASHCARD'

// The `question` content of a FLASHCARD flag.
export interface Flashcard {
  front: string
  back: string
  source?: string
}

export interface FlaggedQuestion {
  id: string
  userId: string
  topic: string
  question: Record<string, unknown>
  category: FlagCategory
  notes: string | null
  // Links this flag back to its generated_questions bank row (V8 migration). Null for
  // legacy flags created before the bank existed (full content lives inline in `question`).
  questionId?: string | null
  // Durable SM-2 spaced-repetition state (V8 migration) — backend is now the source of
  // truth for review scheduling; see PATCH /api/flags/{id}/review and spaced-repetition.ts.
  nextReviewDate?: string | null
  easinessFactor?: number
  repetitionCount?: number
  intervalDays?: number
  lastReviewedAt?: string | null
  createdAt: string
  updatedAt: string
}

// Claude chat
export interface ClaudeMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ClaudeRequest {
  messages: ClaudeMessage[]
}

// Content cache
export interface ContentCache {
  id: string
  contentKey: string
  source: string
  data: Record<string, unknown>
  ttlDays: number
  expiresAt: string
  createdAt: string
  updatedAt: string
}

// Reading position
export interface ReadingPosition {
  id: string
  userId: string
  contentKey: string
  position: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

// Annotation DTOs
export interface BookmarkDTO {
  id: string
  clientId: string
  contentKey: string
  page: number
  label: string | null
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface HighlightDTO {
  id: string
  clientId: string
  contentKey: string
  color: string
  text: string
  note: string | null
  startXpath: string
  startOffset: number
  endXpath: string
  endOffset: number
  deletedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface BookmarkSyncItem {
  clientId: string
  contentKey: string
  page: number
  label: string
  action: 'upsert' | 'delete'
}

export interface HighlightSyncItem {
  clientId: string
  contentKey: string
  color: string
  text: string
  note: string
  startXpath: string
  startOffset: number
  endXpath: string
  endOffset: number
  action: 'upsert' | 'delete'
}

// API error
export interface ApiError {
  error: string
  message: string
  requestId: string
}

export interface Passkey {
  id: string
  label: string
  createdAt: string
  lastUsedAt: string | null
  // Only for the student's own passkeys, to tell the device when one is deleted.
  credentialId?: string
}

/** WebAuthn options as the server sends them: binary values are base64url text. */
export interface PasskeyCreationOptions
  extends Omit<PublicKeyCredentialCreationOptions, 'challenge' | 'user' | 'excludeCredentials'> {
  challenge: string
  user: { id: string; name: string; displayName: string }
  excludeCredentials?: { type: 'public-key'; id: string }[]
  // Newer than some TypeScript DOM types.
  hints?: string[]
}

export interface PasskeyRequestOptions extends Omit<PublicKeyCredentialRequestOptions, 'challenge' | 'allowCredentials'> {
  challenge: string
  allowCredentials?: { type: 'public-key'; id: string }[]
}

export interface PasskeyCeremony<Options> {
  ceremonyId: string
  publicKey: Options
}

export interface PasskeyCredentialJson {
  id: string
  rawId: string
  type: string
  response: Record<string, string | null>
  clientExtensionResults: Record<string, never>
}
