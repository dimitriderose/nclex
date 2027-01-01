import { useState } from 'react'
import { useConnection } from '../hooks/useConnection'
import { useProblem } from '../hooks/useProblem'
import { logger } from '../services/logger'
import { apiFetch } from '../services/session'

const FAILED = 'Could not download your data. Please try again.'
const FILE_NAME = 'nclex-trainer-data.json'

export function DownloadDataRow() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useProblem()
  const away = useConnection() !== 'online'

  const download = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await apiFetch('/api/account/export', { credentials: 'include' })
      // A Wi-Fi sign-in page answers 200 with a page, which is not the student's data.
      if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) {
        // Offline, the service worker answers with a message of its own.
        const body = await response.json().catch(() => null)
        const fromServer = !!body?.message && body.error !== 'offline'
        setError(body?.message || FAILED, { name: 'HttpError', status: response.status, fromServer })
        return
      }
      const url = URL.createObjectURL(await response.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = FILE_NAME
      a.click()
      URL.revokeObjectURL(url)
    } catch (err) {
      logger.warn('Failed to download account data', { error: String(err) })
      setError(FAILED, err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="set-item">
      <div className="set-row">
        <div className="set-value">
          <span>Your data</span>
          <strong>A copy of your account and study data</strong>
        </div>
        <button type="button" className="acct-link" disabled={busy || away} onClick={download}>
          {busy ? 'Preparing...' : 'Download my data'}
        </button>
      </div>
      {error && <p className="set-note acct-error" role="alert">{error}</p>}
    </div>
  )
}
