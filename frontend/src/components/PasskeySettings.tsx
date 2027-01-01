import { useCallback, useEffect, useRef, useState } from 'react'
import { useDialogKeys } from '../hooks/useDialogKeys'
import { useConnection } from '../hooks/useConnection'
import { useProblem } from '../hooks/useProblem'
import { useReloadOnReconnect } from '../hooks/useReloadOnReconnect'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import {
  createPasskey,
  createPasskeyProblem,
  deviceLabel,
  forgetPasskeyOnDevice,
  forgetPasskeyUse,
  isPasskeyCancelled,
  isPasskeySupported,
  PASSKEY_INTRO,
  PASSKEY_NOT_CREATED,
  takenNames,
} from '../services/passkeys'
import {
  FormActions,
  orElse,
  SavedNote,
  useDraft,
  useReturnFocus,
  useSave,
  type SettingsRows,
} from './SettingsRow'
import type { Passkey } from '../types'

const NAME_NEEDED = 'Enter a name for this passkey.'

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

export function PasskeySettings({ email, rows }: { email: string; rows: SettingsRows }) {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null)
  const [loadError, setLoadError, lost] = useProblem()
  // With the button that asked, to give focus back to. Safari does not focus a clicked button.
  const [deleting, setDeleting] = useState<{ passkey: Passkey; opener: HTMLElement } | null>(null)
  const closeDialog = useCallback(() => setDeleting(null), [])
  const supported = isPasskeySupported()

  const load = useCallback(() => {
    api.listPasskeys().then(
      (loaded) => {
        setPasskeys(loaded)
        setLoadError('')
      },
      (err) => setLoadError(errorMessage(err, 'Could not load your passkeys.'), err),
    )
  }, [setLoadError])
  useEffect(load, [load])
  useReloadOnReconnect(lost && !passkeys, load)

  // A browser without passkeys can still delete one, such as a lost device's.
  if (!supported && !passkeys?.length) return null

  return (
    <section aria-labelledby="settings-passkeys">
      <h3 id="settings-passkeys">Passkeys</h3>
      <p className="acct-help set-intro">{PASSKEY_INTRO}</p>
      <div className="set-card">
        {loadError && <p className="set-note acct-error" role="alert">{loadError}</p>}
        {!passkeys && !loadError && !(lost && rows.away) && <p className="set-note">Loading your passkeys...</p>}
        {passkeys?.length === 0 && <p className="set-note">You have no passkeys yet.</p>}
        {passkeys && passkeys.length > 0 && (
          <ul className="passkey-list">
            {passkeys.map((passkey) => (
              <PasskeyRow
                key={passkey.id}
                rows={rows}
                passkey={passkey}
                onRenamed={(renamed) => setPasskeys((list) => list!.map((p) => (p.id === renamed.id ? renamed : p)))}
                onDelete={(opener) => setDeleting({ passkey, opener })}
              />
            ))}
          </ul>
        )}
        {supported && (
          <CreatePasskeyRow
            email={email}
            rows={rows}
            passkeys={passkeys}
            onCreated={(created) => setPasskeys((list) => [...(list ?? []), created])}
          />
        )}
      </div>
      {deleting && (
        <DeletePasskeyDialog
          passkey={deleting.passkey}
          opener={deleting.opener}
          onClose={closeDialog}
          onDeleted={() => {
            const left = passkeys!.filter((p) => p.id !== deleting.passkey.id)
            if (left.length === 0) forgetPasskeyUse()
            setPasskeys(left)
            setDeleting(null)
          }}
        />
      )}
    </section>
  )
}

function PasskeyRow({ rows, passkey, onRenamed, onDelete }: {
  rows: SettingsRows
  passkey: Passkey
  onRenamed: (passkey: Passkey) => void
  onDelete: (opener: HTMLElement) => void
}) {
  const id = `rename:${passkey.id}`
  const renameButton = useRef<HTMLButtonElement>(null)
  useReturnFocus(rows, id, renameButton)

  if (rows.open === id) {
    return (
      <li className="set-open">
        <RenameForm rows={rows} passkey={passkey} onRenamed={onRenamed} close={() => rows.close(id)} />
      </li>
    )
  }

  return (
    <li className="set-row">
      <div className="set-value">
        <strong>{passkey.label}</strong>
        <span>Added {formatDate(passkey.createdAt)}</span>
        <span>{passkey.lastUsedAt ? `Last used ${formatDate(passkey.lastUsedAt)}` : 'Never used'}</span>
      </div>
      <button
        type="button"
        className="acct-link"
        ref={renameButton}
        aria-label={`Rename ${passkey.label}`}
        disabled={rows.busy || rows.away}
        onClick={() => rows.show(id)}
      >
        Rename
      </button>
      <button
        type="button"
        className="acct-link"
        aria-label={`Delete ${passkey.label}`}
        disabled={rows.busy || rows.away}
        onClick={(e) => onDelete(e.currentTarget)}
      >
        Delete
      </button>
    </li>
  )
}

function RenameForm({ rows, passkey, onRenamed, close }: {
  rows: SettingsRows
  passkey: Passkey
  onRenamed: (passkey: Passkey) => void
  close: () => void
}) {
  const [name, setName] = useDraft(rows, `rename:${passkey.id}`, passkey.label)
  const { saving, error, setError, save } = useSave(rows, orElse('Could not rename the passkey.'))

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) {
      setError(NAME_NEEDED)
      return
    }
    save(async () => {
      onRenamed(await api.renamePasskey(passkey.id, name))
      close()
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      <label className="acct-field">
        Passkey name
        <input type="text" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit="Save" saving={saving} onCancel={close} />
    </form>
  )
}

