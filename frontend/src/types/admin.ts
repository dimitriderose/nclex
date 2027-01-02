import type { AuthUser, Progress } from '.'

export interface AdminUserDto {
  id: string
  email: string
  role: string
  createdAt: string
  updatedAt: string
  deletionRequestedAt: string | null
  deactivated: boolean
  lastActiveAt: string | null
  questionsAnswered: number
  readinessScore: number | null
  // The server deploys separately, so an older one can briefly answer without these.
  examDate?: string | null
  readinessBand?: string | null
  mustChangePassword?: boolean
  twoFactorSetUp?: boolean
  waitingForApproval?: boolean
}

export interface WaitingAccount {
  id: string
  email: string
  createdAt: string
}

export interface SignUps {
  approvalRequired: boolean
  waiting: WaitingAccount[]
}

export interface UserFilters {
  role?: string
  createdFrom?: string
  createdTo?: string
  readiness?: string
}

export interface StudentStats {
  user: AdminUserDto
  dailyStudyMinutes: number
  progress: Progress
  exams: {
    id: string
    startedAt: string
    completedAt: string | null
    status: string
    answered: number
    correct: number
  }[]
  flags: {
    counts: Record<string, number>
    recent: { id: string; topic: string; category: string; stem: string | null; createdAt: string }[]
  }
}

export interface ViewAsSession {
  token: string
  expiresAt: string
  user: AuthUser
}

export interface TextbookUsage {
  contentKey: string
  readers: number
  averagePage: number
  averagePercent: number | null
  lastReadAt: string
}

export interface AuditLogEntry {
  id: string
  eventType: string
  userId: string | null
  actorId: string | null
  userEmail?: string | null
  actorEmail?: string | null
  metadata: Record<string, unknown>
  ipAddress: string | null
  createdAt: string
}

export interface QuestionReportDto {
  id: string
  userId: string | null
  questionTopic: string
  questionData: Record<string, unknown>
  reportReason: string
  userNotes: string | null
  status: 'PENDING' | 'REVIEWED' | 'DISMISSED' | 'FIXED'
  reviewNotes: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
  matchingReports: number
  reporter?: string | null
  target: ReportTarget
}

export interface BankCalculation {
  formula: string
  correctAnswer: number
  unit: string
  tolerance: number | null
}

export interface BankQuestion {
  type: string
  stem: string
  options: { id: string; text: string; isCorrect: boolean }[]
  rationale: string
  ncjmmStep: string | null
  calculation: BankCalculation | null
  correctedAt: string | null
}

// What a report is about, as the server holds it now.
export interface ReportTarget {
  kind: 'BANK' | 'CASE' | 'NONE'
  inUse: boolean
  pulled: boolean
  question: BankQuestion | null
  changedSinceReport: boolean
}

export interface QuestionCorrection extends Pick<BankQuestion, 'stem' | 'options' | 'rationale' | 'calculation' | 'correctedAt'> {
  reviewNotes?: string
}

export interface ContentCacheStatusDto {
  source: string
  entryCount: number
  expiredCount: number
  lastIndexedAt: string | null
  oldestEntry: string | null
  newestEntry: string | null
}

export interface KpiDto {
  totalUsers: number
  activeUsersToday: number
  questionsAnsweredToday: number
  claudeApiCallsToday: number
  errorCountToday: number
  rateLimitHitsToday: number
  signupsThisWeek: number
  avgReadinessScore: number
  clientErrorsToday: number
  authFailuresToday: number
  externalServiceErrorsToday: number
  // Added later than the fields above: an older server answers without them.
  activeUsersThisWeek?: number
  activeUsersThisMonth?: number
  signupsThisMonth?: number
  retention?: { cohort: number; returned: number; withinDays?: number }
  streaks?: { none: number; days1to3: number; days4to7: number; over7: number }
  totalQuestionsAnswered?: number
  questionTypes?: { type: string; count: number }[]
  readinessBands?: { band: string; count: number }[]
  weakestStep?: { name: string; correct: number; total: number } | null
  weakestTopics?: { name: string; correct: number; total: number }[]
  unreviewedReports?: number
  claudeCallsThisWeek?: number
  claudeCallsThisMonth?: number
  claudeCostToday?: number
  claudeCostThisWeek?: number
  claudeCostThisMonth?: number
  claudeCallsWithoutTokens?: number
  rateLimitHitsByHour?: { hour: string; count: number }[]
  lastCacheRefresh?: { at: string; refreshed: number; failed: number } | null
  questionsWrittenToday?: number
  stepReportRates?: { step: string; reports: number; answers: number }[]
  caseCompletion?: { started: number; finished: number }
  mostReportedDrugs?: { name: string; count: number }[]
  mostFlaggedTopics?: { name: string; count: number }[]
}
