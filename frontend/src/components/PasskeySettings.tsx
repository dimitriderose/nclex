import { useCallback, useEffect, useRef, useState } from 'react'
import { useDialogKeys } from '../hooks/useDialogKeys'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import { addPasskey, addPasskeyProblem, deviceLabel, isPasskeySupported } from '../services/passkeys'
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
  const [loadError, setLoadError] = useState('')
  // With the button that asked, to give focus back to. Safari does not focus a clicked button.
  const [removing, setRemoving] = useState<{ passkey: Passkey; opener: HTMLElement } | null>(null)
  const closeDialog = useCallback(() => setRemoving(null), [])
  const supported = isPasskeySupported()

  useEffect(() => {
    api.listPasskeys()
      .then(setPasskeys)
      .catch((err) => setLoadError(errorMessage(err, 'Could not load your passkeys.')))
  }, [])

  // A browser without passkeys can still remove one, such as a lost device's.
  if (!supported && !passkeys?.length) return null

  return (
    <section aria-labelledby="settings-passkeys">
      <h3 id="settings-passkeys">Passkeys</h3>
      <p className="acct-help set-intro">
        Sign in with your face, fingerprint or device PIN instead of typing your password.
      </p>
      <div className="set-card">
        {loadError && <p className="set-note acct-error" role="alert">{loadError}</p>}
        {!passkeys && !loadError && <p className="set-note">Loading your passkeys...</p>}
        {passkeys?.length === 0 && <p className="set-note">You have no passkeys yet.</p>}
        {passkeys && passkeys.length > 0 && (
          <ul className="passkey-list">
            {passkeys.map((passkey) => (
              <PasskeyRow
                key={passkey.id}
                rows={rows}
                passkey={passkey}
                onRenamed={(renamed) => setPasskeys((list) => list!.map((p) => (p.id === renamed.id ? renamed : p)))}
                onRemove={(opener) => setRemoving({ passkey, opener })}
              />
            ))}
          </ul>
        )}
        {supported && (
          <AddPasskeyRow email={email} rows={rows} onAdded={(added) => setPasskeys((list) => [...(list ?? []), added])} />
        )}
      </div>
      {removing && (
        <RemovePasskeyDialog
          passkey={removing.passkey}
          opener={removing.opener}
          onClose={closeDialog}
          onRemoved={() => {
            setPasskeys((list) => list!.filter((p) => p.id !== removing.passkey.id))
            setRemoving(null)
          }}
        />
      )}
    </section>
  )
}

function PasskeyRow({ rows, passkey, onRenamed, onRemove }: {
  rows: SettingsRows
  passkey: Passkey
  onRenamed: (passkey: Passkey) => void
  onRemove: (opener: HTMLElement) => void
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
        disabled={rows.busy}
        onClick={() => rows.show(id)}
      >
        Rename
      </button>
      <button
        type="button"
        className="acct-link"
        aria-label={`Remove ${passkey.label}`}
        disabled={rows.busy}
        onClick={(e) => onRemove(e.currentTarget)}
      >
        Remove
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

function AddPasskeyRow({ email, rows, onAdded }: {
  email: string
  rows: SettingsRows
  onAdded: (passkey: Passkey) => void
}) {
  const [saved, setSaved] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  useReturnFocus(rows, 'addPasskey', button)

  if (rows.open === 'addPasskey') {
    return (
      <div className="set-open">
        <h4>Add a passkey</h4>
        <AddPasskeyForm
          email={email}
          rows={rows}
          onAdded={(added) => {
            onAdded(added)
            setSaved(true)
            rows.close('addPasskey')
          }}
          cancel={() => rows.close('addPasskey')}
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
        disabled={rows.busy}
        onClick={() => {
          setSaved(false)
          rows.show('addPasskey')
        }}
      >
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Add passkey on this device
      </button>
      {saved && <SavedNote>Passkey added.</SavedNote>}
    </div>
  )
}

function AddPasskeyForm({ email, rows, onAdded, cancel }: {
  email: string
  rows: SettingsRows
  onAdded: (passkey: Passkey) => void
  cancel: () => void
}) {
  const [suggested] = useState(() => deviceLabel())
  const [name, setName] = useDraft(rows, 'addPasskey', suggested)
  const [password, setPassword] = useState('')
  const { saving, error, setError, save } = useSave(rows, addPasskeyProblem)

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    // Checked first: the server would refuse it only after the device had made a passkey.
    const problem = name.trim() ? '' : NAME_NEEDED
    setError(problem)
    if (problem) return
    save(async () => onAdded(await addPasskey(password, name)))
  }

  return (
    <form className="set-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label className="acct-field">
        Name for this device
        <input type="text" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
      </label>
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
      {error && <p className="acct-error" role="alert">{error}</p>}
      <FormActions submit={saving ? 'Adding...' : 'Add passkey'} saving={saving} onCancel={cancel} />
    </form>
  )
}

function RemovePasskeyDialog({ passkey, opener, onClose, onRemoved }: {
  passkey: Passkey
  opener: HTMLElement
  onClose: () => void
  onRemoved: () => void
}) {
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    cancelRef.current?.focus()
    return () => opener.focus()
  }, [opener])

  useDialogKeys(dialogRef, removing, onClose)

  const handleRemove = async () => {
    // The buttons are about to be disabled, which would drop focus out of the dialog.
    dialogRef.current?.focus()
    setRemoving(true)
    setError('')
    try {
      await api.removePasskey(passkey.id)
      onRemoved()
    } catch (err) {
      setError(errorMessage(err, 'Could not remove the passkey.'))
      setRemoving(false)
    }
  }

  return (
    <div className="settings-overlay">
      <div
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="remove-passkey-title"
        aria-describedby="remove-passkey-warning"
        tabIndex={-1}
        ref={dialogRef}
      >
        <h3 id="remove-passkey-title">Remove the passkey "{passkey.label}"?</h3>
        <div id="remove-passkey-warning">
          <p>You won't be able to sign in with it any more.</p>
          <p>
            Removing it doesn't sign that device out. If you lost the device, change your password too: that signs
            out all your other devices.
          </p>
          <p>You may also want to delete the passkey from the device's password manager.</p>
        </div>
        {error && <p className="acct-error" role="alert">{error}</p>}
        <div className="settings-dialog-actions">
          <button type="button" className="acct-btn" onClick={onClose} disabled={removing} ref={cancelRef}>
            Cancel
          </button>
          <button type="button" className="acct-btn danger" onClick={handleRemove} disabled={removing}>
            {removing ? 'Removing...' : 'Remove passkey'}
          </button>
        </div>
      </div>
    </div>
  )
}
