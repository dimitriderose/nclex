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
}

export interface AuditLogEntry {
  id: string
  eventType: string
  userId: string | null
  actorId: string | null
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
}
