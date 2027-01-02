import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useConnection } from '../hooks/useConnection'
import { useProblem } from '../hooks/useProblem'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { api } from '../services/api'
import { emailPrefix, errorMessage, newPasswordProblem } from '../services/form-helpers'
import { formatDay } from '../services/dates'
import { hasTakenEffect, isMentioned, longDate } from '../services/privacy-notice'
import { PRIVACY_CHANGE } from '../data/privacy-change'
import { REPORT_PROBLEM_URL, SUGGEST_FEATURE_URL } from '../services/feedback-links'
import { isPasskeySupported } from '../services/passkeys'
import { endSession } from '../services/session'
import { DeleteAccountDialog } from '../components/DeleteAccountDialog'
import { DownloadDataRow } from '../components/DownloadDataRow'
import { PasskeySettings } from '../components/PasskeySettings'
import { TwoFactorSettings } from '../components/TwoFactorSettings'
import {
  FormActions,
  orElse,
  SavedNote,
  SettingsRow,
  useDraft,
  useReturnFocus,
  useSave,
  useSettingsRows,
  type SettingsRows,
} from '../components/SettingsRow'
import { STUDY_MINUTES } from './StudyPlanPage'
import { TwoFactorSetupPage } from './TwoFactorSetupPage'
import type { AccountDeletion, AuthUser, QuestionMode, StudyPlan } from '../types'
import '../components/Account.css'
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
  const rows = useSettingsRows()
  const connection = useConnection()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const deleteButtonRef = useRef<HTMLButtonElement>(null)
  const closeDialog = useCallback(() => setConfirmingDelete(false), [])
  const [turningOn, setTurningOn] = useState(false)

  // In place of the settings, which are read again afterwards.
  if (turningOn) {
    return (
      <TwoFactorSetupPage
        optional
        userId={user.userId}
        email={email}
        password={null}
        onDone={() => setTurningOn(false)}
        onLeave={() => setTurningOn(false)}
        // The passkey picked was another account's, so this one's session is over.
        onOtherStudent={endSession}
      />
    )
  }

  return (
    <div className="settings">
      <h2>Settings</h2>
      {rows.away && (
        <p className="set-away" role="status">
          {connection === 'offline'
            ? "You're offline. You can make changes when you reconnect."
            : "Can't reach the server. You can make changes when it's back."}
        </p>
      )}

      <div className="set-columns">
        <div className="set-column">
          <section aria-labelledby="settings-study">
            <h3 id="settings-study">Study</h3>
            <div className="set-card">
              <StudyRows rows={rows} />
              <QuestionTypeRow
                rows={rows}
                mode={user.questionMode ?? 'MC'}
                onSaved={(questionMode) => onUserChanged({ questionMode })}
              />
            </div>
          </section>

          <section aria-labelledby="settings-account">
            <h3 id="settings-account">Account</h3>
            <div className="set-card">
              <NameRow
                rows={rows}
                email={email}
                displayName={user.displayName ?? ''}
                onSaved={(displayName) => onUserChanged({ displayName })}
              />
              <EmailRow rows={rows} email={email} onChanged={(next) => onUserChanged({ email: next })} />
              <PasswordRow rows={rows} email={email} />
              <DownloadDataRow />
              <PrivacyRow />
            </div>
          </section>

          <section aria-labelledby="settings-help">
            <h3 id="settings-help">Help and feedback</h3>
            <div className="set-card">
              <FeedbackRow
                label="Something not working?"
                value="Tell us what went wrong"
                href={REPORT_PROBLEM_URL}
                link="Report a problem"
              />
              <FeedbackRow
                label="Have an idea?"
                value="Tell us what would help you study"
                href={SUGGEST_FEATURE_URL}
                link="Suggest a feature"
              />
              <p className="set-note">
                Both open GitHub, where you need a free account. What you post is public, so leave out personal
                details. If a question looks wrong, use Report on the question instead.
              </p>
            </div>
          </section>
        </div>

        <div className="set-column">
          <TwoFactorSettings email={email} rows={rows} onTurnOn={() => setTurningOn(true)} />
          <PasskeySettings email={email} rows={rows} />
          <button
            type="button"
            className="acct-link set-delete"
            ref={deleteButtonRef}
            disabled={rows.busy || rows.away}
            onClick={() => setConfirmingDelete(true)}
          >
            Delete my account
          </button>
        </div>
      </div>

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

function PrivacyRow() {
  const change = PRIVACY_CHANGE && isMentioned(PRIVACY_CHANGE) ? PRIVACY_CHANGE : null
  return (
    <div className="set-item">
      <div className="set-row">
        <div className="set-value">
          <span>Privacy</span>
          <strong>
            {change ? `${hasTakenEffect(change) ? 'Changed' : 'Changes'} on ${longDate(change.effectiveOn)}` : 'What we collect and why'}
          </strong>
        </div>
        <Link className="acct-link" to="/privacy" state={{ from: 'settings' }}>Privacy policy</Link>
      </div>
    </div>
  )
}

function FeedbackRow({ label, value, href, link }: { label: string; value: string; href: string; link: string }) {
  return (
    <div className="set-item">
      <div className="set-row">
        <div className="set-value">
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
        <a className="acct-link" href={href} target="_blank" rel="noopener noreferrer">
          {link}
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </div>
  )
}

// Exam date and daily time are one saved record, so each row sends the other one as it is.
function StudyRows({ rows }: { rows: SettingsRows }) {
  const [plan, setPlan] = useState<StudyPlan | null>(null)
  const [loadError, setLoadError, lost] = useProblem()

  const load = useCallback(() => {
    api.getStudyPlan().then(
      (loaded) => {
        setPlan(loaded)
        setLoadError('')
      },
      (err) => setLoadError(errorMessage(err, 'Could not load your study preferences.'), err),
    )
  }, [setLoadError])
  useEffect(load, [load])
  useReloadOnReconnect(lost && !plan, load)

  if (loadError) return <p className="set-note acct-error" role="alert">{loadError}</p>
  // The line at the top says why there is nothing to show.
  if (lost && rows.away) return null
  if (!plan) return <p className="set-note">Loading your study preferences...</p>

  const examDate = plan.examDate ?? ''
  return (
    <>
      <SettingsRow
        rows={rows}
        id="examDate"
        label="Exam date"
        value={examDate}
        shown={examDate ? formatDay(examDate, { month: 'long', day: 'numeric', year: 'numeric' }) : 'Not set'}
      >
        {(done, cancel) => <ExamDateForm rows={rows} plan={plan} onSaved={setPlan} done={done} cancel={cancel} />}
      </SettingsRow>
      <SettingsRow
        rows={rows}
        id="minutes"
        label="Daily study time"
        value={String(plan.dailyStudyMinutes)}
        shown={`${plan.dailyStudyMinutes} minutes`}
      >
        {(done, cancel) => <MinutesForm rows={rows} plan={plan} onSaved={setPlan} done={done} cancel={cancel} />}
      </SettingsRow>
    </>
  )
}

interface FormProps {
  rows: SettingsRows
  done: (value: string, message: ReactNode) => void
  cancel: () => void
}

type StudyFormProps = FormProps & { plan: StudyPlan; onSaved: (plan: StudyPlan) => void }

const STUDY_PROBLEM = orElse('Could not save your study preferences.')

function ExamDateForm({ rows, plan, onSaved, done, cancel }: StudyFormProps) {
  const [examDate, setExamDate] = useDraft(rows, 'examDate', plan.examDate ?? '')
  const { saving, error, save } = useSave(rows, STUDY_PROBLEM)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(async () => {
      const next = await api.updateStudyPreferences({
        examDate: examDate || null,
        dailyStudyMinutes: plan.dailyStudyMinutes,
      })
      onSaved(next)
      done(next.examDate ?? '', 'Saved')
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <input
        type="date"
        aria-label="Exam date"
        className="set-input"
        value={examDate}
        onChange={(e) => setExamDate(e.target.value)}
        autoFocus
      />
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Saving...' : 'Save'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function MinutesForm({ rows, plan, onSaved, done, cancel }: StudyFormProps) {
  const [minutes, setMinutes] = useState(plan.dailyStudyMinutes)
  const { saving, error, save } = useSave(rows, STUDY_PROBLEM)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(async () => {
      const next = await api.updateStudyPreferences({ examDate: plan.examDate, dailyStudyMinutes: minutes })
      onSaved(next)
      done(String(next.dailyStudyMinutes), 'Saved')
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <select
        aria-label="Daily study time"
        className="set-input"
        value={minutes}
        onChange={(e) => setMinutes(Number(e.target.value))}
        autoFocus
      >
        {STUDY_MINUTES.map((m) => <option key={m} value={m}>{m} minutes</option>)}
      </select>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Saving...' : 'Save'} saving={saving} onCancel={cancel} />
    </form>
  )
}

// Saved as soon as it is picked, apart from the study plan's preferences.
function QuestionTypeRow({ rows, mode, onSaved }: {
  rows: SettingsRows
  mode: QuestionMode
  onSaved: (mode: QuestionMode) => void
}) {
  // What was picked here, shown over `mode` until that changes.
  const [picked, setPicked] = useState<QuestionMode | null>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useProblem()
  const changeButton = useRef<HTMLButtonElement>(null)
  useReturnFocus(rows, 'type', changeButton)
  // The latest pick, and whether a save is running: it sends that pick when its request ends.
  const latest = useRef(mode)
  const running = useRef(false)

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
    // Not disabled meanwhile, which would drop the keyboard's place.
    latest.current = next
    setPicked(next)
    if (running.current) return
    running.current = true
    setStatus('saving')
    setError('')
    let sending = next
    for (;;) {
      try {
        const result = await api.updateQuestionMode(sending)
        const last = latest.current === sending
        if (last) {
          setPicked(result.questionMode)
          setStatus('saved')
        }
        onSaved(result.questionMode)
        if (last) break
      } catch (err) {
        // A newer pick replaces the one that failed, so only the last failure is told.
        if (latest.current === sending) {
          setPicked(null)
          setStatus('idle')
          setError(errorMessage(err, 'Could not save your question mode.'), err)
          break
        }
      }
      sending = latest.current
    }
    running.current = false
  }

  const current = picked ?? mode
  const problem = error && <p className="set-note acct-error" role="alert">{error}</p>

  if (rows.open === 'type') {
    return (
      <div className="set-open">
        <div className="set-open-head">
          <h4 id="settings-type">Question type</h4>
          <button type="button" className="acct-link" onClick={() => rows.close('type')}>Close</button>
        </div>
        <div role="radiogroup" aria-labelledby="settings-type" aria-busy={status === 'saving'}>
          {QUESTION_MODES.map((m) => (
            <label key={m.value} className="set-radio">
              <input
                type="radio"
                name="question-type"
                value={m.value}
                disabled={rows.away}
                checked={current === m.value}
                onChange={() => handleChange(m.value)}
                autoFocus={current === m.value}
              />
              {m.label}
            </label>
          ))}
        </div>
        <p className="acct-help">Saved as soon as you pick one.</p>
        <SaveStatus status={status} />
        {problem}
      </div>
    )
  }

  return (
    <div className="set-item">
      <div className="set-row">
        <div className="set-value">
          <span>Question type</span>
          <strong>{QUESTION_MODES.find((m) => m.value === current)?.label}</strong>
        </div>
        <button
          type="button"
          className="acct-link"
          ref={changeButton}
          aria-label="Change question type"
          disabled={rows.busy || rows.away}
          onClick={() => {
            if (status === 'saved') setStatus('idle')
            setError('')
            rows.show('type')
          }}
        >
          Change
        </button>
      </div>
      <SaveStatus status={status} />
      {problem}
    </div>
  )
}

// The green box and tick are only for a save that has happened.
function SaveStatus({ status }: { status: 'idle' | 'saving' | 'saved' }) {
  if (status === 'idle') return null
  if (status === 'saving') return <p className="acct-help set-saving" role="status">Saving...</p>
  return <SavedNote>Saved</SavedNote>
}

function NameRow({ rows, email, displayName, onSaved }: {
  rows: SettingsRows
  email: string
  displayName: string
  onSaved: (displayName: string | null) => void
}) {
  return (
    <SettingsRow rows={rows} id="name" label="Name" value={displayName} shown={displayName || emailPrefix(email)}>
      {(done, cancel) => (
        <NameForm rows={rows} email={email} displayName={displayName} onSaved={onSaved} done={done} cancel={cancel} />
      )}
    </SettingsRow>
  )
}

function NameForm({ rows, email, displayName, onSaved, done, cancel }: FormProps & {
  email: string
  displayName: string
  onSaved: (displayName: string | null) => void
}) {
  const [name, setName, followName] = useDraft(rows, 'name', displayName)
  const { saving, error, save } = useSave(rows, orElse('Could not save your display name.'))

  // The name can change from outside: a late answer from the server, or another tab.
  const [shownFor, setShownFor] = useState(displayName)
  if (displayName !== shownFor) {
    setShownFor(displayName)
    // What the student has typed and not saved stays.
    if (name === shownFor) followName(displayName)
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(async () => {
      const result = await api.updateProfile(name)
      onSaved(result.displayName)
      done(result.displayName ?? '', 'Display name saved.')
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <label className="acct-field">
        Display name
        <input
          type="text"
          autoComplete="nickname"
          maxLength={50}
          placeholder={emailPrefix(email)}
          aria-describedby="settings-name-help"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />
      </label>
      <p id="settings-name-help" className="acct-help">
        Shown when we greet you. Leave it empty to use the part of your email before the @.
      </p>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Saving...' : 'Save name'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function EmailRow({ rows, email, onChanged }: {
  rows: SettingsRows
  email: string
  onChanged: (email: string) => void
}) {
  return (
    <SettingsRow rows={rows} id="email" label="Email" value={email} shown={email}>
      {(done, cancel) => <EmailForm rows={rows} email={email} onChanged={onChanged} done={done} cancel={cancel} />}
    </SettingsRow>
  )
}

function EmailForm({ rows, email, onChanged, done, cancel }: FormProps & {
  email: string
  onChanged: (email: string) => void
}) {
  const [newEmail, setNewEmail] = useDraft(rows, 'email', '')
  const [password, setPassword] = useState('')
  const { saving, error, save } = useSave(rows, orElse('Could not change your email.'))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(async () => {
      const result = await api.changeEmail(password, newEmail)
      onChanged(result.email)
      done(result.email, 'Email changed. Other devices have been signed out.')
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label className="acct-field">
        New email
        <input
          type="email"
          autoComplete="email"
          maxLength={255}
          aria-describedby="settings-email-help"
          value={newEmail}
          onChange={(e) => setNewEmail(e.target.value)}
          required
          autoFocus
        />
      </label>
      <p id="settings-email-help" className="acct-help">
        We can't check that you own the new address, so type it carefully. You'll sign in with it from now on.
      </p>
      <label className="acct-field">
        Your current password
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Saving...' : 'Change email'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function PasswordRow({ rows, email }: { rows: SettingsRows; email: string }) {
  const dots = (
    <>
      <span aria-hidden="true" className="set-dots">••••••••••</span>
      <span className="sr-only">Hidden</span>
    </>
  )
  return (
    <SettingsRow rows={rows} id="password" label="Password" value="" shown={dots}>
      {(done, cancel) => <PasswordForm rows={rows} email={email} done={done} cancel={cancel} />}
    </SettingsRow>
  )
}

function PasswordForm({ rows, email, done, cancel }: FormProps & { email: string }) {
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const { saving, error, setError, save } = useSave(rows, orElse('Could not change your password.'))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const problem = newPasswordProblem(password, confirmation)
    setError(problem)
    if (problem) return
    save(async () => {
      await api.changePassword(current, password)
      done('', `Password changed. Other devices have been signed out.${
        isPasskeySupported() ? " Your passkeys still work. Delete any you don't recognise under Passkeys." : ''
      }`)
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the new password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label className="acct-field">
        Current password
        <input
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
          autoFocus
        />
      </label>
      <label className="acct-field">
        New password
        <input
          type="password"
          autoComplete="new-password"
          aria-describedby="settings-password-rule"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
        />
      </label>
      <p id="settings-password-rule" className="acct-help">At least 8 characters</p>
      <label className="acct-field">
        Confirm new password
        <input
          type="password"
          autoComplete="new-password"
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
          required
          minLength={8}
        />
      </label>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Saving...' : 'Change password'} saving={saving} onCancel={cancel} />
    </form>
  )
}
