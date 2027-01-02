import { useCallback, useEffect, useRef, useState } from 'react'
import { useProblem } from '../hooks/useProblem'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { api } from '../services/api'
import { SHORT_DATE } from '../services/dates'
import { errorMessage } from '../services/form-helpers'
import { hasNoAnswer } from '../services/unreachable'
import { AuthenticatorSteps } from './AuthenticatorSteps'
import { ConfirmSecondStep } from './ConfirmSecondStep'
import { RecoveryCodes } from './RecoveryCodes'
import { FormActions, orElse, SavedNote, SettingsRow, useSave, type SettingsRows } from './SettingsRow'
import type { AuthenticatorSetup, TwoFactorStatus } from '../types'

const CODES_UNSURE =
  "We couldn't tell whether your new codes were made. Your old codes may have stopped working, so get new ones."

interface FormProps {
  rows: SettingsRows
  email: string
  done: (value: string, message: string) => void
  cancel: () => void
}

export function TwoFactorSettings({ email, rows, onTurnOn }: {
  email: string
  rows: SettingsRows
  onTurnOn: () => void
}) {
  const [status, setStatus] = useState<TwoFactorStatus | null>(null)
  const [loadError, setLoadError, lost] = useProblem()
  const [turnedOff, setTurnedOff] = useState(false)

  const load = useCallback(() => {
    api.getTwoFactor().then(
      (loaded) => {
        setStatus(loaded)
        setLoadError('')
      },
      (err) => setLoadError(errorMessage(err, 'Could not load two-factor sign-in.'), err),
    )
  }, [setLoadError])
  useEffect(load, [load])
  useReloadOnReconnect(lost && !status, load)

  if (!status && (!loadError || (lost && rows.away))) return null

  const appSetUp = status?.appSetUpAt
    ? `Set up ${new Date(status.appSetUpAt).toLocaleDateString('en-US', SHORT_DATE)}`
    : 'Not set up'

  return (
    <section aria-labelledby="settings-two-factor">
      <h3 id="settings-two-factor">Two-factor sign-in</h3>
      {status && <p className="acct-help set-intro">{introFor(status)}</p>}
      <div className="set-card">
        {loadError && <p className="set-note acct-error" role="alert">{loadError}</p>}
        {status && !status.setUp && (
          <div className="set-item">
            <div className="set-row">
              <div className="set-value"><strong>Off</strong></div>
              <button type="button" className="acct-link" onClick={onTurnOn} disabled={rows.busy || rows.away}>
                Turn on
              </button>
            </div>
            {turnedOff && <SavedNote>Two-factor sign-in is off.</SavedNote>}
          </div>
        )}
        {status?.setUp && (
          <>
            <SettingsRow
              rows={rows}
              id="authenticator"
              label="Authenticator app"
              value={status.appSetUpAt ?? ''}
              shown={appSetUp}
              action={status.appSetUpAt ? 'Change phone' : 'Set up'}
            >
              {(done, cancel) => (
                <AuthenticatorForm rows={rows} email={email} done={done} cancel={cancel} onConfirmed={setStatus} />
              )}
            </SettingsRow>
            <SettingsRow
              rows={rows}
              id="recoveryCodes"
              label="Recovery codes"
              value={String(status.recoveryCodesLeft)}
              shown={`${status.recoveryCodesLeft} of 10 left`}
              action="Get new codes"
            >
              {(done, cancel) => (
                <RecoveryCodesForm
                  rows={rows}
                  email={email}
                  done={done}
                  cancel={cancel}
                  passkeyOnly={!status.appSetUpAt && status.passkeyReady}
                  onReplaced={(recoveryCodesLeft) => setStatus({ ...status, recoveryCodesLeft })}
                  reload={load}
                />
              )}
            </SettingsRow>
            {status.required === false && (
              <SettingsRow
                rows={rows}
                id="twoFactorOff"
                label="Two-factor sign-in"
                value="on"
                shown="On"
                action="Turn off"
              >
                {(done, cancel) => (
                  <div className="set-form">
                    <p className="acct-help">
                      After this, only your password is needed to sign in. Your passkeys stay.
                    </p>
                    <ConfirmSecondStep
                      app={!!status.appSetUpAt}
                      passkey={status.passkeyReady}
                      submit="Turn off"
                      onBusy={rows.setBusy}
                      onCancel={cancel}
                      onConfirm={async (proof) => {
                        const next = await api.turnOffTwoFactor(proof)
                        done('off', '')
                        setTurnedOff(true)
                        setStatus(next)
                      }}
                    />
                  </div>
                )}
              </SettingsRow>
            )}
          </>
        )}
      </div>
    </section>
  )
}

