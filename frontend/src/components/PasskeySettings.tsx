import { useCallback, useEffect, useRef, useState } from 'react'
import { useDialogKeys } from '../hooks/useDialogKeys'
import { api } from '../services/api'
import { errorMessage } from '../services/form-helpers'
import { addPasskey, addPasskeyProblem, deviceLabel, isPasskeySupported } from '../services/passkeys'
import type { Passkey } from '../types'

const NAME_NEEDED = 'Enter a name for this passkey.'

const formatDate = (value: string) => new Date(value).toLocaleDateString()

export function PasskeySettings({ email }: { email: string }) {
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
      <p className="settings-help settings-intro">
        Sign in with your face, fingerprint or device PIN instead of typing your password.
      </p>
      {loadError && <p className="settings-error" role="alert">{loadError}</p>}
      {!passkeys && !loadError && <p>Loading your passkeys...</p>}
      {passkeys?.length === 0 && <p className="settings-help settings-intro">You have no passkeys yet.</p>}
      {passkeys && passkeys.length > 0 && (
        <ul className="passkey-list">
          {passkeys.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              onRenamed={(renamed) => setPasskeys((list) => list!.map((p) => (p.id === renamed.id ? renamed : p)))}
              onRemove={(opener) => setRemoving({ passkey, opener })}
            />
          ))}
        </ul>
      )}
      {supported && (
        <AddPasskeyForm email={email} onAdded={(added) => setPasskeys((list) => [...(list ?? []), added])} />
      )}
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

function PasskeyRow({ passkey, onRenamed, onRemove }: {
  passkey: Passkey
  onRenamed: (passkey: Passkey) => void
  onRemove: (opener: HTMLElement) => void
}) {
  const [name, setName] = useState<string | null>(null) // null while not renaming
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const stopRenaming = () => {
    setName(null)
    setError('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name!.trim()) {
      setError(NAME_NEEDED)
      return
    }
    setSaving(true)
    setError('')
    try {
      onRenamed(await api.renamePasskey(passkey.id, name!))
      setName(null)
    } catch (err) {
      setError(errorMessage(err, 'Could not rename the passkey.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <li>
      <div className="passkey-details">
        <strong>{passkey.label}</strong>
        <span>
          Added {formatDate(passkey.createdAt)} ·{' '}
          {passkey.lastUsedAt ? `Last used ${formatDate(passkey.lastUsedAt)}` : 'Never used'}
        </span>
      </div>
      {name === null ? (
        <div className="passkey-actions">
          <button type="button" className="settings-secondary" aria-label={`Rename ${passkey.label}`} onClick={() => setName(passkey.label)}>
            Rename
          </button>
          <button type="button" className="settings-secondary" aria-label={`Remove ${passkey.label}`} onClick={(e) => onRemove(e.currentTarget)}>
            Remove
          </button>
        </div>
      ) : (
        <form className="passkey-rename" onSubmit={handleSubmit}>
          <input
            type="text"
            aria-label="Passkey name"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
          <button type="submit" className="settings-secondary" disabled={saving}>Save</button>
          <button type="button" className="settings-secondary" onClick={stopRenaming} disabled={saving}>Cancel</button>
        </form>
      )}
      {error && <p className="settings-error" role="alert">{error}</p>}
    </li>
  )
}

function AddPasskeyForm({ email, onAdded }: { email: string; onAdded: (passkey: Passkey) => void }) {
  const [name, setName] = useState(() => deviceLabel())
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaved(false)
    // Checked first: the server would refuse it only after the device had made a passkey.
    const problem = name.trim() ? '' : NAME_NEEDED
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      onAdded(await addPasskey(password, name))
      setPassword('')
      setSaved(true)
    } catch (err) {
      setError(addPasskeyProblem(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="settings-form" onSubmit={handleSubmit}>
      {/* Tells password managers which account the password belongs to. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <label>
        Name for this device
        <input type="text" maxLength={60} value={name} onChange={(e) => { setName(e.target.value); setSaved(false) }} required />
      </label>
      <label>
        Password, to confirm it's you
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setSaved(false) }}
          required
        />
      </label>
      {error && <p className="settings-error" role="alert">{error}</p>}
      {saved && <p className="settings-saved" role="status">Passkey added.</p>}
      <button type="submit" disabled={saving}>{saving ? 'Adding...' : 'Add passkey on this device'}</button>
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
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="settings-dialog-actions">
          <button type="button" className="settings-secondary" onClick={onClose} disabled={removing} ref={cancelRef}>
            Cancel
          </button>
          <button type="button" className="settings-danger-button" onClick={handleRemove} disabled={removing}>
            {removing ? 'Removing...' : 'Remove passkey'}
          </button>
        </div>
      </div>
    </div>
  )
}