function CreatePasskeyRow({ email, rows, passkeys, onCreated }: {
  email: string
  rows: SettingsRows
  passkeys: Passkey[] | null
  onCreated: (passkey: Passkey) => void
}) {
  // The new passkey's name, which says where it was saved.
  const [saved, setSaved] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  useReturnFocus(rows, 'createPasskey', button)

  if (rows.open === 'createPasskey') {
    return (
      <div className="set-open">
        <h4>Create a passkey</h4>
        <CreatePasskeyForm
          email={email}
          rows={rows}
          passkeys={passkeys}
          onCreated={(created) => {
            onCreated(created)
            setSaved(created.label)
            rows.close('createPasskey')
          }}
          cancel={() => rows.close('createPasskey')}
        />
      </div>
    )
  }

  return (
    <div className="set-item">
      <button
        type="button"
        className="acct-link set-add"
        ref={button}
        disabled={rows.busy || rows.away}
        onClick={() => {
          setSaved('')
          rows.show('createPasskey')
        }}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Create a passkey
      </button>
      {saved && <SavedNote>Passkey created: "{saved}".</SavedNote>}
    </div>
  )
}

function CreatePasskeyForm({ email, rows, passkeys, onCreated, cancel }: {
  email: string
  rows: SettingsRows
  passkeys: Passkey[] | null
  onCreated: (passkey: Passkey) => void
  cancel: () => void
}) {
  const [password, setPassword] = useState('')
  const [cancelled, setCancelled] = useState(false)
  const [onPhone, setOnPhone] = useState(false)
  const { saving, error, save } = useSave(rows, createPasskeyProblem)
  // Closes the prompt if the student leaves Settings.
  const prompt = useRef<AbortController>()
  useEffect(() => () => prompt.current?.abort(), [])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setCancelled(false)
    const { signal } = (prompt.current = new AbortController())
    save(async () => {
      try {
        onCreated(await createPasskey(password, passkeys ?? takenNames(), { onPhone, signal }))
      } catch (err) {
        if (!isPasskeyCancelled(err)) throw err
        setCancelled(true)
      }
    })
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <PlaceChoice onPhone={onPhone} onChange={setOnPhone} />
      <label className="acct-field">
        Password, to confirm it's you
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>
      {cancelled && <p className="auth-note" role="status">{PASSKEY_NOT_CREATED}</p>}
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Creating...' : 'Continue'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function PlaceChoice({ onPhone, onChange }: { onPhone: boolean; onChange: (onPhone: boolean) => void }) {
  const another = /^(iPhone|iPad|Android)/.test(deviceLabel())

  return (
    <fieldset className="set-choices">
      <legend>Where to save it</legend>
      <label className="set-radio">
        {/* The first field, so focus starts here rather than skipping past the choice. */}
        <input type="radio" name="passkey-place" checked={!onPhone} onChange={() => onChange(false)} autoFocus />
        This device or your password manager
      </label>
      <label className="set-radio">
        <input
          type="radio"
          name="passkey-place"
          checked={onPhone}
          onChange={() => onChange(true)}
          aria-describedby={onPhone ? 'passkey-phone-help' : undefined}
        />
        {another ? 'Another phone or tablet' : 'A phone or tablet'}
      </label>
      {/* Stays on the page, so that screen readers announce the help when it appears. */}
      <div aria-live="polite">
        {onPhone && (
          <p className="acct-help" id="passkey-phone-help">
            Your browser shows a QR code. Scan it with the phone or tablet's camera. Both need Bluetooth on.
          </p>
        )}
      </div>
    </fieldset>
  )
}

function DeletePasskeyDialog({ passkey, opener, onClose, onDeleted }: {
  passkey: Passkey
  opener: HTMLElement
  onClose: () => void
  onDeleted: () => void
}) {
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useProblem()
  const away = useConnection() !== 'online'
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    return () => opener.focus()
  }, [opener])

  useDialogKeys(dialogRef, deleting, onClose)

  const handleDelete = async () => {
    // The buttons are about to be disabled, which would drop focus out of the dialog.
    dialogRef.current?.focus()
    setDeleting(true)
    setError('')
    try {
      await api.removePasskey(passkey.id)
      if (passkey.credentialId) forgetPasskeyOnDevice(passkey.credentialId)
      onDeleted()
    } catch (err) {
      setError(errorMessage(err, 'Could not delete the passkey.'), err)
      setDeleting(false)
    }
  }

  return (
    <div className="settings-overlay">
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-passkey-title"
        aria-describedby="delete-passkey-warning"
        tabIndex={-1}
        ref={dialogRef}
      >
        <h3 id="delete-passkey-title">Delete the passkey "{passkey.label}"?</h3>
        <div id="delete-passkey-warning">
          <p>You won't be able to sign in with it any more. Your password still works.</p>
          <p>If you lost the device, change your password too. That signs out all your other devices.</p>
        </div>
        {error && <p className="acct-error" role="alert">{error}</p>}
        <div className="settings-dialog-actions">
          <button type="button" className="acct-btn" onClick={onClose} disabled={deleting} ref={cancelRef}>
            Cancel
          </button>
          <button type="button" className="acct-btn danger" onClick={handleDelete} disabled={deleting || away}>
            {deleting ? 'Deleting...' : 'Delete passkey'}
          </button>
        </div>
      </div>
    </div>
  )
}
