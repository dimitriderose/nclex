import { useState, useEffect, useCallback } from 'react'
import { adminApi } from '../services/admin-api'
import { logger } from '../services/logger'
import { AdminReports } from '../components/AdminReports'
import { UsersPanel } from '../components/admin/UsersPanel'
import { AuditLogPanel } from '../components/admin/AuditLogPanel'
import { ContentCachePanel } from '../components/admin/ContentCachePanel'
import { KpiPanel } from '../components/admin/KpiPanel'
import '../styles/AdminDashboard.css'

type Tab = 'users' | 'audit' | 'reports' | 'content' | 'kpis'

/** `userId` is the signed-in admin's own. */
export function AdminDashboard({ userId }: { userId?: string }) {
  const [activeTab, setActiveTab] = useState<Tab>('users')
  const [unreviewed, setUnreviewed] = useState(0)

  const loadUnreviewed = useCallback(async () => {
    try {
      const data = await adminApi.getReports('PENDING', 0)
      setUnreviewed(data.totalElements ?? 0)
    } catch (err) {
      logger.error('Failed to load unreviewed report count', { error: String(err) })
      setUnreviewed(0)
    }
  }, [])

  useEffect(() => { loadUnreviewed() }, [loadUnreviewed])

  const tabs: { key: Tab; label: string }[] = [
    { key: 'users', label: 'Users' },
    { key: 'audit', label: 'Audit Log' },
    { key: 'reports', label: 'Reports' },
    { key: 'content', label: 'Content' },
    { key: 'kpis', label: 'KPIs' },
  ]

  return (
    <div className="admin-dashboard">
      <h1>Admin Dashboard</h1>
      <div className="admin-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            className={`admin-tab${activeTab === tab.key ? ' active' : ''}`}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
            {tab.key === 'reports' && unreviewed > 0 && (
              <> <span className="admin-tab-badge">{unreviewed} unreviewed</span></>
            )}
          </button>
        ))}
      </div>
      <div className="admin-panel">
        {activeTab === 'users' && <UsersPanel userId={userId} />}
        {activeTab === 'audit' && <AuditLogPanel />}
        {activeTab === 'reports' && <AdminReports onUpdated={loadUnreviewed} />}
        {activeTab === 'content' && <ContentCachePanel />}
        {activeTab === 'kpis' && <KpiPanel onOpenReports={() => setActiveTab('reports')} />}
      </div>
    </div>
  )
}
