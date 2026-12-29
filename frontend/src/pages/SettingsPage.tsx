import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../services/api'
import { emailPrefix, errorMessage, newPasswordProblem } from '../services/form-helpers'
import { isPasskeySupported } from '../services/passkeys'
import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { PasskeySettings } from '../components/PasskeySettings'
import { PreferencesForm } from './StudyPlanPage'
import type { AccountDeletion, AuthUser, QuestionMode, StudyPlan } from '../types'
import '../styles/SettingsPage.css'

const QUESTION_MODES: { value: QuestionMode; label: string }[] = [
  { value: 'MC', label: 'Multiple choice' },
  { value: 'MIXED', label: 'Mixed' },
  { value: 'NGN', label: 'NGN case studies' },
]

interface Props {
  user: AuthUser
  onUserChanged: (changes: Partial<AuthUser>) => void
  onAccountDeleted: (deletion: AccountDeletion) => void
}

export function SettingsPage({ user, onUserChanged, onAccountDeleted }: Props) {
  const { email } = user
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const closeDialog = useCallback(() => setConfirmingDelete(false), [])

  return (
    <div className="settings">
      <h2>Settings</h2>

      <section aria-labelledby="settings-account">
        <h3 id="settings-account">Account</h3>
        <p className="settings-email">Signed in as <strong>{email}</strong></p>
        <DisplayNameForm
          email={email}
          displayName={user.displayName ?? ''}
          onSaved={(displayName) => onUserChanged({ displayName })}
        />
        <ChangeEmailForm email={email} onChanged={(next) => onUserChanged({ email: next })} />
        <ChangePasswordForm email={email} />
      </section>

      {isPasskeySupported() && <PasskeySettings email={email} />}

      <section aria-labelledby="settings-study">
        <h3 id="settings-study">Study preferences</h3>
        <QuestionModeSelect
          mode={user.questionMode ?? 'MC'}
          onSaved={(questionMode) => onUserChanged({ questionMode })}
        />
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

function DisplayNameForm({ email, displayName, onSaved }: {
  email: string
  displayName: string
  onSaved: (displayName: string | null) => void
}) {
  const [name, setName] = useState(displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  // The name can change from outside: a late answer from the server, or another tab.
  const [shownFor, setShownFor] = useState(displayName)
  if (displayName !== shownFor) {
    setShownFor(displayName)
    // What the student has typed and not saved stays.
    if (name === shownFor) setName(displayName)
    if (name !== displayName) setSaved(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const result = await api.updateProfile(name)
      setName(result.displayName ?? '')
      onSaved(result.displayName)
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not save your display name.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="settings-form" onSubmit={handleSubmit}>
      <label>
        Display name
        <input
          type="text"
          autoComplete="nickname"
          maxLength={50}
          placeholder={emailPrefix(email)}
          aria-describedby="settings-name-help"
          value={name}
          onChange={(e) => { setName(e.target.value); setSaved(false) }}
        />
      </label>
      <p id="settings-name-help" className="settings-help">
        Shown when we greet you. Leave it empty to use the part of your email before the @.
      </p>
      {error && <p className="settings-error" role="alert">{error}</p>}
      {saved && <p className="settings-saved" role="status">Display name saved.</p>}
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save name'}</button>
    </form>
  )
}

function ChangeEmailForm({ email, onChanged }: { email: string; onChanged: (email: string) => void }) {
  const [newEmail, setNewEmail] = useState('')
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError('')
    setSaved(false)
    try {
      const result = await api.changeEmail(password, newEmail)
      setNewEmail('')
      setPassword('')
      onChanged(result.email)
      setSaved(true)
    } catch (err) {
      setError(errorMessage(err, 'Could not change your email.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="settings-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label>
        New email
        <input
          type="email"
          autoComplete="email"
          maxLength={255}
          aria-describedby="settings-email-help"
          value={newEmail}
          onChange={(e) => { setNewEmail(e.target.value); setSaved(false) }}
          required
        />
      </label>
      <p id="settings-email-help" className="settings-help">
        We can't check that you own the new address, so type it carefully. You'll sign in with it from now on.
      </p>
      <label>
        Your current password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setSaved(false) }}
          required
        />
      </label>
      {error && <p className="settings-error" role="alert">{error}</p>}
      {saved && <p className="settings-saved" role="status">Email changed. Other devices have been signed out.</p>}
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Change email'}</button>
    </form>
  )
}

// Saved as soon as it is picked, apart from the study plan's preferences.
function QuestionModeSelect({ mode, onSaved }: { mode: QuestionMode; onSaved: (mode: QuestionMode) => void }) {
  // What was picked here, shown over `mode` until that changes.
  const [picked, setPicked] = useState<QuestionMode | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState('')

  // The mode can change from outside: a late answer from the server, or another tab.
  const [shownFor, setShownFor] = useState(mode)
  if (mode !== shownFor) {
    setShownFor(mode)
    if (status !== 'saving') {
      // Its own save arriving keeps "Saved".
      if (mode !== picked) setStatus('idle')
      setPicked(null)
    }
  }

  const handleChange = async (next: QuestionMode) => {
    setPicked(next)
    setStatus('saving')
    setError('')
    try {
      const result = await api.updateQuestionMode(next)
      setPicked(result.questionMode)
      onSaved(result.questionMode)
      setStatus('saved')
    } catch (err) {
      setPicked(null)
      setStatus('idle')
      setError(errorMessage(err, 'Could not save your question mode.'))
    }
  }

  return (
    <div className="settings-form">
      <label>
        Default question mode
        <select
          value={picked ?? mode}
          disabled={status === 'saving'}
          onChange={(e) => handleChange(e.target.value as QuestionMode)}
        >
          {QUESTION_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </label>
      {status !== 'idle' && (
        <p className="settings-saved" role="status">{status === 'saving' ? 'Saving...' : 'Saved'}</p>
      )}
      {error && <p className="settings-error" role="alert">{error}</p>}
    </div>
  )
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
    <form className="settings-form" onSubmit={handleSubmit}>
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
      {saved && (
        <p className="settings-saved" role="status">
          Password changed. Other devices have been signed out.
          {/* The passkey list comes after this form on the page. */}
          {isPasskeySupported() && " Your passkeys still work. Remove any you don't recognise below."}
        </p>
      )}
      <button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Change password'}</button>
    </form>
  )
}
