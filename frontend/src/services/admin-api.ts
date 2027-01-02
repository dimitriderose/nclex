import { apiFetch } from './session'
import type { Passkey, SecondStepProof } from '../types'
import type { QuestionCorrection, SignUps, StudentStats, TextbookUsage, UserFilters, ViewAsSession } from '../types/admin'

const BASE_URL = '/api'

export interface AuditFilters {
  eventType?: string
  userId?: string
  email?: string
  from?: string
  to?: string
}

export interface ReportFilters {
  reason?: string
  topic?: string
  from?: string
  to?: string
}

// Only what has a value is sent.
function setParams(sp: URLSearchParams, values: object): URLSearchParams {
  for (const [name, value] of Object.entries(values)) {
    if (value) sp.set(name, String(value))
  }
  return sp
}

async function adminFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await apiFetch(`${BASE_URL}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
  })

  if (response.status === 401) {
    throw new Error('Authentication required')
  }

  if (response.status === 403) {
    throw new Error('Admin access required')
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({ message: 'Request failed' }))
    throw new Error(body.message || 'Request failed')
  }

  return response
}

export const adminApi = {
  // Users
  async listUsers(search?: string, page = 0, size = 25, filters: UserFilters = {}) {
    const params = setParams(new URLSearchParams({ page: String(page), size: String(size) }), { search, ...filters })
    const res = await adminFetch(`/admin/users?${params}`)
    return res.json()
  },

  async getUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}`)
    return res.json()
  },

  // Holds only what the admin changed: an absent key leaves the stored value alone.
  async updateUser(userId: string, changes: { email?: string; examDate?: string | null }) {
    const res = await adminFetch(`/admin/users/${userId}`, { method: 'PATCH', body: JSON.stringify(changes) })
    return res.json()
  },

  async temporaryPassword(userId: string): Promise<{ temporaryPassword: string }> {
    const res = await adminFetch(`/admin/users/${userId}/temporary-password`, { method: 'POST' })
    return res.json()
  },

  async getUserStats(userId: string): Promise<StudentStats> {
    const zone = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)
    const res = await adminFetch(`/admin/users/${userId}/stats?timeZone=${zone}`)
    return res.json()
  },

  // Each call counts against a daily limit, so it is never repeated.
  async viewAs(userId: string): Promise<ViewAsSession> {
    const res = await adminFetch(`/admin/users/${userId}/view-as`, { method: 'POST' })
    return res.json()
  },

  async updateUserRole(userId: string, role: string) {
    const res = await adminFetch(`/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    })
    return res.json()
  },

  async softDeleteUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/soft-delete`, { method: 'POST' })
    return res.json()
  },

  async reactivateUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/reactivate`, { method: 'POST' })
    return res.json()
  },

  async hardDeleteUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}?confirm=true`, { method: 'DELETE' })
    return res.json()
  },

  async getSignUps(): Promise<SignUps> {
    const res = await adminFetch('/admin/signup')
    return res.json()
  },

  async getSignUpLink(): Promise<{ link: string }> {
    const res = await adminFetch('/admin/signup/link')
    return res.json()
  },

  // The old link stops working.
  async replaceSignUpLink(): Promise<{ link: string }> {
    const res = await adminFetch('/admin/signup/link', { method: 'POST' })
    return res.json()
  },

  async approveUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/approve`, { method: 'POST' })
    return res.json()
  },

  // Refused once the account is approved, unlike hardDeleteUser.
  async declineUser(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/decline`, { method: 'POST' })
    return res.json()
  },

  async listPasskeys(userId: string): Promise<Passkey[]> {
    const res = await adminFetch(`/admin/users/${userId}/passkeys`)
    return res.json()
  },

  async revokePasskeys(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/passkeys`, { method: 'DELETE' })
    return res.json()
  },

  // For someone who has lost their phone and their recovery codes.
  async resetTwoFactor(userId: string) {
    const res = await adminFetch(`/admin/users/${userId}/two-factor/reset`, { method: 'POST' })
    return res.json()
  },

  /** Whether everyone must have two-factor sign-in. */
  async getTwoFactorRequirement(): Promise<{ required: boolean }> {
    const res = await adminFetch('/admin/two-factor')
    return res.json()
  },

  // Making it optional takes the admin's second step.
  async setTwoFactorRequired(required: boolean, confirm?: SecondStepProof): Promise<{ required: boolean }> {
    const res = await adminFetch('/admin/two-factor', { method: 'PUT', body: JSON.stringify({ required, confirm }) })
    return res.json()
  },

  // Audit Log
  async getAuditLog(params: AuditFilters & { page?: number } = {}) {
    const { page = 0, ...filters } = params
    const sp = setParams(new URLSearchParams(), filters)
    sp.set('page', String(page))
    const res = await adminFetch(`/admin/audit-log?${sp}`)
    return res.json()
  },

  async exportAuditLogCsv(params: AuditFilters = {}) {
    const res = await adminFetch(`/admin/audit-log/export?${setParams(new URLSearchParams(), params)}`)
    return res.blob()
  },

  // Reports
  async getReports(status = 'PENDING', page = 0, filters: ReportFilters = {}) {
    const sp = setParams(new URLSearchParams({ status, page: String(page) }), filters)
    const res = await adminFetch(`/admin/reports?${sp}`)
    return res.json()
  },

  async updateReport(reportId: string, status: string, reviewNotes?: string) {
    const res = await adminFetch(`/admin/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reviewNotes }),
    })
    return res.json()
  },

  async pullReported(reportId: string, reviewNotes?: string) {
    const res = await adminFetch(`/admin/reports/${reportId}/pull`, {
      method: 'POST',
      body: JSON.stringify({ reviewNotes }),
    })
    return res.json()
  },

  async restoreReported(reportId: string) {
    const res = await adminFetch(`/admin/reports/${reportId}/restore`, { method: 'POST' })
    return res.json()
  },

  async correctReported(reportId: string, correction: QuestionCorrection) {
    const res = await adminFetch(`/admin/reports/${reportId}/question`, {
      method: 'PUT',
      body: JSON.stringify(correction),
    })
    return res.json()
  },

  // Content Cache
  async getContentCacheStatus() {
    const res = await adminFetch('/admin/content-cache')
    return res.json()
  },

  async triggerCacheRefresh(source?: string) {
    const params = source ? `?source=${encodeURIComponent(source)}` : ''
    const res = await adminFetch(`/admin/content-cache/refresh${params}`, { method: 'POST' })
    return res.json()
  },

  // Textbooks
  async getTextbookUsage(): Promise<TextbookUsage[]> {
    const res = await adminFetch('/admin/textbook-usage')
    return res.json()
  },

  // KPIs
  async getKpis() {
    const res = await adminFetch('/admin/kpis')
    return res.json()
  },
}