function introFor({ setUp, required, appSetUpAt, passkeyReady }: TwoFactorStatus): string {
  if (!setUp) {
    return required
      ? 'Required by whoever runs this app.'
      : "Add a second step after your password, so a stolen password isn't enough."
  }
  let how = 'You only have recovery codes left. Set up an authenticator app or create a passkey.'
  if (appSetUpAt) how = "After your password, you enter a code from your authenticator app. Passkeys don't need a code."
  else if (passkeyReady) how = 'After your password, you use your passkey. Signing in with a passkey alone needs nothing else.'
  return required ? `${how} Required by whoever runs this app.` : how
}

function PasswordField({ email, value, onChange }: { email: string; value: string; onChange: (value: string) => void }) {
  return (
    <>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label className="acct-field">
        Password, to confirm it's you
        <input
          type="password"
          autoComplete="current-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
          autoFocus
        />
      </label>
    </>
  )
}

function AuthenticatorForm({ rows, email, done, cancel, onConfirmed }: FormProps & {
  onConfirmed: (status: TwoFactorStatus) => void
}) {
  const [password, setPassword] = useState('')
  const [setup, setSetup] = useState<AuthenticatorSetup | null>(null)
  const { saving, error, save } = useSave(rows, orElse('Could not set up the authenticator app.'))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    save(async () => setSetup(await api.startAuthenticator(password)))
  }

  const confirmed = (status: TwoFactorStatus) => {
    onConfirmed(status)
    done(status.appSetUpAt ?? '', 'Authenticator app set up. Codes from an app set up before no longer work.')
  }

  if (setup) {
    return (
      <div className="set-form">
        <AuthenticatorSteps setup={setup} onConfirmed={confirmed} onBusy={rows.setBusy} />
        <button type="button" className="acct-btn quiet" onClick={cancel} disabled={rows.busy}>Cancel</button>
      </div>
    )
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <PasswordField email={email} value={password} onChange={setPassword} />
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Checking...' : 'Continue'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function RecoveryCodesForm({ rows, email, done, cancel, passkeyOnly, onReplaced, reload }: FormProps & {
  passkeyOnly: boolean
  onReplaced: (left: number) => void
  reload: () => void
}) {
  const [password, setPassword] = useState('')
  const [codes, setCodes] = useState<string[] | null>(null)
  const { saving, error, save } = useSave(rows, orElse('Could not make new codes.'))
  // The request got no answer. Kept apart from `error`, which is dropped while disconnected.
  const [unsure, setUnsure] = useState(false)
  useReloadOnReconnect(unsure, reload)

  // While the codes are on screen no other row opens, which would lose them.
  const { busy, setBusy } = rows
  const showing = codes !== null
  useEffect(() => {
    if (showing && !busy) setBusy(true)
  }, [showing, busy, setBusy])
  const release = useRef(setBusy)
  release.current = setBusy
  useEffect(() => () => release.current(false), [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setUnsure(false)
    save(async () => {
      try {
        setCodes((await api.createRecoveryCodes(password)).codes)
      } catch (err) {
        if (!hasNoAnswer(err)) throw err
        setUnsure(true)
        reload()
      }
    })
  }

  if (codes) {
    return (
      <RecoveryCodes
        codes={codes}
        passkeyOnly={passkeyOnly}
        submit="Done"
        onDone={() => {
          onReplaced(codes.length)
          done(String(codes.length), 'New recovery codes saved. The old ones no longer work.')
        }}
      />
    )
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <PasswordField email={email} value={password} onChange={setPassword} />
      <p className="acct-help">Your old codes stop working.</p>
      {unsure && <p className="acct-error" role="alert">{CODES_UNSURE}</p>}
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Checking...' : 'Continue'} saving={saving} onCancel={cancel} />
    </form>
  )
}
