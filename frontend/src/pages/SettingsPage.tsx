import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { errorMessage, newPasswordProblem } from '../services/form-helpers'
import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { PreferencesForm } from './StudyPlanPage'
import type { AccountDeletion, StudyPlan } from '../types'
import '../styles/SettingsPage.css'

interface Props {
  email: string
  onAccountDeleted: (deletion: AccountDeletion) => void
}

export function SettingsPage({ email, onAccountDeleted }: Props) {
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const closeDialog = useCallback(() => setConfirmingDelete(false), [])

  return (
    <div className="settings">
      <h2>Settings</h2>

      <section aria-labelledby="settings-account">
        <h3 id="settings-account">Account</h3>
        <p className="settings-email">Signed in as <strong>{email}</strong></p>
        <ChangePasswordForm email={email} />
      </section>

      <section aria-labelledby="settings-study">
        <h3 id="settings-study">Study preferences</h3>
        <StudyPreferencesSection />
      </section>

      <section className="settings-danger" aria-labelledby="settings-danger">
        <h3 id="settings-danger">Danger zone</h3>
        <button
          type="button"
          className="settings-danger-button"
          ref={deleteButtonRef}
          onClick={() => setConfirmingDelete(true)}
        >
          Delete my account
        </button>
      </section>

      {confirmingDelete && (
        <DeleteAccountDialog
          email={email}
          returnFocusTo={deleteButtonRef}
          onClose={closeDialog}
          onDeleted={onAccountDeleted}
        />
      )}
    </div>
  )
}

function StudyPreferencesSection() {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    api.getStudyPlan()
      .then(setPlan)
      .catch((err) => setLoadError(errorMessage(err, 'Could not load your study preferences.')))
  }, [])

  if (loadError) return <p className="settings-error" role="alert">{loadError}</p>
  if (!plan) return <p>Loading your study preferences...</p>
  return <PreferencesForm plan={plan} onSaved={setPlan} />
}

function ChangePasswordForm({ email }: { email: string }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    const problem = newPasswordProblem(password, confirmation)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await api.changePassword(current, password)
      setCurrent('')
      setPassword('')
      setConfirmation('')
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not change your password.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="settings-password" onSubmit={handleSubmit}>
      {/* Tells password managers which account the new password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label>
        Current password
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => { setCurrent(e.target.value); setSaved(false) }}
          required
        />
      </label>
      <label>
        New password
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setSaved(false) }}
          required
          minLength={8}
        />
      </label>
      <label>
        Confirm new password
        <input
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => { setConfirmation(e.target.value); setSaved(false) }}
          required
          minLength={8}
        />
      </label>
      {error && <p className="settings-error" role="alert">{error}</p>}
      {saved && <p className="settings-saved" role="status">Password changed. Other devices have been signed out.</p>}
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Change password'}</button>
    </form>
  )
}
