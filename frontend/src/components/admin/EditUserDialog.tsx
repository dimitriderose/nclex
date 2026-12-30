import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { adminApi } from '../../services/admin-api'
import { errorMessage } from '../../services/form-helpers'
import type { AdminUserDto } from '../../types/admin'

interface Props {
  user: AdminUserDto
  onSaved: () => void
  onClose: () => void
}

export function EditUserDialog({ user, onSaved, onClose }: Props) {
  const [email, setEmail] = useState(user.email)
  const [examDate, setExamDate] = useState(user.examDate ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialogRef = useRef<HTMLDialogElement>(null)
  const id = useId()

  useEffect(() => { dialogRef.current?.showModal() }, [])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    // Only what differs from what the dialog opened with, so that an untouched field can't
    // undo a change made meanwhile.
    const changes = {
      ...(email !== user.email && { email }),
      ...(examDate !== (user.examDate ?? '') && { examDate: examDate || null }),
    }
    if (Object.keys(changes).length === 0) {
      dialogRef.current?.close()
      return
    }
    setSaving(true)
    setError('')
    try {
      await adminApi.updateUser(user.id, changes)
      onSaved()
      dialogRef.current?.close()
    } catch (err) {
      setError(errorMessage(err, 'Could not save the changes.'))
      setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="correct-dialog"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      // Escape must not hide the dialog before we know whether the save failed.
      onCancel={(e) => { if (saving) e.preventDefault() }}
    >
      <form onSubmit={handleSubmit}>
        <h3 id={`${id}-title`}>Edit {user.email}</h3>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} required />
        </label>
        <label>
          Exam date
          <input type="date" value={examDate} onChange={(e) => setExamDate(e.target.value)} />
        </label>
        {error && <p className="correct-error" role="alert">{error}</p>}
        <div className="correct-dialog-actions">
          <button type="button" className="adm-btn" onClick={() => dialogRef.current?.close()} disabled={saving}>Cancel</button>
          <button type="submit" className="adm-btn filled" disabled={saving}>{saving ? 'Saving...' : 'Save'}</button>
        </div>
      </form>
    </dialog>
  )
}
